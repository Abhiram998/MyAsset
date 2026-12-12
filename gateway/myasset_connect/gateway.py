"""MyAsset Connect HTTP client and offline-resilient upload loop."""
from __future__ import annotations

import json
import logging
import os
import urllib.error
import urllib.request
from typing import Dict, List, Tuple

from buffer import ObservationBuffer

LOGGER = logging.getLogger("myasset_connect")


class GatewayClient:
    def __init__(self, api_base: str, credential_token: str, timeout: int = 15) -> None:
        self.api_base = api_base.rstrip("/")
        self.credential_token = credential_token.strip()
        self.timeout = timeout
        if not self.credential_token.startswith("macgw_"):
            raise ValueError("Gateway credential must start with 'macgw_'")

    def _post(self, path: str, body: Dict) -> Tuple[int, Dict]:
        data = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(
            f"{self.api_base}{path}",
            data=data,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self.credential_token}",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8") or "{}")
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="ignore")
            try:
                parsed = json.loads(raw) if raw else {}
            except json.JSONDecodeError:
                parsed = {"error": raw}
            return exc.code, parsed

    def send_heartbeat(self, scanner_status: str = "OK") -> Tuple[int, Dict]:
        return self._post("/api/v1/ble/ingest/heartbeat", {"scanner_status": scanner_status})

    def upload_batch(self, observations: List[Dict]) -> Tuple[int, Dict]:
        return self._post("/api/v1/ble/ingest/observations", {"observations": observations})


def flush_buffer(client: GatewayClient, buf: ObservationBuffer, batch_size: int = 50) -> Dict:
    """Flushes buffered observations safely; stops immediately on 401 revocation."""
    items = buf.peek_batch(batch_size)
    if not items:
        return {"uploaded": 0, "revoked": False, "buffered": buf.size()}

    keys = [i["idempotency_key"] for i in items]
    payloads = [i["payload"] for i in items]
    try:
        status, resp = client.upload_batch(payloads)
    except Exception as exc:
        LOGGER.warning("Network upload failed; keeping %d observations buffered: %s", len(keys), exc)
        buf.record_failure(keys)
        return {"uploaded": 0, "revoked": False, "buffered": buf.size(), "error": str(exc)}

    if status == 401:
        LOGGER.error("Gateway credential rejected/revoked (HTTP 401). Halting uploads.")
        return {"uploaded": 0, "revoked": True, "buffered": buf.size(), "error": resp.get("error")}

    if 200 <= status < 300:
        buf.ack(keys)
        return {"uploaded": len(keys), "revoked": False, "buffered": buf.size(), "server": resp}

    buf.record_failure(keys)
    return {"uploaded": 0, "revoked": False, "buffered": buf.size(), "http_status": status, "error": resp.get("error")}


def load_config_from_env() -> Dict[str, str]:
    return {
        "api_base": os.environ.get("MYASSET_API_BASE", "http://localhost:3000"),
        "credential_token": os.environ.get("MYASSET_GATEWAY_TOKEN", ""),
        "buffer_path": os.environ.get("MYASSET_BUFFER_PATH", "gateway_buffer.sqlite"),
    }
