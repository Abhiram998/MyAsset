import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from buffer import ObservationBuffer
from simulator import generate_simulated_observations


class TestObservationBuffer(unittest.TestCase):
    def test_enqueue_dedup_and_ack(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = os.path.join(tmp, "buf.sqlite")
            buf = ObservationBuffer(db_path=db_path, max_rows=5)
            obs = generate_simulated_observations(["TAG-AA-01"], rssi=-64)[0]

            self.assertTrue(buf.enqueue(obs))
            self.assertFalse(buf.enqueue(obs))  # Duplicate idempotency_key ignored
            self.assertEqual(buf.size(), 1)

            batch = buf.peek_batch(10)
            self.assertEqual(len(batch), 1)
            self.assertEqual(batch[0]["payload"]["tag_identifier"], "TAG-AA-01")

            buf.ack([obs["idempotency_key"]])
            self.assertEqual(buf.size(), 0)
            buf.close()

    def test_bounded_queue_drops_oldest(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = os.path.join(tmp, "buf.sqlite")
            buf = ObservationBuffer(db_path=db_path, max_rows=3)
            for i in range(5):
                buf.enqueue({
                    "idempotency_key": f"k-{i}",
                    "tag_identifier": f"TAG-{i}",
                    "rssi": -70,
                    "observed_at": "2026-12-12T00:00:00+00:00",
                })
            self.assertEqual(buf.size(), 3)
            keys = [item["idempotency_key"] for item in buf.peek_batch(10)]
            self.assertEqual(keys, ["k-2", "k-3", "k-4"])
            buf.close()


if __name__ == "__main__":
    unittest.main()
