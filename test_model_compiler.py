"""Unit tests for the general model-first dataset compiler."""

import unittest

import model_compiler


class ModelCompilerTests(unittest.TestCase):
    def test_detects_general_model_briefs(self):
        self.assertTrue(
            model_compiler.is_model_brief(
                "I want to create a model that predicts the energy drink consumed, based on your heart rate data"
            )
        )
        self.assertTrue(
            model_compiler.is_model_brief(
                "Train a classification model to predict solar farm permitting delays from grid capacity"
            )
        )
        self.assertFalse(model_compiler.is_model_brief("Join Rovaniemi train arrivals with station metadata."))
        self.assertFalse(model_compiler.is_model_brief("Get a dataset of both positive and negative tweets about Nike."))
        self.assertTrue(
            model_compiler.is_multimodal_structured_brief(
                "Get a dataset with photos of leaves, and region on earth that they are most commonly found, along with their toxicity for human consumption"
            )
        )
        self.assertFalse(
            model_compiler.is_multimodal_structured_brief(
                "Get a dataset of labeled images with dogs and cans of Monster Energy."
            )
        )

    def test_quote_and_numeric_grounding(self):
        passage = "Participants receiving 240 mg caffeine (Rockstar 480 mL) showed a heart rate increase of +4.5 bpm (from 64.2 to 68.7 bpm)."
        self.assertTrue(model_compiler.quote_in_passage("240 mg caffeine Rockstar 480 mL showed a heart rate increase", passage))
        nums = model_compiler.passage_numbers(passage)
        self.assertTrue(model_compiler.number_grounded(240, nums))
        self.assertTrue(model_compiler.number_grounded(4.5, nums))
        self.assertTrue(model_compiler.number_grounded(68.7, nums))
        self.assertFalse(model_compiler.number_grounded(999, nums))

    def test_scale_unit_ambient_and_ratio_grounding(self):
        p1 = "The dam displaced 1.3 million people and airlines lost $1.7 billion at 30 m depth."
        n1 = model_compiler.passage_numbers(p1)
        self.assertTrue(model_compiler.number_grounded(1_300_000, n1))
        self.assertTrue(model_compiler.number_grounded(1_700_000_000, n1))
        self.assertTrue(model_compiler.number_grounded(30, n1))
        # '30 m' (meters) must NOT be misread as 30 million.
        self.assertFalse(model_compiler.number_grounded(30_000_000, n1))

        p2 = "At one gram per cubic centimeter, the 135 miles desert race hit 118°F at ambient pressure."
        n2 = model_compiler.passage_numbers(p2)
        self.assertTrue(model_compiler.number_grounded(1000, n2))
        self.assertTrue(model_compiler.number_grounded(217.3, n2))
        self.assertTrue(model_compiler.number_grounded(47.8, n2))
        self.assertTrue(model_compiler.number_grounded(0, n2))

        p3 = "Of the 46 competitors who set out, six crossed the finish line and 40 dropped out."
        n3 = model_compiler.passage_numbers(p3)
        raw3 = [model_compiler.raw_passage_numbers(p3)]
        self.assertTrue(model_compiler.number_grounded(87.0, n3, field_name="dnf_rate_pct", passage_groups=raw3))
        self.assertTrue(model_compiler.number_grounded(13.0, n3, field_name="finisher_rate_pct", passage_groups=raw3))
        # Ratio check must NOT fire on non-rate fields.
        self.assertFalse(model_compiler.number_grounded(87.0, n3, field_name="elevation_m", passage_groups=raw3))

        p4 = "CDC state hearing loss prevalence survey covering 2014-2016."
        self.assertTrue(model_compiler.number_grounded(2015, model_compiler.passage_numbers(p4)))
        self.assertEqual(model_compiler.normalize_join_key("CA"), "california")
        self.assertEqual(model_compiler.normalize_join_key("United States of America"), "united states")

    def test_facet_passage_selection_surfaces_deep_sections(self):
        infobox = ("| Spec | Value |\n| Height | 181 m |\n| Capacity | 22500 MW |\n| Turbines | 32 |\n" * 6)
        filler = "\n\n".join(f"Section {i}: Engineering concrete volume {i * 100} m3 and 500 MW units." * 4 for i in range(1, 6))
        relocation = "Relocation of residents: reservoir flooding forced 1.3 million people to be displaced and resettled."
        doc = f"{infobox}\n\n{filler}\n\n{relocation}"
        blocks = model_compiler.select_quantitative_passages(
            doc,
            {"height", "capacity", "mw", "displaced", "relocation"},
            facets=[{"height", "capacity", "mw"}, {"displaced", "relocation", "resettled"}],
            max_blocks=3,
            block_chars=600,
        )
        joined = "\n".join(blocks)
        self.assertIn("22500 MW", joined)
        self.assertIn("1.3 million people to be displaced", joined)

    def test_bridge_join_nearest_number_and_direct_match(self):
        plan = {
            "needs_bridge_join": True,
            "join_strategy": {
                "bridge_field": "caffeine_mg",
                "match_mode": "nearest_number",
                "max_numeric_diff_pct": 0.4,
            },
            "tables": [
                {"id": "primary", "entity_field": "energy_drink"},
                {"id": "secondary", "entity_field": "study_arm"},
            ],
        }
        primary = [
            {
                "entity": "Red Bull 250mL",
                "data": {"energy_drink": "Red Bull 250mL", "caffeine_mg": 80, "taurine_mg": 1000},
                "source": {"url": "https://src-a.example/redbull", "title": "Catalog A", "provider": "src-a.example", "quote": "80 mg"},
                "filled_count": 2,
            },
            {
                "entity": "Rockstar 480mL",
                "data": {"energy_drink": "Rockstar 480mL", "caffeine_mg": 240, "taurine_mg": 2000},
                "source": {"url": "https://src-a.example/rockstar", "title": "Catalog A", "provider": "src-a.example", "quote": "240 mg"},
                "filled_count": 2,
            },
        ]
        secondary = [
            {
                "entity": "Rockstar 480mL clinical arm",
                "data": {"study_arm": "Rockstar 480mL clinical arm", "caffeine_mg": 240, "hr_change_bpm": 4.5, "peak_hr_bpm": 69},
                "source": {"url": "https://pmc.example/trial1", "title": "Trial 1", "provider": "pmc.example", "quote": "4.5 bpm"},
                "filled_count": 3,
            },
            {
                "entity": "Low-dose caffeine 100mg arm",
                "data": {"study_arm": "Low-dose caffeine 100mg arm", "caffeine_mg": 100, "hr_change_bpm": 2.1, "peak_hr_bpm": 66},
                "source": {"url": "https://pmc.example/trial2", "title": "Trial 2", "provider": "pmc.example", "quote": "2.1 bpm"},
                "filled_count": 3,
            },
        ]
        joined = model_compiler.compile_joined_rows(plan, primary, secondary, target_count=5)
        self.assertGreaterEqual(len(joined), 2)
        by_drink = {row["data"]["energy_drink"]: row for row in joined}
        self.assertEqual(by_drink["Rockstar 480mL"]["data"]["hr_change_bpm"], 4.5)
        self.assertIn("Direct entity match", by_drink["Rockstar 480mL"]["data"]["join_basis"])
        self.assertEqual(by_drink["Red Bull 250mL"]["data"]["hr_change_bpm"], 2.1)
        self.assertIn("Bridge join on caffeine_mg", by_drink["Red Bull 250mL"]["data"]["join_basis"])
        self.assertEqual(by_drink["Red Bull 250mL"]["field_sources"]["caffeine_mg"]["provider"], "src-a.example")
        self.assertEqual(by_drink["Red Bull 250mL"]["field_sources"]["hr_change_bpm"]["provider"], "pmc.example")

    def test_compound_duration_and_tonne_scale_grounding(self):
        outage_nums = model_compiler.passage_numbers("AWS outage lasted 4 h 17 min across us-east-1.")
        self.assertTrue(model_compiler.number_grounded(257, outage_nums))
        dac_nums = model_compiler.passage_numbers("Facility planned for 1.32 Mt CO2 per year and pilot 4 kt.")
        self.assertTrue(model_compiler.number_grounded(1320000, dac_nums))
        self.assertTrue(model_compiler.number_grounded(4000, dac_nums))


if __name__ == "__main__":
    unittest.main()
