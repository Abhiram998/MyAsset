import os
import sys
import tempfile
import unittest
from unittest.mock import MagicMock

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from buffer import ObservationBuffer
from gateway import GatewayClient, flush_buffer
from scanner import extract_tag_identifier, make_observation, normalize_manufacturer_identifier
from simulator import generate_simulated_observations


class TestMyAssetConnectGateway(unittest.TestCase):
    def test_enqueue_dedup_and_ack(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = os.path.join(tmp, "buf.sqlite")
            buf = ObservationBuffer(db_path=db_path, max_rows=5)
            obs = generate_simulated_observations(["TAG-AA-01"], rssi=-64)[0]

            self.assertTrue(buf.enqueue(obs))
            self.assertFalse(buf.enqueue(obs))
            self.assertEqual(buf.size(), 1)

            batch = buf.peek_batch(10)
            self.assertEqual(len(batch), 1)
            self.assertEqual(batch[0]["payload"]["tag_identifier"], "TAG-AA-01")

            buf.ack([obs["idempotency_key"]])
            self.assertEqual(buf.size(), 0)
            buf.close()

    def test_manufacturer_identifier_extraction_and_normalization(self):
        class FakeAdv:
            def __init__(self, manufacturer_data=None, rssi=-62):
                self.manufacturer_data = manufacturer_data
                self.rssi = rssi

        # 1. Exact iQOO Z9 profile -> normalized uppercase MFG:FFFF:010203040506
        adv_phone = FakeAdv({0xFFFF: bytes.fromhex("010203040506")}, rssi=-62)
        self.assertEqual(extract_tag_identifier("4f:30:32:e5:45:eb", adv_phone), "MFG:FFFF:010203040506")

        # 2. Rotating MAC address with identical manufacturer data produces identical identifier
        self.assertEqual(extract_tag_identifier("aa:bb:cc:dd:ee:ff", adv_phone), "MFG:FFFF:010203040506")

        # 3. Same company ID (0xFFFF) with different payload produces distinct identifier
        adv_other = FakeAdv({0xFFFF: bytes.fromhex("070201")}, rssi=-81)
        self.assertEqual(extract_tag_identifier("10:76:36:09:4a:59", adv_other), "MFG:FFFF:070201")
        self.assertNotEqual(
            extract_tag_identifier("4f:30:32:e5:45:eb", adv_phone),
            extract_tag_identifier("10:76:36:09:4a:59", adv_other),
        )

        # 4. Empty or missing manufacturer data safely falls back to uppercase MAC
        self.assertEqual(extract_tag_identifier("aa:bb:cc:11:22:33", FakeAdv({})), "AA:BB:CC:11:22:33")
        self.assertEqual(extract_tag_identifier("aa:bb:cc:11:22:33", FakeAdv({0xFFFF: b""})), "AA:BB:CC:11:22:33")

        # 5. Malformed advertisement / out-of-range company ID handled safely
        self.assertIsNone(normalize_manufacturer_identifier(-1, b"\x01"))
        self.assertIsNone(normalize_manufacturer_identifier(0x10000, b"\x01"))
        self.assertEqual(extract_tag_identifier("aa:bb:cc:11:22:33", None), "AA:BB:CC:11:22:33")

        # 6. Observation idempotency keys & uppercase normalization
        obs1 = make_observation("mfg:ffff:010203040506", -62)
        obs2 = make_observation("MFG:FFFF:010203040506", -62)
        self.assertEqual(obs1["tag_identifier"], "MFG:FFFF:010203040506")
        self.assertNotEqual(obs1["idempotency_key"], obs2["idempotency_key"])

    def test_persistence_across_restart_and_bounded_eviction(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = os.path.join(tmp, "buf.sqlite")
            buf1 = ObservationBuffer(db_path=db_path, max_rows=3)
            for i in range(5):
                buf1.enqueue({
                    "idempotency_key": f"k-{i}",
                    "tag_identifier": f"TAG-{i}",
                    "rssi": -70,
                    "observed_at": "2026-12-12T00:00:00+00:00",
                })
            buf1.close()

            buf2 = ObservationBuffer(db_path=db_path, max_rows=3)
            self.assertEqual(buf2.size(), 3)
            keys = [item["idempotency_key"] for item in buf2.peek_batch(10)]
            self.assertEqual(keys, ["k-2", "k-3", "k-4"])
            buf2.close()

    def test_credential_prefix_validation(self):
        with self.assertRaises(ValueError):
            GatewayClient("http://localhost:3000", "not_a_valid_token")

    def test_flush_handles_success_network_error_429_5xx_and_401(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = os.path.join(tmp, "buf.sqlite")
            buf = ObservationBuffer(db_path=db_path, max_rows=10)
            obs = generate_simulated_observations(["TAG-FLUSH-1"], rssi=-60)[0]
            buf.enqueue(obs)

            client = MagicMock()
            # 1. Network exception keeps row buffered and increments attempts
            client.upload_batch.side_effect = ConnectionError("network down")
            res_net = flush_buffer(client, buf)
            self.assertEqual(res_net["uploaded"], 0)
            self.assertEqual(res_net["buffered"], 1)
            self.assertEqual(buf.peek_batch(1)[0]["attempts"], 1)

            # 2. HTTP 503 keeps row buffered
            client.upload_batch.side_effect = None
            client.upload_batch.return_value = (503, {"error": "unavailable"})
            res_503 = flush_buffer(client, buf)
            self.assertEqual(res_503["uploaded"], 0)
            self.assertEqual(res_503["buffered"], 1)

            # 3. HTTP 429 keeps row buffered
            client.upload_batch.return_value = (429, {"error": "rate limited"})
            res_429 = flush_buffer(client, buf)
            self.assertEqual(res_429["uploaded"], 0)
            self.assertEqual(res_429["buffered"], 1)

            # 4. HTTP 401 halts and flags revoked without deleting buffered data
            client.upload_batch.return_value = (401, {"error": "revoked"})
            res_401 = flush_buffer(client, buf)
            self.assertTrue(res_401["revoked"])
            self.assertEqual(res_401["buffered"], 1)

            # 5. HTTP 200 acknowledges and clears queue
            client.upload_batch.return_value = (200, {"accepted": 1})
            res_ok = flush_buffer(client, buf)
            self.assertEqual(res_ok["uploaded"], 1)
            self.assertEqual(buf.size(), 0)
            buf.close()


if __name__ == "__main__":
    unittest.main()
