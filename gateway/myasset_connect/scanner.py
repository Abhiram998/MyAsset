"""BLE advertisement scanner adapter using Bleak (Windows & Linux compatible)."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple


def normalize_manufacturer_identifier(company_id: int, payload: bytes | bytearray) -> Optional[str]:
    """Formats deterministic normalized manufacturer ID: MFG:<4HEX>:<PAYLOADHEX>."""
    if company_id is None or not payload:
        return None
    try:
        cid = int(company_id)
    except (TypeError, ValueError):
        return None
    if cid < 0 or cid > 0xFFFF:
        return None
    raw = bytes(payload)
    if not raw:
        return None
    return f"MFG:{cid:04X}:{raw.hex().upper()}"


def extract_tag_identifier(addr: str, adv: Any) -> str:
    """
    Extracts a stable uppercase tag identifier from a Bleak advertisement.
    Prefers company_id + full manufacturer payload (avoiding rotating random MACs),
    falling back to normalized Bluetooth address only when no valid manufacturer data exists.
    """
    mfg = getattr(adv, "manufacturer_data", None)
    if isinstance(mfg, dict) and mfg:
        for cid in sorted(mfg.keys()):
            ident = normalize_manufacturer_identifier(cid, mfg[cid])
            if ident:
                return ident
    return str(addr or "").strip().upper()


def make_observation(tag_identifier: str, rssi: Optional[int], observed_at: Optional[str] = None) -> Dict:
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
        tag_id = extract_tag_identifier(addr, adv)
        if tag_id:
            results.append(make_observation(tag_id, rssi))
    return "OK", results
