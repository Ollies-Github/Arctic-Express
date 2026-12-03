"""Regression checks for a source mismatch and ambiguous join keys."""

import json
import unittest
from unittest.mock import patch

from record_evidence import CATALOG, check_record


class RecordEvidence(unittest.TestCase):
    def test_scanner_version_requires_an_exact_match_in_both_sources(self):
        row_id = "sub-10975"
        header = {
            "SoftwareVersions": "5.6.1\\5.6.1.10",
            "Modality": "MR",
            "ManufacturersModelName": "Achieva",
            "MagneticFieldStrength": 3,
            "SeriesDescription": "T1",
        }
        with patch(
            "record_evidence.fetch_pair",
            return_value=[json.dumps(header), ",NOT1ACH\n10975,5.6.1.1\n"],
        ):
            self.assertEqual(
                check_record("mri", row_id, "2.0.1")["status"], "Publisher mismatch"
            )

    def test_record_must_belong_to_release_before_retrieval(self):
        with patch("record_evidence.fetch_pair") as fetch:
            with self.assertRaises(ValueError):
                check_record("mri", "sub-10975", "invalid")
            fetch.assert_not_called()

    def test_duplicate_station_key_is_ambiguous(self):
        row = json.loads(CATALOG.read_text())["records"]["rail"][0]
        station = {
            "stationShortCode": "ROI",
            "stationUICCode": 364,
            "countryCode": "FI",
            "stationName": "Rovaniemi",
        }
        stop = {
            **station,
            "type": "ARRIVAL",
            "commercialStop": True,
            "cancelled": False,
            "scheduledTime": row["scheduled_utc"],
            "actualTime": row["actual_utc"],
        }
        trains = [
            {
                "trainNumber": 265,
                "departureDate": row["id"],
                "cancelled": False,
                "timeTableRows": [stop],
            }
        ]
        with patch(
            "record_evidence.fetch_pair",
            return_value=[json.dumps(trains), json.dumps([station, station])],
        ):
            self.assertEqual(
                check_record("rail", row["id"])["status"], "Publisher mismatch"
            )

    def test_partial_source_failure_is_visible(self):
        with patch("record_evidence.fetch_pair", side_effect=ValueError("incomplete")):
            receipt = check_record("mri", "sub-10975")
            self.assertEqual(receipt["status"], "Needs confirmation")
            self.assertEqual(len(receipt["sources"]), 2)
