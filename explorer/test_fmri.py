import unittest
from decimal import Decimal
from prepare_fmri import join_events


class TimeJoin(unittest.TestCase):
    def join(self, events):
        return join_events("onset\tduration\ttrial_type\n" + events, Decimal("2.5"), 3)

    def test_strict_boundaries_and_partial_overlap(self):
        rows = self.join("2\t0.5\tface\n2.5\t0.5\thouse\n4.75\t0.5\tcat")
        self.assertEqual(
            [[e["stimulus"] for e in r["events"]] for r in rows],
            [["face"], ["house", "cat"], ["cat"]],
        )
        self.assertEqual(rows[1]["events"][-1]["overlap_seconds"], 0.25)

    def test_unannotated_and_invalid_timing(self):
        self.assertEqual(self.join("0\t0.5\tface")[2]["events"], [])
        for invalid in ["7.4\t0.5\tcat", "-1\t1\tcat", "1\t0\tcat"]:
            with self.assertRaises(ValueError):
                self.join(invalid)
