import json
import tempfile
import unittest
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import atlas_recipes
import country_comparison
import daily_observations
import dataset_builder as builder
import dataset_catalog
import page_analysis


class DatasetChatTests(unittest.TestCase):
    def test_country_join_requires_a_national_observation_and_two_matching_indicators(self):
        comparison = country_comparison
        codes = {"GBR": "United Kingdom", "FRA": "France", "JPN": "Japan"}
        rain = [{"countryiso3code": code, "country": {"value": name}, "value": 950,
                 "date": "2022", "indicator": {"id": "AG.LND.PRCP.MM"}} for code, name in codes.items()]
        deaths = [{"SpatialDim": code, "SpatialDimType": "COUNTRY", "IndicatorCode": "RS_196",
                   "TimeDim": 2021, "NumericValue": 200} for code in codes]
        def api(url, provider, **options):
            return {"value": deaths} if provider == "WHO" else [{}, rain]
        texts = ["In the UK, 250,000 units were sold.", "In Europe, 900,000 units were sold.",
                 "In Japan, 30,000 units were sold."]
        pages = [{"url": f"https://publisher.example/{i}", "title": "National statistics", "content": t}
                 for i, t in enumerate(texts)]
        plan = {"field": "units_sold", "subject": "Example product", "unit": "units", "measure": "unit sales",
                "countries": [{"iso3": code, "query": code} for code in codes]}
        proposed = [{"page": i, "iso3": code, "quote": texts[i], "geography_quote": texts[i], "basis": "reported", "scope": "2015",
                     "value": value} for i, (code, value) in enumerate(zip(codes, (250000, 900000, 72000)))]
        rows = []
        def search(query, **options):
            return [pages[list(codes).index(query)]] if query in codes else []
        result = comparison.collect(plan, 3, lambda: (comparison.indicators(api), "Fixture"), search,
                                    lambda urls, **kw: pages, lambda sys, payload, schema, t: (
                                        dict.fromkeys(comparison.AUDIT["required"], True) if schema is comparison.AUDIT
                                        else {"observations": proposed}),
                                    lambda *a, **k: None, lambda *a: None, rows.append)
        self.assertEqual([row["data"]["iso3"] for row in rows], ["GBR"])
        self.assertEqual(rows[0]["data"][comparison.DEATHS], 200)
        self.assertEqual(rows[0]["data"][comparison.RAIN], 950)
        self.assertEqual(len(rows[0]["references"]), 3)
        self.assertIn("Verified 1 of 3", result["analysis_note"])

    def test_quoted_national_measurements_accept_local_number_formats(self):
        for value, quote in [(5_200_000, "5,2 millions d’unités"), (1_000_000, "eine Million Exemplare"),
                             (293_851, "293.851 exemplaires"), (423_192, "423\u202f192 ventes")]:
            self.assertTrue(country_comparison.quoted_number(value, quote))
        self.assertFalse(country_comparison.quoted_number(52_000_000, "5,2 millions d’unités"))

    def test_keenable_retries_a_rate_limit_within_its_own_budget(self):
        from urllib.error import HTTPError

        def limited_then_ok(*args, **kwargs):
            if provider.call_count == 1:
                cause = HTTPError("https://api.keenable.ai", 429, "Too Many Requests", {"Retry-After": "1"}, None)
                raise builder.BuildError("rate limited") from cause
            return {"results": []}

        spend = builder.KeenableSpend("Keenable", Decimal("0.02"))
        with patch.object(builder, "credential", return_value="fixture"), patch.object(
            builder, "api", side_effect=limited_then_ok
        ) as provider, patch.object(builder.time, "sleep") as pause:
            spend.charge(builder.SEARCH_PRICE)
            self.assertEqual(builder.keenable("search", {"query": "national measurements"}, spend), {"results": []})
        pause.assert_called_once_with(1)
        self.assertEqual(spend.search_calls, 2)
        self.assertEqual(spend.spent, builder.SEARCH_PRICE * 2)

    def test_follow_up_requires_evidence_for_new_fields(self):
        with tempfile.TemporaryDirectory() as tmp:
            outputs = Path(tmp)
            previous = outputs / "20261203-0123456789ab"
            previous.mkdir()
            base = "List products from local woodworking shops"
            (previous / "manifest.json").write_text(json.dumps({"brief": base, "rows": 1}))
            (previous / "dataset.jsonl").write_text(json.dumps({
                "data": {"product": "Oak stool"}, "reference": {"url": "https://example.com/stool"},
            }) + "\n")
            plan = {
                "operation": "records", "source_mode": "discover", "result_limit": 0,
                "entity": "product", "seed_brief": base, "source_queries": [],
                "required_fields": [{"name": "rating", "kind": "retailer_rating", "aliases": []}],
            }
            with patch.object(builder, "OUTPUTS", outputs), patch.object(
                builder, "credential", return_value="fixture"
            ), patch.object(builder.record_enrichment, "plan_request", return_value=plan) as planner, patch.object(
                builder, "select_existing", return_value=({0}, None, None)
            ), patch.object(builder.record_enrichment.Enricher, "enrich") as enrich:
                with self.assertRaisesRegex(builder.BuildError, "Missing: rating"):
                    builder.build("Add verified ratings for each product", 1, previous_build_id=previous.name)
            self.assertIn("Add verified ratings for each product", planner.call_args.args[0])
            self.assertEqual(enrich.call_args.args[0][0]["data"]["product"], "Oak stool")
            self.assertEqual(list(outputs.iterdir()), [previous])

    def test_daily_rail_weather_joins_by_local_date_and_counts_unique_passenger_journeys(self):
        prompt = "create a dataset with trains per day, and average rainfall in helsinki for the last 2 weeks"
        self.assertEqual(daily_observations.requested_days(prompt), 14)
        self.assertIsNone(daily_observations.requested_days(prompt.replace("helsinki", "London")))

        def download(url, **options):
            if url.startswith(daily_observations.RAIL_URL):
                stop = {"stationShortCode": "HKI", "commercialStop": True, "actualTime": "2026-10-24T21:10:00Z"}
                trains = [{"departureDate": "2026-10-24", "trainNumber": 10, "trainCategory": "Commuter",
                           "timeTableRows": [stop, stop]},
                          {"departureDate": "2026-10-24", "trainNumber": 11, "trainCategory": "Cargo",
                           "timeTableRows": [stop]}]
                return json.dumps(trains).encode()
            query = parse_qs(urlsplit(url).query)
            start = datetime.fromisoformat(query["starttime"][0])
            end = datetime.fromisoformat(query["endtime"][0])
            hours = int((end - start) / timedelta(hours=1)) + 1
            self.assertEqual(hours, 25)
            elements = "".join(
                f"<BsWfsElement><Time>{(start + timedelta(hours=h)).isoformat()}</Time>"
                "<ParameterName>r_1h</ParameterName><ParameterValue>0.1</ParameterValue></BsWfsElement>"
                for h in range(hours))
            return f'<FeatureCollection xmlns="urn:test">{elements}</FeatureCollection>'.encode()

        rows, _, summary = daily_observations.collect(1, download, lambda *a, **k: None, today=date(2026, 10, 26))
        self.assertEqual(rows[0]["data"], {"date": "2026-10-25", "trains_per_day": 1, "rainfall_mm": 2.5})
        self.assertEqual(summary["mean_daily_rainfall_mm"], 2.5)

    def test_export_removes_only_fields_without_populated_values(self):
        records = [
            {"data": {"absent": None, "mixed": None, "zero": 0, "flag": False, "text": ""}},
            {"data": {"absent": None, "mixed": "keep", "flag": None}},
            {"data": {"mixed": 9}, "reference": {"url": "https://example.com"}},
        ]
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            path = directory / "dataset.jsonl"
            path.write_text("".join(json.dumps(row) + "\n" for row in records))
            dropped = builder.prune_null_fields(directory, lambda *args, **kwargs: None)
            saved = [json.loads(line) for line in path.read_text().splitlines()]
        self.assertEqual(dropped, {"absent"})
        self.assertEqual(saved[0]["data"], {"mixed": None, "zero": 0, "flag": False, "text": ""})
        self.assertEqual(saved[1]["data"], {"mixed": "keep", "flag": None})
        self.assertEqual(saved[2], records[2])

    def test_concurrent_model_calls_share_one_reservation_limit(self):
        spend = builder.ClaudeSpend("Claude", Decimal("1"))
        with spend.reserve(Decimal("0.70")):
            with self.assertRaises(builder.BudgetLimit), spend.reserve(Decimal("0.40")):
                self.fail("second call exceeded the remaining cap")
        with spend.reserve(Decimal("1")):
            self.assertEqual(spend.reserved, Decimal("1"))

    def test_exact_page_uses_inferred_limit_and_never_searches(self):
        url = "https://en.wikipedia.org/wiki/Test"
        request = f"Rank the three most frequent words on {url}"
        plan = {"operation": "word_frequency", "source_mode": "provided_only", "result_limit": 3,
                "entity": "word", "required_fields": [], "seed_brief": request, "source_queries": []}
        article = {"parse": {"title": "Test", "revid": 120,
                             "text": "<p>And and all. Next next.</p><table><tr><td>ignored</td></tr></table>"}}
        with tempfile.TemporaryDirectory() as tmp, patch.object(builder, "OUTPUTS", Path(tmp)), patch.object(
            builder, "credential", return_value="fixture"
        ), patch.object(builder.record_enrichment, "plan_request", return_value=plan) as planner, patch.object(
            builder, "api", return_value=article
        ) as api, patch.object(builder, "keenable", side_effect=AssertionError("Page route used web discovery")):
            manifest = builder.build(request, 5, keenable_budget=0)
            output = (Path(tmp) / manifest["id"] / "dataset.jsonl").read_text()

        self.assertEqual(planner.call_args.args[-1], [url])
        self.assertIn("action=parse", api.call_args.args[0])
        self.assertEqual((manifest["rows"], manifest["computed_rows"], manifest["generated_rows"]), (3, 3, 0))
        self.assertEqual(manifest["sources"][0]["revision"], 120)
        self.assertEqual(manifest["page_analysis"]["tokens"], 5)
        self.assertEqual((manifest["sources_seen"], manifest["unstructured_lines_parsed"]), (1, 1))
        self.assertEqual([json.loads(line)["data"] for line in output.splitlines()], [
            {"rank": 1, "word": "and", "frequency": 2},
            {"rank": 2, "word": "next", "frequency": 2},
            {"rank": 3, "word": "all", "frequency": 1},
        ])

    def test_source_stats_deduplicate_search_hits_and_retried_text(self):
        spend = builder.KeenableSpend("Keenable", Decimal("1"))
        with patch.object(builder, "credential", return_value=""), patch.object(builder, "api", return_value={
            "results": [{"url": "https://example.com/article?utm_medium=search"},
                        {"url": "https://example.com/article#intro"},
                        {"url": "https://example.org/other"}],
        }):
            builder.keenable("search", {"query": "example"}, spend)
        spend.source_stats.parse("https://example.com/article", "First line\n\nSecond line\r\n  ")
        spend.source_stats.parse("https://example.com/article#intro", "First line\n\nSecond line\r\n  ")
        spend.source_stats.see("https://data.example.com/structured")
        self.assertEqual(spend.source_stats.receipt(), {"sources_seen": 3, "unstructured_lines_parsed": 2})

    def test_article_count_excludes_references_and_preserves_inline_words(self):
        article = (
            '<div class="toc"><p>ignore</p></div><h2 id="History">History</h2>'
            '<p>Wed<b>nes</b>day<sup class="reference"><a>ignore</a></sup> '
            'NASA’s NASA\'s. Café café low-cost.</p><h2 id="References">References</h2><p>ignore</p>'
        )
        rows, stats = page_analysis.rank_words(page_analysis.article_text(article), 20)
        self.assertEqual({row["word"]: row["frequency"] for row in rows}, {
            "history": 1, "wednesday": 1, "nasa's": 2, "café": 2, "low": 1, "cost": 1,
        })
        self.assertEqual(stats["tokens"], 8)

    def test_exact_non_wikipedia_fetch_rejects_truncated_content(self):
        with patch.object(builder, "credential", return_value="fixture"), patch.object(
            builder, "keenable", return_value={"results": [{"content": "short", "truncated": True}]}
        ) as provider:
            with self.assertRaisesRegex(builder.BuildError, "complete text"):
                builder.compute_page_frequency("https://example.com/report", 10,
                                               builder.KeenableSpend("Keenable", Decimal("0.01")), lambda *a, **k: None)
            self.assertEqual(provider.call_args.args[0], "fetch")
            self.assertEqual(provider.call_args.args[1]["urls"], ["https://example.com/report"])

    def test_empty_source_batches_trigger_one_replan_and_stop(self):
        request = "List products from local woodworking shops"
        plan = {"operation": "records", "source_mode": "discover", "result_limit": 0,
                "entity": "product", "required_fields": [], "seed_brief": request, "source_queries": []}

        def batches(*args, **kwargs):
            for index in range(3):
                yield [builder.Source(f"https://example.com/{index}", "shop")]
            self.fail("Pulled another source batch after three failed batches")

        with tempfile.TemporaryDirectory() as tmp, patch.object(builder, "OUTPUTS", Path(tmp)), patch.object(
            builder, "credential", return_value="fixture"
        ), patch.object(builder.record_enrichment, "plan_request", return_value=plan), patch.object(
            builder, "existing_rows", return_value=iter(())
        ), patch.object(builder, "source_batches", side_effect=batches), patch.object(
            builder, "gather", return_value=({}, [])
        ) as gather, patch.object(builder, "model_json", return_value=({"query": "woodworking shop catalog"}, {})) as model, patch.object(
            builder, "search_sources", return_value=[]
        ) as search:
            with self.assertRaisesRegex(builder.BuildError, "three|3 consecutive"):
                builder.build(request, 5, use_orchestrator=False)
            self.assertEqual(gather.call_count, 3)
            self.assertEqual(model.call_count, 1)
            self.assertEqual(search.call_args.args[0], "woodworking shop catalog")

    def test_names_both_datasets_in_a_merge_brief(self):
        self.assertEqual(dataset_catalog.dataset_ids("Combine openai/gsm8k and ChilleD/SVAMP"),
                         ["openai/gsm8k", "ChilleD/SVAMP"])

    def test_numeric_import_requires_a_number_or_explicit_final_answer(self):
        self.assertEqual(builder.source_number("The cost was 20 + 5.\n#### 25"), 25)
        self.assertEqual(builder.source_number("1,250.5"), 1250.5)
        self.assertIsNone(builder.source_number("The cost was 20 + 5."))

    def test_import_mapping_does_not_repeat_already_joined_text(self):
        body = "Two books cost 6 dollars."
        question = "What does one book cost?"
        data = {"body": body, "question": question, "combined": f"{body} {question}"}
        columns = [{"name": "problem", "sources": ["data.body", "data.combined", "data.question"],
                    "operation": "join_text"}]
        self.assertEqual(builder.apply_columns(data, columns), {"problem": data["combined"]})

    def test_numeric_claim_must_appear_in_its_cited_quote(self):
        source = builder.Source("https://example.com/annual-report", "Annual report")
        quote = "The wind farm capacity reported for the year was 250 MW."
        row = {"entity": "Test wind farm", "observations": [
            {"year": 0, "evidence_id": "p1", "quote": quote,
             "fields": [{"name": "capacity_mw", "value": 350}]}
        ]}
        rows, rejected = builder.validate([row], {"p1": (source, quote + " A separate project reported 350 MW.")},
                                          [], 1, lambda *a, **k: None, seen=set(), offset=0)
        self.assertEqual((rows, rejected), ([], 1))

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

    def test_keenable_batched_pages_and_funding_source(self):
        spend = builder.KeenableSpend("Keenable", Decimal(1))
        def page(paid, usd):
            return {"usage": {"paid": paid, "cost": {"amount_decimal": usd, "currency": "usd"}}}
        with patch.object(builder, "credential", return_value="fixture"), patch.object(
            builder, "api", side_effect=[page(False, "0.004"), {"results": [
                page(False, "0.004"), page(True, "0.006"), {"error": "unavailable"}]},
                builder.BuildError("interrupted")]
        ):
            builder.keenable("search", {"query": "county AQI"}, spend)
            builder.keenable("fetch", {"urls": ["a", "b", "c"]}, spend)
            with self.assertRaises(builder.BuildError):
                builder.keenable("search", {"query": "EPA"}, spend)
        self.assertEqual(spend.receipt(), {
            "search_calls": 2, "fetch_calls": 1, "pages_requested": 3,
            "free_allowance_value_usd": "0.008", "prepaid_spend_usd": "0.006", "unconfirmed_units": 2,
        })

    def test_keyless_search_does_not_consume_org_allowance(self):
        spend = builder.KeenableSpend("Keenable", Decimal(0))
        with patch.object(builder, "credential", return_value=None), patch.object(builder, "api", return_value={}):
            builder.keenable("search", {"query": "rail"}, spend)
        self.assertEqual(spend.search_calls, 1)
        self.assertEqual(spend.missing_receipts, 0)
        self.assertEqual(spend.prepaid_usd + spend.allowance_usd, 0)

    def test_truncated_response_records_usage(self):
        spend = builder.ClaudeSpend("Claude", Decimal(1))
        usage = {"input_tokens": 421, "output_tokens": 35}
        with patch.object(builder, "api", return_value={"usage": usage, "stop_reason": "max_tokens"}):
            with self.assertRaises(builder.BuildError):
                builder.model_json("system", "brief", {}, 50, "test", spend)
        self.assertEqual(spend.tokens, usage)
        self.assertEqual(spend.calls, 1)
        self.assertGreater(spend.spent, 0)
