"""Bounded local SQLite buffer for offline BLE observations in MyAsset Connect."""
from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Dict, List


class ObservationBuffer:
    def __init__(self, db_path: str | Path = "gateway_buffer.sqlite", max_rows: int = 5000) -> None:
        self.db_path = str(db_path)
        self.max_rows = max_rows
        self._conn = sqlite3.connect(self.db_path)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS queued_observations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                idempotency_key TEXT NOT NULL UNIQUE,
                payload_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        self._conn.commit()

    def enqueue(self, observation: Dict) -> bool:
        key = str(observation.get("idempotency_key") or "").strip()
        if not key:
            raise ValueError("observation requires idempotency_key")
        try:
            self._conn.execute(
                "INSERT INTO queued_observations (idempotency_key, payload_json, created_at) VALUES (?, ?, ?)",
                (key, json.dumps(observation), str(observation.get("observed_at") or "")),
            )
            self._conn.commit()
            self._enforce_limit()
            return True
        except sqlite3.IntegrityError:
            return False

    def _enforce_limit(self) -> None:
        count = self._conn.execute("SELECT COUNT(*) FROM queued_observations").fetchone()[0]
        if count > self.max_rows:
            excess = count - self.max_rows
            self._conn.execute(
                "DELETE FROM queued_observations WHERE id IN (SELECT id FROM queued_observations ORDER BY id ASC LIMIT ?)",
                (excess,),
            )
            self._conn.commit()

    def peek_batch(self, limit: int = 50) -> List[Dict]:
        rows = self._conn.execute(
            "SELECT id, idempotency_key, payload_json, attempts FROM queued_observations ORDER BY id ASC LIMIT ?",
            (int(limit),),
        ).fetchall()
        return [
            {
                "row_id": r["id"],
                "idempotency_key": r["idempotency_key"],
                "payload": json.loads(r["payload_json"]),
                "attempts": r["attempts"],
            }
            for r in rows
        ]

    def ack(self, idempotency_keys: List[str]) -> None:
        if not idempotency_keys:
            return
        ph = ",".join("?" for _ in idempotency_keys)
        self._conn.execute(f"DELETE FROM queued_observations WHERE idempotency_key IN ({ph})", idempotency_keys)
        self._conn.commit()

    def record_failure(self, idempotency_keys: List[str]) -> None:
        if not idempotency_keys:
            return
        ph = ",".join("?" for _ in idempotency_keys)
        self._conn.execute(
            f"UPDATE queued_observations SET attempts = attempts + 1 WHERE idempotency_key IN ({ph})",
            idempotency_keys,
        )
        self._conn.commit()

    def size(self) -> int:
        return int(self._conn.execute("SELECT COUNT(*) FROM queued_observations").fetchone()[0])

    def close(self) -> None:
        self._conn.close()
