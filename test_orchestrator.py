import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import app as workspace_app
import creem_billing
import model_compiler
import orchestrator


class OrchestratorTests(unittest.TestCase):
    def test_retries_a_text_reply_before_source_discovery(self):
        turns = iter([
            {"content": [{"type": "tool_use", "id": "plan", "name": "set_plan",
                          "input": {"goal": "Daily measurements", "columns": ["date", "value"]}}]},
            {"content": [{"type": "text", "text": "The plan is ready."}]},
            {"content": [{"type": "tool_use", "id": "search", "name": "keenable_search",
                          "input": {"query": "Daily measurements publisher API"}},
                         {"type": "tool_use", "id": "done", "name": "finish_dataset", "input": {}}]},
        ])
        events = []
        queries = []
        def search(query, **options):
            queries.append(query)
            return []

        state = orchestrator.run_orchestrator(
            brief="Daily measurements", target_rows=2, max_turns=4,
            call_claude_tools=lambda *_: next(turns),
            keenable_search_fn=search, keenable_fetch_fn=lambda *_: [],
            read_image_api=lambda _: None, read_image_bytes=lambda _: b"", ask_vision=lambda *_: None,
            create_monitor_fn=lambda **_: None, emit=lambda event, **info: events.append(event),
            save_photo_fn=lambda *_: None, on_row_committed=lambda _: None,
        )
        self.assertEqual(state["turns"], 3)
        self.assertEqual(events.count("orchestrator_retry"), 1)
        self.assertEqual(queries, ["Daily measurements publisher API"])

    def test_search_only_finish_reads_shortlist_before_stopping(self):
        url = "https://example.org/country-observations"
        turns = iter([
            {"content": [{"type": "tool_use", "id": "s", "name": "keenable_search", "input": {"query": "national data"}}]},
            {"content": [{"type": "tool_use", "id": "f", "name": "finish_dataset", "input": {"summary": "No data."}}]},
            {"content": [{"type": "tool_use", "id": "g", "name": "finish_dataset", "input": {"summary": "No matching records."}}]},
        ])
        reads = []
        def fetch(urls, **options):
            reads.extend(urls)
            return [{"url": url, "content": "Country estimates are under review. " * 8}]
        state = orchestrator.run_orchestrator(
            brief="national data", target_rows=2, call_claude_tools=lambda *_: next(turns),
            keenable_search_fn=lambda *a, **k: [{"url": url}], keenable_fetch_fn=fetch, read_image_api=None,
            read_image_bytes=None, ask_vision=None, create_monitor_fn=None, emit=lambda *a, **k: None,
            save_photo_fn=None, on_row_committed=None)
        self.assertEqual(reads, [url])
        self.assertEqual(state["summary"], "No matching records.")

    def test_multi_source_row_and_number_grounding(self):
        """Claude combines two different Keenable sources into one verified row; ungrounded numbers are nulled."""
        turns = iter([
            {
                "content": [
                    {
                        "type": "tool_use",
                        "id": "t1",
                        "name": "set_plan",
                        "input": {
                            "task_type": "classification",
                            "goal": "Predict energy drink from heart rate response",
                            "reasoning": "Combine drink caffeine profiles with clinical heart rate trials.",
                            "include_images": False,
                            "needs_bridge_join": True,
                            "bridge_field": "caffeine_mg",
                            "columns": [
                                {"name": "energy_drink", "kind": "text", "description": "Drink brand"},
                                {"name": "caffeine_mg", "kind": "number", "unit": "mg", "description": "Caffeine per serving"},
                                {"name": "hr_change_bpm", "kind": "number", "unit": "bpm", "description": "Heart rate change"},
                                {"name": "fake_metric", "kind": "number", "unit": "x", "description": "Hallucinated number"},
                            ],
                        },
                    },
                    {
                        "type": "tool_use",
                        "id": "t2",
                        "name": "keenable_search",
                        "input": {"query": "Red Bull caffeine content mg", "objective": "Find drink caffeine table"},
                    },
                    {
                        "type": "tool_use",
                        "id": "t3",
                        "name": "keenable_search",
                        "input": {"query": "energy drink 80 mg caffeine heart rate bpm clinical trial", "objective": "Find HR trial"},
                    },
                ]
            },
            {
                "content": [
                    {
                        "type": "tool_use",
                        "id": "t4",
                        "name": "keenable_fetch",
                        "input": {
                            "urls": ["https://example.org/drinks", "https://pmc.ncbi.nlm.nih.gov/articles/PMC12345"],
                            "focus_terms": ["caffeine", "mg", "bpm"],
                        },
                    }
                ]
            },
            {
                "content": [
                    {
                        "type": "tool_use",
                        "id": "t5",
                        "name": "commit_rows",
                        "input": {
                            "rows": [
                                {
                                    "label": "Red Bull 250 mL",
                                    "data": {
                                        "energy_drink": "Red Bull",
                                        "caffeine_mg": 80,
                                        "hr_change_bpm": 5.2,
                                        "fake_metric": 9999,
                                        "regions": ["Austria", "Global", "Austria"],
                                    },
                                    "citations": [
                                        {
                                            "evidence_id": "E1",
                                            "quote": "A standard 250 mL can of Red Bull contains 80 mg of caffeine.",
                                            "fields": ["energy_drink", "caffeine_mg"],
                                        },
                                        {
                                            "evidence_id": "E2",
                                            "quote": "Consumption of an 80 mg caffeine energy drink increased heart rate by 5.2 bpm.",
                                            "fields": ["hr_change_bpm", "fake_metric"],
                                        },
                                    ],
                                },
                                {
                                    "label": "Bad Quote Row",
                                    "data": {"energy_drink": "Bogus", "caffeine_mg": 100},
                                    "citations": [
                                        {
                                            "evidence_id": "E1",
                                            "quote": "This quote definitely does not exist anywhere in the fetched text.",
                                            "fields": ["energy_drink", "caffeine_mg"],
                                        }
                                    ],
                                },
                            ]
                        },
                    },
                    {
                        "type": "tool_use",
                        "id": "t6",
                        "name": "finish_dataset",
                        "input": {"summary": "Compiled 1 multi-source verified row."},
                    },
                ]
            },
        ])

        fetch_calls = []

        def fake_search(query, **kwargs):
            if "Red Bull" in query:
                return [{"url": "https://example.org/drinks", "title": "Drink Nutrition", "snippet": "Red Bull 80 mg"}]
            return [{"url": "https://pmc.ncbi.nlm.nih.gov/articles/PMC12345", "title": "PMC HR Trial", "snippet": "5.2 bpm"}]

        def fake_fetch(urls, **kwargs):
            fetch_calls.append(list(urls))
            return [
                {
                    "url": "https://example.org/drinks",
                    "title": "Drink Nutrition",
                    "content": ("A standard 250 mL can of Red Bull contains 80 mg of caffeine and 1000 mg taurine. " * 4),
                },
                {
                    "url": "https://pmc.ncbi.nlm.nih.gov/articles/PMC12345",
                    "title": "PMC HR Trial",
                    "content": ("In healthy volunteers, consumption of an 80 mg caffeine energy drink increased heart rate by 5.2 bpm at 60 minutes. " * 4),
                },
            ]

        committed = []
        state = orchestrator.run_orchestrator(
            brief="Predict energy drink from heart rate",
            target_rows=3,
            call_claude_tools=lambda sys, msgs, tools: next(turns),
            keenable_search_fn=fake_search,
            keenable_fetch_fn=fake_fetch,
            read_image_api=lambda u: None,
            read_image_bytes=lambda u: b"",
            ask_vision=lambda *a, **k: {"best_index": None, "reason": "unused"},
            create_monitor_fn=lambda **k: {"id": "mon_1", **k},
            emit=lambda *a, **k: None,
            save_photo_fn=lambda rid, data, ext: f"images/{rid}.{ext}",
            on_row_committed=committed.append,
        )

        self.assertEqual(len(committed), 1)
        self.assertEqual(state["rejected"], 1)

        row = committed[0]
        self.assertEqual(row["data"]["caffeine_mg"], 80)
        self.assertEqual(row["data"]["hr_change_bpm"], 5.2)
        self.assertEqual(row["data"]["regions"], ["Austria", "Global"])
        # Hallucinated number must be nulled by deterministic grounding check.
        self.assertIsNone(row["data"]["fake_metric"])
        # Multi-source field attribution preserved.
        self.assertEqual(row["field_sources"]["caffeine_mg"]["url"], "https://example.org/drinks")
        self.assertEqual(row["field_sources"]["hr_change_bpm"]["url"], "https://pmc.ncbi.nlm.nih.gov/articles/PMC12345")
        self.assertEqual(len(row["references"]), 2)
        self.assertEqual(len(fetch_calls), 1)

    def test_pure_photo_row_and_monitor_tool(self):
        """Orchestrator supports pure labeled-photo rows without text citations and Keenable monitor creation."""
        turns = iter([
            {
                "content": [
                    {
                        "type": "tool_use",
                        "id": "p1",
                        "name": "set_plan",
                        "input": {
                            "task_type": "image_classification",
                            "goal": "Labeled dog photos",
                            "reasoning": "Collect verified open photos of dogs.",
                            "include_images": True,
                            "needs_bridge_join": False,
                            "columns": [],
                        },
                    },
                    {
                        "type": "tool_use",
                        "id": "p2",
                        "name": "find_verified_photo",
                        "input": {"entity_name": "Golden Retriever", "visual_subject": "dog"},
                    },
                    {
                        "type": "tool_use",
                        "id": "p3",
                        "name": "create_keenable_monitor",
                        "input": {"name": "Dog updates", "query": "golden retriever dataset", "every": "7d"},
                    },
                ]
            },
            {
                "content": [
                    {
                        "type": "tool_use",
                        "id": "p4",
                        "name": "commit_rows",
                        "input": {
                            "rows": [
                                {
                                    "label": "Golden Retriever",
                                    "data": {},
                                    "citations": [],
                                    "photo_id": "P1",
                                }
                            ]
                        },
                    },
                    {
                        "type": "tool_use",
                        "id": "p5",
                        "name": "finish_dataset",
                        "input": {"summary": "1 verified dog photo."},
                    },
                ]
            },
        ])

        fake_photo = (
            {
                "width": 800,
                "height": 600,
                "sha256": "abc123",
                "image_reference": {
                    "provider": "Wikimedia Commons",
                    "url": "https://commons.wikimedia.org/wiki/File:Dog.jpg",
                    "image_url": "https://upload.wikimedia.org/dog.jpg",
                    "license": "CC BY 4.0",
                },
            },
            b"\xff\xd8\xffFAKEJPG",
            "jpg",
        )
        saved_photos = []
        committed = []

        with patch.object(model_compiler, "find_entity_photo", return_value=fake_photo):
            state = orchestrator.run_orchestrator(
                brief="Photos of dogs, keep updated weekly",
                target_rows=1,
                call_claude_tools=lambda sys, msgs, tools: next(turns),
                keenable_search_fn=lambda *a, **k: [],
                keenable_fetch_fn=lambda *a, **k: [],
                read_image_api=lambda u: None,
                read_image_bytes=lambda u: b"",
                ask_vision=lambda *a, **k: {"best_index": 0, "reason": "ok"},
                create_monitor_fn=lambda **k: {"id": "mon_dog", "status": "active", **k},
                emit=lambda *a, **k: None,
                save_photo_fn=lambda rid, data, ext: (saved_photos.append((rid, ext)), f"images/{rid}.{ext}")[1],
                on_row_committed=committed.append,
            )

        self.assertTrue(state["has_images"])
        self.assertEqual(len(committed), 1)
        self.assertEqual(committed[0]["image"], "images/row-0001.jpg")
        self.assertEqual(committed[0]["labels"], ["Golden Retriever"])
        self.assertEqual(committed[0]["image_reference"]["image_url"], "https://upload.wikimedia.org/dog.jpg")
        self.assertEqual(len(state["monitors"]), 1)
        self.assertEqual(state["monitors"][0]["id"], "mon_dog")

    def test_rejects_cross_entity_citation_mismatch(self):
        """Non-bridge rows cannot cite a source page about a completely different entity."""
        turns = iter([
            {
                "content": [
                    {
                        "type": "tool_use",
                        "id": "m1",
                        "name": "set_plan",
                        "input": {
                            "task_type": "tabular",
                            "goal": "Plant toxicity",
                            "reasoning": "Fetch one page per plant.",
                            "include_images": False,
                            "needs_bridge_join": False,
                            "columns": [{"name": "species", "kind": "text", "description": "Species"}],
                        },
                    },
                    {
                        "type": "tool_use",
                        "id": "m2",
                        "name": "keenable_fetch",
                        "input": {"urls": ["https://en.wikipedia.org/wiki/Nerium"]},
                    },
                ]
            },
            {
                "content": [
                    {
                        "type": "tool_use",
                        "id": "m3",
                        "name": "commit_rows",
                        "input": {
                            "rows": [
                                {
                                    "label": "Rhododendron ponticum",
                                    "data": {"species": "Rhododendron ponticum", "human_toxicity": "toxic"},
                                    "citations": [
                                        {
                                            "evidence_id": "E1",
                                            "quote": "It is a highly poisonous plant to humans",
                                            "fields": ["species", "human_toxicity"],
                                        }
                                    ],
                                }
                            ]
                        },
                    },
                    {"type": "tool_use", "id": "m4", "name": "finish_dataset", "input": {"summary": "done"}},
                ]
            },
        ])
        committed = []
        state = orchestrator.run_orchestrator(
            brief="Plant toxicity",
            target_rows=1,
            call_claude_tools=lambda sys, msgs, tools: next(turns),
            keenable_search_fn=lambda *a, **k: [],
            keenable_fetch_fn=lambda urls, **k: [{
                "url": "https://en.wikipedia.org/wiki/Nerium",
                "title": "Nerium oleander",
                "content": ("Nerium oleander is an ornamental shrub. It is a highly poisonous plant to humans and livestock. " * 4),
            }],
            read_image_api=lambda u: None,
            read_image_bytes=lambda u: b"",
            ask_vision=lambda *a, **k: {"best_index": None, "reason": "unused"},
            create_monitor_fn=lambda **k: {},
            emit=lambda *a, **k: None,
            save_photo_fn=lambda rid, data, ext: f"images/{rid}.{ext}",
            on_row_committed=committed.append,
        )
        self.assertEqual(len(committed), 0)
        self.assertEqual(state["rejected"], 1)

    def test_dedup_ignores_join_basis_wording_differences(self):
        """Duplicate entity rows differing only in join_basis prose are rejected."""
        turns = iter([
            {
                "content": [
                    {
                        "type": "tool_use",
                        "id": "d1",
                        "name": "set_plan",
                        "input": {
                            "task_type": "tabular",
                            "goal": "Coffee cultivars",
                            "reasoning": "Test dedup",
                            "include_images": False,
                            "needs_bridge_join": False,
                            "columns": [
                                {"name": "taxon", "kind": "text", "description": "Species"},
                                {"name": "rust_rating", "kind": "category", "description": "Rust resistance"},
                            ],
                        },
                    },
                    {
                        "type": "tool_use",
                        "id": "d2",
                        "name": "keenable_fetch",
                        "input": {"urls": ["https://pmc.ncbi.nlm.nih.gov/articles/PMC999"]},
                    },
                ]
            },
            {
                "content": [
                    {
                        "type": "tool_use",
                        "id": "d3",
                        "name": "commit_rows",
                        "input": {
                            "rows": [
                                {
                                    "label": "Coffea liberica",
                                    "data": {"taxon": "Coffea liberica", "rust_rating": "resistant", "join_basis": "Version A"},
                                    "citations": [{"evidence_id": "E1", "quote": "Coffea liberica shows high resistance to coffee leaf rust", "fields": ["taxon", "rust_rating"]}],
                                },
                                {
                                    "label": "Coffea liberica",
                                    "data": {"taxon": "Coffea liberica", "rust_rating": "resistant", "join_basis": "Slightly reworded version B"},
                                    "citations": [{"evidence_id": "E1", "quote": "Coffea liberica shows high resistance to coffee leaf rust", "fields": ["taxon", "rust_rating"]}],
                                },
                            ]
                        },
                    },
                    {"type": "tool_use", "id": "d4", "name": "finish_dataset", "input": {"summary": "done"}},
                ]
            },
        ])
        committed = []
        state = orchestrator.run_orchestrator(
            brief="Coffee cultivars",
            target_rows=4,
            call_claude_tools=lambda sys, msgs, tools: next(turns),
            keenable_search_fn=lambda *a, **k: [],
            keenable_fetch_fn=lambda urls, **k: [{
                "url": "https://pmc.ncbi.nlm.nih.gov/articles/PMC999",
                "title": "Coffea liberica study",
                "content": ("Coffea liberica shows high resistance to coffee leaf rust in field trials. " * 6),
            }],
            read_image_api=lambda u: None,
            read_image_bytes=lambda u: b"",
            ask_vision=lambda *a, **k: {"best_index": None, "reason": "unused"},
            create_monitor_fn=lambda **k: {},
            emit=lambda *a, **k: None,
            save_photo_fn=lambda rid, data, ext: f"images/{rid}.{ext}",
            on_row_committed=committed.append,
        )
        self.assertEqual(len(committed), 1)
        self.assertEqual(state["rejected"], 1)

    def test_bulk_extract_and_stage_three_way_inner_join(self):
        """Stage a partial join and retain all three citations on complete rows."""
        turns = iter([
            {
                "content": [
                    {
                        "type": "tool_use",
                        "id": "plan",
                        "name": "set_plan",
                        "input": {
                            "goal": "Compare hearing loss, music venues and average attendance by state",
                            "columns": ["state", "hearing_loss_pct", "music_venues", "average_attendance"],
                            "required_fields": ["state", "hearing_loss_pct", "music_venues", "average_attendance"],
                            "row_grain": "One row per US state",
                        },
                    },
                    {
                        "type": "tool_use",
                        "id": "b1",
                        "name": "extract_bulk_from_url",
                        "input": {
                            "url": "https://cdc.example/hearing",
                            "table_name": "hearing_loss",
                            "key_field": "state",
                            "columns": [
                                {"name": "state", "kind": "text", "description": "US state"},
                                {"name": "hearing_loss_pct", "kind": "number", "description": "Hearing loss %"},
                            ],
                        },
                    },
                    {
                        "type": "tool_use",
                        "id": "b2",
                        "name": "extract_bulk_from_url",
                        "input": {
                            "url": "https://bls.example/venues",
                            "table_name": "music_venues",
                            "key_field": "state",
                            "columns": [
                                {"name": "state", "kind": "text", "description": "US state"},
                                {"name": "music_venues", "kind": "number", "description": "Live music venues"},
                            ],
                        },
                    },
                ]
            },
            {
                "content": [
                    {
                        "type": "tool_use",
                        "id": "b3",
                        "name": "join_and_commit_tables",
                        "input": {
                            "left_table": "T1",
                            "right_table": "T2",
                            "left_key": "state",
                            "right_key": "state",
                            "join_mode": "exact_normalized",
                            "join_basis": "Inner join of CDC hearing loss and BLS venues by US state",
                            "store_only": True,
                        },
                    },
                    {
                        "type": "tool_use",
                        "id": "b4",
                        "name": "extract_bulk_from_url",
                        "input": {
                            "url": "https://attendance.example/venues",
                            "table_name": "attendance",
                            "key_field": "state",
                            "columns": [
                                {"name": "state", "kind": "text", "description": "US state"},
                                {"name": "average_attendance", "kind": "number", "description": "Mean audience size"},
                                {"name": "survey_count", "kind": "number", "description": "Number of responses"},
                            ],
                        },
                    },
                ]
            },
            {
                "content": [
                    {
                        "type": "tool_use",
                        "id": "b5",
                        "name": "join_and_commit_tables",
                        "input": {
                            "left_table": "T3",
                            "right_table": "T4",
                            "left_key": "state",
                            "right_key": "state",
                            "join_basis": "Compare state-level hearing loss, venues and attendance",
                        },
                    },
                    {"type": "tool_use", "id": "b6", "name": "finish_dataset", "input": {"summary": "done"}},
                ]
            },
            {"content": [{"type": "tool_use", "id": "b7", "name": "finish_dataset",
                          "input": {"summary": "Only California has a verified attendance value."}}]},
        ])

        def fake_fetch(urls, **k):
            u = urls[0]
            if "cdc" in u:
                return [{"url": u, "title": "CDC Hearing", "content": ("| State | Hearing Loss % |\n|---|---|\n| California | 12.3 |\n| New York | 14.1 |\n" * 4)}]
            if "attendance" in u:
                return [{"url": u, "title": "Venue attendance", "content": ("| State | Mean attendance | Responses |\n|---|---|---|\n| CA | 350 | 20 |\n| NY | 520 | 30 |\n" * 4)}]
            return [{"url": u, "title": "BLS Venues", "content": ("| State | Venues |\n|---|---|\n| CA | 640 |\n| NY | 520 |\n" * 4)}]

        def fake_chunk_extract(sys_p, payload, schema, max_tok):
            if payload["table_name"] == "hearing_loss":
                return {"rows": [
                    {"key": "California", "quote": "California | 12.3", "fields": [{"name": "state", "value": "California"}, {"name": "hearing_loss_pct", "value": 12.3}]},
                    {"key": "New York", "quote": "New York | 14.1", "fields": [{"name": "state", "value": "New York"}, {"name": "hearing_loss_pct", "value": 14.1}]},
                ]}
            if payload["table_name"] == "attendance":
                return {"rows": [
                    {"key": "CA", "quote": "CA | 350", "fields": [{"name": "state", "value": "CA"}, {"name": "average_attendance", "value": 350}]},
                    {"key": "NY", "quote": "NY | 520 | 30", "fields": [{"name": "state", "value": "NY"}, {"name": "average_attendance", "value": 640}, {"name": "survey_count", "value": 30}]},
                ]}
            return {"rows": [
                {"key": "CA", "quote": "CA | 640", "fields": [{"name": "state", "value": "CA"}, {"name": "music_venues", "value": 640}]},
                {"key": "NY", "quote": "NY | 520", "fields": [{"name": "state", "value": "NY"}, {"name": "music_venues", "value": 520}]},
            ]}

        committed = []
        state = orchestrator.run_orchestrator(
            brief="Compare hearing loss, music venues and average attendance by state",
            target_rows=2,
            call_claude_tools=lambda sys, msgs, tools: next(turns),
            keenable_search_fn=lambda *a, **k: [],
            keenable_fetch_fn=fake_fetch,
            read_image_api=lambda u: None,
            read_image_bytes=lambda u: b"",
            ask_vision=lambda *a, **k: {"best_index": None, "reason": "unused"},
            create_monitor_fn=lambda **k: {},
            emit=lambda *a, **k: None,
            save_photo_fn=lambda rid, data, ext: f"images/{rid}.{ext}",
            on_row_committed=committed.append,
            extract_chunk_fn=fake_chunk_extract,
        )
        self.assertEqual(len(committed), 1)
        self.assertEqual(committed[0]["data"]["state"], "California")
        self.assertEqual(committed[0]["data"]["hearing_loss_pct"], 12.3)
        self.assertEqual(committed[0]["data"]["music_venues"], 640)
        self.assertEqual(committed[0]["data"]["average_attendance"], 350)
        self.assertEqual(len(committed[0]["references"]), 3)
        self.assertEqual(state["missing_required_fields"], {"average_attendance": 1})
        self.assertEqual(state["finish_rejects"], 1)

    def test_saved_sessions_crud_api(self):
        """POST/GET/DELETE /sessions persists chat sessions and enriches build row counts."""
        from http.server import ThreadingHTTPServer
        from threading import Thread
        from urllib.request import Request, urlopen

        with tempfile.TemporaryDirectory() as tmp:
            outputs = Path(tmp)
            run_id = "20261203-112233445566"
            run_dir = outputs / run_id
            run_dir.mkdir(parents=True)
            (run_dir / "manifest.json").write_text(json.dumps({"id": run_id, "rows": 7}), encoding="utf-8")

            with patch.object(workspace_app, "OUTPUTS", outputs), patch.object(creem_billing, "OUTPUTS", outputs):
                server = ThreadingHTTPServer(("127.0.0.1", 0), workspace_app.Workspace)
                port = server.server_address[1]
                thread = Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    req = Request(
                        f"http://127.0.0.1:{port}/sessions",
                        data=json.dumps({
                            "messages": [{"role": "request", "text": "Leaves toxicity dataset"}],
                            "build_id": run_id,
                            "status": "Complete",
                            "activity": "Compiled 7 rows",
                        }).encode(),
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with urlopen(req) as resp:
                        created = json.loads(resp.read())
                    self.assertEqual(created["rows"], 7)
                    self.assertEqual(created["title"], "Leaves toxicity dataset")
                    sid = created["id"]

                    with urlopen(f"http://127.0.0.1:{port}/sessions") as resp:
                        listed = json.loads(resp.read())["sessions"]
                    self.assertEqual([s["id"] for s in listed], [sid])

                    del_req = Request(f"http://127.0.0.1:{port}/sessions/{sid}", method="DELETE")
                    with urlopen(del_req) as resp:
                        self.assertTrue(json.loads(resp.read())["deleted"])

                    with urlopen(f"http://127.0.0.1:{port}/sessions") as resp:
                        self.assertEqual(json.loads(resp.read())["sessions"], [])

                    # Saved builds endpoint lists builds that have dataset.jsonl
                    (run_dir / "dataset.jsonl").write_text(json.dumps({"id": "row-0001", "data": {"a": 1}}) + "\n", encoding="utf-8")
                    with urlopen(f"http://127.0.0.1:{port}/builds") as resp:
                        builds = json.loads(resp.read())["builds"]
                    self.assertEqual([b["id"] for b in builds], [run_id])
                    self.assertEqual(builds[0]["rows"], 7)
                finally:
                    server.shutdown()
                    server.server_close()

    def test_preview_zip_bundles_only_free_preview_images(self):
        """preview.zip bundles preview.jsonl + ONLY the free-preview image files, never locked rows."""
        with tempfile.TemporaryDirectory() as tmp:
            outputs = Path(tmp)
            run_id = "20261203-abcdef123456"
            run_dir = outputs / run_id
            img_dir = run_dir / "images"
            img_dir.mkdir(parents=True)
            rows = []
            for i in range(1, 6):
                (img_dir / f"row-{i:04d}.jpg").write_bytes(f"JPG-{i}".encode())
                rows.append({"id": f"row-{i:04d}", "image": f"images/row-{i:04d}.jpg", "data": {"n": i}})
            (run_dir / "dataset.jsonl").write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")
            (run_dir / "manifest.json").write_text(json.dumps({"id": run_id, "rows": 5, "download_filename": "dataset.zip"}), encoding="utf-8")

            # Verify free preview cap for 5 rows is 2
            self.assertEqual(creem_billing.free_preview_limit(5), 2)

            # Simulate HTTP GET /download/<run_id>/preview.zip and /image/<run_id>/row-0003.jpg via handler helper
            from http.server import ThreadingHTTPServer
            from threading import Thread
            from urllib.error import HTTPError
            from urllib.request import urlopen

            with patch.object(workspace_app, "OUTPUTS", outputs), patch.object(creem_billing, "OUTPUTS", outputs):
                server = ThreadingHTTPServer(("127.0.0.1", 0), workspace_app.Workspace)
                port = server.server_address[1]
                thread = Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    # Preview ZIP contains preview.jsonl (2 lines) + row-0001.jpg + row-0002.jpg ONLY
                    with urlopen(f"http://127.0.0.1:{port}/download/{run_id}/preview.zip") as resp:
                        self.assertEqual(resp.status, 200)
                        raw_zip = resp.read()
                    with zipfile.ZipFile(io.BytesIO(raw_zip)) as zf:
                        names = sorted(zf.namelist())
                        self.assertEqual(names, ["images/row-0001.jpg", "images/row-0002.jpg", "preview.jsonl"])
                        preview_lines = zf.read("preview.jsonl").decode().strip().splitlines()
                        self.assertEqual(len(preview_lines), 2)

                    # Preview row image loads cleanly (200)
                    with urlopen(f"http://127.0.0.1:{port}/image/{run_id}/row-0001.jpg") as resp:
                        self.assertEqual(resp.status, 200)
                        self.assertEqual(resp.read(), b"JPG-1")

                    # Locked row image returns 402 before Creem unlock
                    with self.assertRaises(HTTPError) as ctx:
                        urlopen(f"http://127.0.0.1:{port}/image/{run_id}/row-0003.jpg")
                    self.assertEqual(ctx.exception.code, 402)
                finally:
                    server.shutdown()
                    server.server_close()

    def test_bulk_extract_splits_chunk_on_output_limit(self):
        """When Haiku hits OutputLimit on a dense table chunk, extract_bulk_from_url halves and retries instead of dropping rows."""
        class OutputLimit(Exception):
            pass

        table_lines = [
            "| Drink | Serving | Caffeine |",
            "|---|---|---|",
            "| Red Bull | 8.4 fl oz | 80 mg |",
            "| Monster | 16 fl oz | 160 mg |",
            "| Celsius | 12 fl oz | 200 mg |",
            "| Bang | 16 fl oz | 300 mg |",
        ]
        page_text = "\n".join(table_lines) + "\n" + ("Additional note about energy drinks and caffeine content.\n" * 3)
        calls = []

        def fake_chunk_extract(sys_p, payload, schema, max_tok):
            chunk = payload["chunk"]
            calls.append(chunk)
            # Simulate OutputLimit whenever a chunk has all 4 drinks at once!
            if "Red Bull" in chunk and "Bang" in chunk:
                raise OutputLimit("max_tokens reached")
            rows = []
            for name, oz, mg in [("Red Bull", 248.4, 80), ("Monster", 473.2, 160), ("Celsius", 354.9, 200), ("Bang", 473.2, 300)]:
                if name in chunk:
                    rows.append({
                        "key": name,
                        "quote": f"| {name} |",
                        "fields": [
                            {"name": "drink_name", "value": name},
                            {"name": "serving_ml", "value": oz},
                            {"name": "caffeine_mg", "value": mg},
                        ],
                    })
            return {"rows": rows}

        turns = iter([
            {
                "content": [{
                    "type": "tool_use",
                    "id": "e1",
                    "name": "extract_bulk_from_url",
                    "input": {
                        "url": "https://drinks.example/chart",
                        "table_name": "drinks",
                        "key_field": "drink_name",
                        "columns": [
                            {"name": "drink_name", "kind": "text", "description": "Drink name"},
                            {"name": "serving_ml", "kind": "number", "description": "Serving ml"},
                            {"name": "caffeine_mg", "kind": "number", "description": "Caffeine mg"},
                        ],
                    },
                }]
            },
            {
                "content": [
                    {"type": "tool_use", "id": "e2", "name": "commit_table", "input": {"table_id": "T1"}},
                    {"type": "tool_use", "id": "e3", "name": "finish_dataset", "input": {"summary": "ok"}},
                ]
            },
        ])

        committed = []
        orchestrator.run_orchestrator(
            brief="Energy drinks caffeine table",
            target_rows=10,
            call_claude_tools=lambda sys, msgs, tools: next(turns),
            keenable_search_fn=lambda *a, **k: [],
            keenable_fetch_fn=lambda urls, **k: [{"url": urls[0], "title": "Drinks Chart", "content": page_text}],
            read_image_api=lambda u: None,
            read_image_bytes=lambda u: b"",
            ask_vision=lambda *a, **k: {"best_index": None, "reason": "unused"},
            create_monitor_fn=lambda **k: {},
            emit=lambda *a, **k: None,
            save_photo_fn=lambda rid, data, ext: f"images/{rid}.{ext}",
            on_row_committed=committed.append,
            extract_chunk_fn=fake_chunk_extract,
        )
        self.assertGreaterEqual(len(calls), 3)  # 1 failed full chunk + 2 halved retries
        self.assertEqual(len(committed), 4)
        # Also verify fl oz -> ml unit conversion grounded serving_ml cleanly!
        by_name = {r["data"]["drink_name"]: r["data"] for r in committed}
        self.assertAlmostEqual(by_name["Red Bull"]["serving_ml"], 248.4, places=1)
        self.assertEqual(by_name["Bang"]["caffeine_mg"], 300)

    def test_add_table_rows_and_nearest_number_round_robin_join(self):
        """add_table_rows builds T2 from fetched PMC passages and nearest_number joins round-robin with dual citations."""
        pmc_text = (
            "In Study A (60 min post-dose), 160 mg caffeine increased heart rate by 4.2 bpm from baseline 64 bpm.\n\n"
            "In Study B (120 min post-dose), 160 mg energy drink changed heart rate by 6.1 bpm from baseline 66 bpm.\n\n"
            "In Study C (60 min post-dose), 80 mg Red Bull changed heart rate by 2.5 bpm from baseline 62 bpm."
        )
        drinks_text = (
            "| Drink | Caffeine |\n|---|---|\n"
            "| [Red Bull](https://drinks.example/red-bull) | 80 mg |\n"
            "| [Monster](https://drinks.example/monster) | 160 mg |\n"
            "| [Rockstar](https://drinks.example/rockstar) | 160 mg |\n"
            "Comprehensive caffeine chart for energy drinks."
        )
        turns = iter([
            {
                "content": [
                    {
                        "type": "tool_use",
                        "id": "t1",
                        "name": "extract_bulk_from_url",
                        "input": {
                            "url": "https://drinks.example/list",
                            "table_name": "drinks",
                            "key_field": "drink_name",
                            "append_to_table": "T1",
                            "columns": [
                                {"name": "drink_name", "kind": "text", "description": "Drink"},
                                {"name": "caffeine_mg", "kind": "number", "description": "Caffeine mg"},
                            ],
                        },
                    },
                    {
                        "type": "tool_use",
                        "id": "t2",
                        "name": "keenable_fetch",
                        "input": {"urls": ["https://pmc.example/trials"], "focus_terms": ["bpm", "mg"]},
                    },
                ]
            },
            {
                "content": [{
                    "type": "tool_use",
                    "id": "t3",
                    "name": "add_table_rows",
                    "input": {
                        "table_id": "T2",
                        "table_name": "clinical_hr",
                        "key_field": "caffeine_mg",
                        "allow_duplicate_keys": True,
                        "rows": [
                            {
                                "label": "Study A 160mg",
                                "data": {"caffeine_mg": 160, "hr_change_bpm": 4.2, "baseline_hr_bpm": 64, "time_min": 60},
                                "citations": [{"evidence_id": "E1", "quote": "160 mg caffeine increased heart rate by 4.2 bpm from baseline 64 bpm", "fields": ["caffeine_mg", "hr_change_bpm", "baseline_hr_bpm", "time_min"]}],
                            },
                            {
                                "label": "Study B 160mg",
                                "data": {"caffeine_mg": 160, "hr_change_bpm": 6.1, "baseline_hr_bpm": 66, "time_min": 120},
                                "citations": [{"evidence_id": "E1", "quote": "160 mg energy drink changed heart rate by 6.1 bpm from baseline 66 bpm", "fields": ["caffeine_mg", "hr_change_bpm", "baseline_hr_bpm", "time_min"]}],
                            },
                            {
                                "label": "Study C 80mg",
                                "data": {"caffeine_mg": 80, "hr_change_bpm": 2.5, "baseline_hr_bpm": 62, "time_min": 60},
                                "citations": [{"evidence_id": "E1", "quote": "80 mg Red Bull changed heart rate by 2.5 bpm from baseline 62 bpm", "fields": ["caffeine_mg", "hr_change_bpm", "baseline_hr_bpm", "time_min"]}],
                            },
                        ],
                    },
                }]
            },
            {
                "content": [
                    {
                        "type": "tool_use",
                        "id": "t4",
                        "name": "join_and_commit_tables",
                        "input": {
                            "left_table": "T1",
                            "right_table": "T2",
                            "left_key": "caffeine_mg",
                            "right_key": "caffeine_mg",
                            "join_mode": "nearest_number",
                            "max_rel_diff": 0.25,
                            "max_matches_per_left": 2,
                            "join_basis": "Matched drink caffeine dose to clinical trial dose arms",
                        },
                    },
                    {"type": "tool_use", "id": "t5", "name": "finish_dataset", "input": {"summary": "done"}},
                ]
            },
        ])

        def fake_fetch(urls, **k):
            u = urls[0]
            if "pmc" in u:
                return [{"url": u, "title": "PMC Clinical Trials", "content": pmc_text}]
            return [{"url": u, "title": "Drinks List", "content": drinks_text}]

        def fake_chunk_extract(sys_p, payload, schema, max_tok):
            return {"rows": [
                {"key": "Red Bull", "quote": "Red Bull | 80 mg", "fields": [{"name": "drink_name", "value": "Red Bull"}, {"name": "caffeine_mg", "value": 80}]},
                {"key": "Monster", "quote": "Monster | 160 mg", "fields": [{"name": "drink_name", "value": "Monster"}, {"name": "caffeine_mg", "value": 160}]},
                {"key": "Rockstar", "quote": "Rockstar | 160 mg", "fields": [{"name": "drink_name", "value": "Rockstar"}, {"name": "caffeine_mg", "value": 160}]},
            ]}

        committed = []
        orchestrator.run_orchestrator(
            brief="Predict energy drink from heart rate",
            target_rows=5,
            call_claude_tools=lambda sys, msgs, tools: next(turns),
            keenable_search_fn=lambda *a, **k: [],
            keenable_fetch_fn=fake_fetch,
            read_image_api=lambda u: None,
            read_image_bytes=lambda u: b"",
            ask_vision=lambda *a, **k: {"best_index": None, "reason": "unused"},
            create_monitor_fn=lambda **k: {},
            emit=lambda *a, **k: None,
            save_photo_fn=lambda rid, data, ext: f"images/{rid}.{ext}",
            on_row_committed=committed.append,
            extract_chunk_fn=fake_chunk_extract,
        )
        # 3 drinks: Red Bull matches 1 arm (80 mg), Monster & Rockstar each match 2 distinct 160 mg arms => 5 rows total!
        self.assertEqual(len(committed), 5)
        # First 3 rows must be round-robin rank-0 covering all 3 distinct drinks!
        self.assertEqual([r["data"]["drink_name"] for r in committed[:3]], ["Red Bull", "Monster", "Rockstar"])
        # All 5 rows have dual references (drinks.example + pmc.example) and non-null HR change!
        for r in committed:
            self.assertEqual(len(r["references"]), 2)
            self.assertIsNotNone(r["data"]["hr_change_bpm"])


if __name__ == "__main__":
    unittest.main()
