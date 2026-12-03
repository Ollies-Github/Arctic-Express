"""Regression cases for statewide county joins."""

import unittest

from prepare_counties import PARAMS, join_counties


class CountyJoin(unittest.TestCase):
    def setUp(self):
        self.air = {
            "State": "Alabama",
            "County": "Jefferson",
            "Year": "2022",
            "Median AQI": "54",
            "Days with AQI": "365",
        }
        self.health = {
            **PARAMS,
            "statedesc": "Alabama",
            "locationname": "Jefferson",
            "locationid": "01073",
            "data_value": "10.5",
            "data_value_type": "Crude prevalence",
            "data_value_unit": "%",
            "low_confidence_limit": "9.3",
            "high_confidence_limit": "11.8",
        }

    def test_exact_definition_keeps_one_row_and_leading_zero(self):
        irrelevant = [
            dict(self.health, datavaluetypeid="AgeAdjPrv"),
            dict(self.health, year="2021"),
        ]
        rows = join_counties(
            [self.air, dict(self.air, State="Colorado")], [*irrelevant, self.health]
        )
        self.assertEqual(
            [(r["id"], r["median_aqi"], r["value"]) for r in rows],
            [("01073", 54, 10.5)],
        )

    def test_missing_and_duplicate_keys_stop_build(self):
        for air, health in [
            ([self.air], []),
            ([self.air], [self.health] * 2),
            ([self.air] * 2, [self.health]),
        ]:
            with self.subTest(air=air, health=health), self.assertRaises(ValueError):
                join_counties(air, health)
