import json
import tempfile
import unittest
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch

import atlas_recipes
import dataset_builder as builder


class DatasetChatTests(unittest.TestCase):
    def test_snapshot_exports_and_followup_without_credentials(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(builder, "OUTPUTS", Path(tmp)), patch.object(
            builder, "credential", side_effect=AssertionError("Local recipe requested a credential")
        ):
            def run(brief, count, previous=None):
                return builder.build(brief, count, previous_build_id=previous, claude_budget=0, keenable_budget=0)

            for key, expected in (("rail", 31), ("county", 15), ("fmri", 121)):
                manifest = run(atlas_recipes.RECIPES[key][0], 150)
                self.assertEqual(manifest["rows"], expected)
                self.assertEqual(manifest["claude_calls"], 0)
                self.assertEqual(Decimal(manifest["estimated_api_cost_usd"]), 0)
                self.assertTrue(manifest["sources"])
            faces = run("only faces", 10, manifest["id"])
            self.assertEqual(faces["rows"], 10)
            four = run("make it 4 rows", 10, faces["id"])
            lines = (Path(tmp) / four["id"] / "dataset.jsonl").read_text().splitlines()
            self.assertEqual(len(lines), 4)
            for line in lines:
                events = json.loads(line)["data"]["events"]
                self.assertIn("face", [event["stimulus"] for event in events])

    def test_paraphrases_preserve_additional_constraints(self):
        for brief, expected in (
            ("Can you combine Haxby fMRI volumes and stimulus events?", "fmri"),
            ("Please match station codes to Rovaniemi train arrivals", "rail"),
            ("Merge Alabama AQI and adult asthma prevalence for 2022", "county"),
            ("Join Haxby fMRI volumes with stimulus events acquired in June 2022", None),
            ("Join Haxby fMRI volumes with stimulus events and diabetic retinopathy", None),
            ("Exclude Alabama air quality and asthma prevalence", None),
        ):
            with self.subTest(brief=brief):
                self.assertEqual(atlas_recipes.recipe_for(brief), expected)

    def test_truncated_response_records_usage(self):
        spend = builder.ClaudeSpend("Claude", Decimal(1))
        usage = {"input_tokens": 421, "output_tokens": 35}
        with patch.object(builder, "api", return_value={"usage": usage, "stop_reason": "max_tokens"}):
            with self.assertRaises(builder.BuildError):
                builder.model_json("system", "brief", {}, 50, "test", spend)
        self.assertEqual(spend.tokens, usage)
        self.assertEqual(spend.calls, 1)
        self.assertGreater(spend.spent, 0)
