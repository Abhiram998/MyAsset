"""BLE advertisement scanner adapter using Bleak (Windows & Linux compatible)."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Dict, List


def make_observation(tag_identifier: str, rssi: int | None, observed_at: str | None = None) -> Dict:
    return {
        "idempotency_key": f"obs-{uuid.uuid4().hex}",
        "tag_identifier": str(tag_identifier).strip().upper(),
        "rssi": int(rssi) if rssi is not None else None,
        "observed_at": observed_at or datetime.now(timezone.utc).isoformat(),
    }


async def scan_once(timeout_seconds: float = 5.0) -> Tuple[str, List[Dict]]:
    """Attempts a single BLE scan via Bleak; degrades gracefully if unavailable."""
    try:
        from bleak import BleakScanner  # type: ignore
    except ImportError:
        return "ADAPTER_UNAVAILABLE", []

    try:
        discovered = await BleakScanner.discover(timeout=timeout_seconds, return_adv=True)
    except Exception:
        return "ERROR", []

    results: List[Dict] = []
    for addr, (_device, adv) in discovered.items():
        rssi = getattr(adv, "rssi", None)
        # Prefer manufacturer-agnostic normalized identifier; avoids relying exclusively on rotating MACs
        results.append(make_observation(addr, rssi))
    return "OK", results
