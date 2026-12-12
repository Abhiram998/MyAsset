"""Deterministic simulation harness for MyAsset Connect (TEST/DEV ONLY)."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Dict, List


def generate_simulated_observations(tag_identifiers: List[str], rssi: int = -62) -> List[Dict]:
    now = datetime.now(timezone.utc).isoformat()
    return [
        {
            "idempotency_key": f"sim-{uuid.uuid4().hex}",
            "tag_identifier": str(tag).strip().upper(),
            "rssi": int(rssi),
            "observed_at": now,
        }
        for tag in tag_identifiers
    ]
