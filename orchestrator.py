"""General Claude-orchestrated dataset builder using Anthropic tool use + Keenable + vision verification."""

from __future__ import annotations

import hashlib
import json
import math
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from threading import Lock
from urllib.parse import urlsplit

import model_compiler

TOOLS = [
    {
        "name": "set_plan",
        "description": (
            "Declare your research and schema plan for the user's dataset request before searching. "
            "Explain what columns you will compile, whether multiple source types need to be combined per row "
            "(e.g., product specs + clinical measurements, or species toxicity + native geographic range), "
            "and whether photos or time-machine dates are needed."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "task_type": {
                    "type": "string",
                    "description": "Short label, e.g. classification, regression, multimodal_structured, time_comparison, tabular",
                },
                "goal": {"type": "string", "description": "One-sentence description of what this dataset enables"},
                "reasoning": {
                    "type": "string",
                    "description": "One short sentence describing the source strategy and how it supports the requested fields",
                },
                "columns": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "name": {"type": "string"},
                            "kind": {"type": "string", "enum": ["text", "category", "list", "number", "boolean"]},
                            "unit": {"type": "string"},
                            "allowed_values": {
                                "type": "array",
                                "items": {"type": "string"},
                                "description": "For category columns, the exact canonical enum labels to use across all rows (e.g. ['toxic', 'non_toxic'])",
                            },
                            "description": {"type": "string"},
                        },
                        "required": ["name", "kind", "description"],
                    },
                },
                "required_fields": {
                    "type": "array", "items": {"type": "string"},
                    "description": "Exact planned columns central to the request. Every exported row needs a verified value for each.",
                },
                "row_grain": {
                    "type": "string",
                    "description": "Describe the unit of one record, including its entity, geographic level, and time or other dimensions.",
                },
                "include_images": {"type": "boolean"},
                "needs_bridge_join": {"type": "boolean"},
                "bridge_field": {"type": "string"},
            },
            "required": ["task_type", "goal", "reasoning", "columns", "required_fields", "row_grain", "include_images"],
        },
    },
    {
        "name": "keenable_search",
        "description": (
            "Search the web via Keenable. Craft focused domain search queries (never copy conversational phrasing). "
            "Use `objective` to guide Keenable's ranker toward open-access tables, full-text PMC/NIH studies, specs, "
            "or reference pages. Supports optional `query_time` (ISO date) for Keenable Time Machine point-in-time search "
            "and `acquired_after` for recent/fresh pages."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "query": {"type": "string"},
                "objective": {"type": "string", "description": "1-2 sentences describing the exact data/tables you want ranked highest"},
                "max_results": {"type": "integer", "minimum": 1, "maximum": 15},
                "site": {"type": "string", "description": "Optional domain filter, e.g. pmc.ncbi.nlm.nih.gov"},
                "query_time": {"type": "string", "description": "Optional ISO date (YYYY-MM-DD) for Time Machine historical search"},
                "acquired_after": {"type": "string", "description": "Optional ISO date or relative delta like 30d for fresh pages"},
            },
            "required": ["query", "objective"],
        },
    },
    {
        "name": "keenable_fetch",
        "description": (
            "Fetch up to 8 URLs via Keenable and receive their highest-signal quantitative/relevant passages "
            "with persistent `evidence_id` tags (E1, E2, ...) that you can cite in `commit_rows`."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "urls": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 8},
                "focus_terms": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Keywords/units (e.g. bpm, mg, native, region, toxic) used to select the richest passages",
                },
            },
            "required": ["urls"],
        },
    },
    {
        "name": "find_verified_photo",
        "description": (
            "Search Wikimedia Commons and Openverse for a real, openly licensed photograph of a specific entity/subject, "
            "verify it with vision so microscope scans/diagrams/maps are rejected, and return a `photo_id` (P1, P2, ...) "
            "to attach when calling `commit_rows`."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "entity_name": {"type": "string", "description": "Specific species, product, or object name (e.g. Nerium oleander, Golden Retriever)"},
                "visual_subject": {"type": "string", "description": "Optional visual qualifier or search modifier (e.g. leaf, mushroom, flower, can)"},
            },
            "required": ["entity_name"],
        },
    },
    {
        "name": "create_keenable_monitor",
        "description": (
            "Create a live Keenable standing monitor ONLY when the user explicitly asks for a self-updating, live, "
            "continuously refreshed, or monitored dataset."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "name": {"type": "string"},
                "query": {"type": "string"},
                "every": {"type": "string", "description": "Interval like 1d or 7d"},
            },
            "required": ["name", "query"],
        },
    },
    {
        "name": "commit_rows",
        "description": (
            "Validate and append one or more dataset rows to the export. For structured/tabular rows, each row's `data` "
            "fields MUST be backed by one or more `citations` referencing fetched `evidence_id`s with verbatim 4-25 word "
            "quotes from those passages. A single row CAN combine multiple citations from DIFFERENT sources (for example: "
            "source E2 for toxicity + source E9 for native region, or source E1 for drink caffeine + source E8 for "
            "clinical heart rate response). For pure labeled-photo datasets with no extra researched attributes, pass "
            "`photo_id` with `data: {}` and `citations: []`. Leave any genuinely unverified field as null rather than guessing."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "rows": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "label": {"type": "string", "description": "Concise human-readable title/entity for this row"},
                            "data": {"type": "object", "description": "Flat key-value record matching the planned columns"},
                            "citations": {
                                "type": "array",
                                "items": {
                                    "type": "object",
                                    "properties": {
                                        "evidence_id": {"type": "string"},
                                        "quote": {"type": "string"},
                                        "fields": {"type": "array", "items": {"type": "string"}},
                                    },
                                    "required": ["evidence_id", "quote", "fields"],
                                },
                            },
                            "photo_id": {"type": ["string", "null"], "description": "Optional photo_id from find_verified_photo"},
                        },
                        "required": ["label", "data", "citations"],
                    },
                }
            },
            "required": ["rows"],
        },
    },
    {
        "name": "extract_bulk_from_url",
        "description": (
            "Fetch the FULL document (up to 120,000 chars: web page, Wikipedia table, database chart, government/CDC/WHO PDF, or CSV) "
            "and extract ALL structured rows across the entire document in parallel into a working table (`T1`, `T2`, ...). "
            "Use this whenever a page contains a multi-row table or list (e.g., 50 US states, 250 energy drinks, 190 countries, 40 species) "
            "or whenever target_rows >= 10! Pass `append_to_table` (e.g. 'T1') to stack rows from multiple URLs into one big table. "
            "Pass `allow_duplicate_keys=true` for empirical/study tables where multiple distinct rows share the same numeric key."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "url": {"type": "string"},
                "table_name": {"type": "string"},
                "key_field": {"type": "string", "description": "Primary entity or join key column (e.g. state, drink_name, country, study_arm)"},
                "columns": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "name": {"type": "string"},
                            "kind": {"type": "string", "enum": ["text", "category", "list", "number", "boolean"]},
                            "description": {"type": "string"},
                        },
                        "required": ["name", "kind", "description"],
                    },
                },
                "append_to_table": {"type": ["string", "null"], "description": "Optional existing or target table_id (e.g. T1) to append rows into"},
                "allow_duplicate_keys": {"type": "boolean", "description": "Set true for observation/study tables where multiple distinct rows may share the same key"},
                "max_rows": {"type": "integer", "minimum": 1, "maximum": 5000},
            },
            "required": ["url", "table_name", "key_field", "columns"],
        },
    },
    {
        "name": "add_table_rows",
        "description": (
            "Add citation-verified rows (from `keenable_fetch` `evidence_id`s E1, E2, ...) directly into a working table (`T1`, `T2`, ...) "
            "for later joining via `join_and_commit_tables`. Ideal for building empirical/clinical signal tables (`T2`) across 5-15 individual "
            "research papers fetched with `keenable_fetch` (e.g., clinical dose-response arms across multiple timepoints and studies)!"
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "table_id": {"type": ["string", "null"], "description": "Target table_id (e.g. 'T2') to create or append to"},
                "table_name": {"type": "string"},
                "key_field": {"type": "string", "description": "Primary entity or bridge key column name"},
                "allow_duplicate_keys": {"type": "boolean", "description": "Default true; keeps distinct observations/studies that share the same numeric key"},
                "rows": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "label": {"type": "string"},
                            "data": {"type": "object"},
                            "citations": {
                                "type": "array",
                                "items": {
                                    "type": "object",
                                    "properties": {
                                        "evidence_id": {"type": "string"},
                                        "quote": {"type": "string"},
                                        "fields": {"type": "array", "items": {"type": "string"}},
                                    },
                                    "required": ["evidence_id", "quote", "fields"],
                                },
                            },
                        },
                        "required": ["label", "data", "citations"],
                    },
                },
            },
            "required": ["table_name", "key_field", "rows"],
        },
    },
    {
        "name": "join_and_commit_tables",
        "description": (
            "Inner-join two extracted working tables (`left_table` and `right_table`, e.g. T1 and T2) on a shared normalized key "
            "(such as US state, country, species, or nearest numeric bridge) and commit ALL matched rows with dual-source citations "
            "and near-0% nulls on the joined variables. For `join_mode='nearest_number'`, supports `max_rel_diff` (default 0.40) and "
            "`max_matches_per_left` (1-10; auto-scales round-robin when target_rows > len(left_table) and T2 has multiple distinct study cohorts/timepoints). "
            "Use store_only=true to save an intermediate table for chaining joins. "
            "Set attach_photos=true at final commit to attach vision-verified photos."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "left_table": {"type": "string"},
                "right_table": {"type": "string"},
                "left_key": {"type": "string"},
                "right_key": {"type": "string"},
                "join_mode": {"type": "string", "enum": ["exact_normalized", "nearest_number"]},
                "join_basis": {"type": "string", "description": "Short explanation of how the two tables were joined"},
                "max_rel_diff": {"type": "number", "minimum": 0.05, "maximum": 1.0, "description": "Max relative difference for nearest_number matching (default 0.40)"},
                "max_matches_per_left": {"type": "integer", "minimum": 1, "maximum": 10, "description": "For nearest_number: max distinct right-table cohorts/timepoints matched per left entity (interleaved round-robin)"},
                "store_only": {"type": "boolean", "description": "Save the joined working table and return its ID without committing any rows."},
                "attach_photos": {"type": "boolean"},
                "photo_entity_field": {"type": "string"},
                "visual_subject": {"type": "string"},
                "max_rows": {"type": "integer", "minimum": 1, "maximum": 10000},
            },
            "required": ["left_table", "right_table", "left_key", "right_key"],
        },
    },
    {
        "name": "commit_table",
        "description": (
            "Commit verified rows directly from a single extracted working table (`T1`, etc.) to the final dataset export. "
            "Set `attach_photos=true` to automatically find and vision-verify open photos for every row in parallel!"
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "table_id": {"type": "string"},
                "attach_photos": {"type": "boolean"},
                "photo_entity_field": {"type": "string", "description": "Column containing the species/object name to photograph"},
                "visual_subject": {"type": "string", "description": "Optional visual qualifier (e.g. leaf, mushroom, flower)"},
                "max_rows": {"type": "integer", "minimum": 1, "maximum": 10000},
            },
            "required": ["table_id"],
        },
    },
    {
        "name": "finish_dataset",
        "description": "Finish the dataset build once you have committed the target number of verified rows (or exhausted good evidence).",
        "input_schema": {
            "type": "object",
            "properties": {
                "summary": {"type": "string"},
            },
            "required": ["summary"],
        },
    },
]

BULK_CHUNK_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "rows": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "key": {"type": "string"},
                    "quote": {"type": "string"},
                    "fields": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "additionalProperties": False,
                            "properties": {
                                "name": {"type": "string"},
                                "value": {
                                    "anyOf": [
                                        {"type": "string"},
                                        {"type": "number"},
                                        {"type": "boolean"},
                                        {"type": "null"},
                                        {"type": "array", "items": {"type": "string"}},
                                    ]
                                },
                            },
                            "required": ["name", "value"],
                        },
                    },
                },
                "required": ["key", "quote", "fields"],
            },
        }
    },
    "required": ["rows"],
}

SYSTEM_PROMPT = """You are an autonomous Dataset Orchestrator powered by extended thinking. Your job is to turn ANY user request—whether a predictive model ("predict/correlate Y from X"), a multimodal photo+attributes dataset, a time-aware comparison, or a large-scale niche compilation—into a clean, verified, low-null, immediately workable ML dataset.

CORE OPERATING PRINCIPLES:
1. CHOOSE THE RIGHT SCALE STRATEGY:
   - First call `set_plan` with a LEAN schema: include ONLY the columns the user asked for (plus join key if joining). NEVER add redundant `*_source` columns—per-cell provenance is stored automatically in `field_sources`!
   - **FOR BULK / MULTI-ROW TABLES OR `target_rows >= 10`:** DO NOT hand-type rows one-by-one in `commit_rows`! Instead:
     1) Use `keenable_search` in parallel to locate full multi-row tables, PDFs, Wikipedia lists, or government/research tables (e.g., all 50 US states, all 190 countries, 50+ plant species).
     2) Call `extract_bulk_from_url` on each rich URL to pull ALL rows from the entire 120k-char document into working tables (`T1`, `T2`, ...)—and use `append_to_table="T1"` to stack multiple lists into one big table!
     3) For 2-variable correlations/models (`X vs Y`), call `join_and_commit_tables(T1, T2, ...)` to inner-join on normalized keys so EVERY row has BOTH X and Y grounded (near-0% nulls!).
     4) For single-table or multimodal photo datasets (`photos + attributes`), call `commit_table("T1", attach_photos=true, photo_entity_field=..., visual_subject=...)` to verify photos in parallel and stream dozens of rows fast!
   - **FOR SMALL/BESPOKE DATASETS (`target_rows <= 8`)** where facts live in prose across several pages, `keenable_fetch` + `find_verified_photo` + `commit_rows` works great too.

2. ALIGN RECORDS AND COVER THE REQUEST:
   - When pairing two domains (`X vs Y`, e.g. concerts in an area vs. hearing loss, or regional game sales vs. traffic incidents), BOTH tables MUST share the EXACT SAME geographic or entity granularity (e.g. both US states, OR both countries, OR both major cities).
   - If your first table gives **US states** (e.g. CDC hearing loss by state), search specifically for **US state-level** data for the other side—do NOT fetch a city-level page and give up!
   - Do not replace a region with one country or substitute a different metric unless the user explicitly asks for a proxy.
   - If there are too few geographical entities, use a genuinely published extra dimension when the brief permits it, such as platform within each region. Define the row grain and keep the shared regional metrics identified as regional.
   - Name all essential fields in `required_fields`. Commit a row only when every required field has evidence and the measures share the stated scope. Use staged joins when more than two tables are needed.
   - Use add_table_rows to preserve distinct observed source records. Use nearest_number only for a meaningful numeric bridge, and disclose that the pairing is derived.

3. PARALLEL DISCOVERY & SOURCE QUALITY:
   - Prefer open-access full-text tables and registries (`cdc.gov`, `who.int`, `bls.gov`, `census.gov`, `pmc.ncbi.nlm.nih.gov`, `en.wikipedia.org`, university/government tables, raw data pages) over JS-only dashboards or paywalled abstracts.
   - Fire 2–4 `keenable_search` calls IN PARALLEL on Turn 1 covering EACH distinct domain facet immediately.
   - If the user asks for a time comparison or point-in-time historical data, pass `query_time` to `keenable_search`.
   - If the user asks for a self-updating / continuously refreshed dataset, also call `create_keenable_monitor`.

4. ML-READY STRUCTURED VALUES & ZERO HALLUCINATION CONTRACT:
   - Keep `data` values concise and ML-ready: canonical category enums (`"toxic"` / `"non_toxic"`), clean string lists (`["Europe", "East Asia"]`), pure numbers (`80`, `1300000`, `86.96`). Full prose quotes belong ONLY in `citations[].quote`.
   - Scale conversions (`1.3 million` -> `1300000`, `$1.7 billion` -> `1700000000`), unit conversions (`miles` -> `km`, `g/cm³` -> `kg/m³`, `°F` -> `°C`, `ft` -> `m`), ambient `0`, year spans (`2014-2016` -> `2015`), and exact percentages from cited counts (`40 of 46` -> `86.96`) are verified automatically.
   - Do NOT call `finish_dataset` early after only a tiny handful of rows when `target_rows` is much larger and good tables/sources remain to be extracted!
"""


def _truncate_for_model(obj, limit: int = 26000) -> str:
    text = json.dumps(obj, ensure_ascii=False)
    if len(text) <= limit:
        return text
    return text[:limit] + "... [truncated]"


def _quote_context(quote, passage):
    return next((line for line in passage.splitlines() if len(line) <= 600
                 and quote in model_compiler.normalize_text(line)), quote)


def _chunk_document(text: str, *, chunk_chars: int = 5500, max_chunks: int = 14) -> list[str]:
    """Split a long fetched page/PDF/table into line-safe chunks preserving markdown table headers."""
    lines = text.splitlines()
    chunks: list[str] = []
    buf: list[str] = []
    buf_len = 0
    active_header: list[str] = []

    for line in lines:
        stripped = line.strip()
        # Track markdown table header + separator so every table chunk remains self-describing.
        if stripped.startswith("|") and stripped.endswith("|"):
            if re.fullmatch(r"[\|\s:\-]+", stripped) and buf:
                active_header = [buf[-1], line]
        elif not stripped:
            active_header = []

        if buf_len + len(line) + 1 > chunk_chars and buf:
            chunk_text = "\n".join(buf).strip()
            if len(chunk_text) >= 120:
                chunks.append(chunk_text)
                if len(chunks) >= max_chunks:
                    return chunks
            buf = list(active_header) if active_header else []
            buf_len = sum(len(x) + 1 for x in buf)

        buf.append(line)
        buf_len += len(line) + 1

    if buf and len(chunks) < max_chunks:
        chunk_text = "\n".join(buf).strip()
        if len(chunk_text) >= 120:
            chunks.append(chunk_text)
    return chunks


def _split_chunk_in_half(chunk: str) -> list[str]:
    """Split an oversized chunk into two line-safe halves while preserving any leading Markdown table header."""
    lines = chunk.splitlines()
    if len(lines) < 4:
        return []
    header: list[str] = []
    body_start = 0
    if (
        len(lines) >= 2
        and lines[0].strip().startswith("|")
        and re.fullmatch(r"[\|\s:\-]+", lines[1].strip())
    ):
        header = lines[:2]
        body_start = 2
    body = lines[body_start:]
    if len(body) < 2:
        return []
    mid = len(body) // 2
    first = "\n".join(header + body[:mid]).strip()
    second = "\n".join(header + body[mid:]).strip()
    return [part for part in (first, second) if len(part) >= 40]


def run_orchestrator(
    *,
    brief: str,
    target_rows: int,
    call_claude_tools,
    keenable_search_fn,
    keenable_fetch_fn,
    read_image_api,
    read_image_bytes,
    ask_vision,
    create_monitor_fn,
    emit,
    save_photo_fn,
    on_row_committed,
    extract_chunk_fn=None,
    max_turns: int | None = None,
    row_id_offset: int = 0,
    existing_labels: list[str] | None = None,
    observe_sources=lambda *urls: None,
) -> dict:
    """Run Claude as the autonomous dataset orchestrator with deterministic quote/number verification."""
    if max_turns is None:
        max_turns = max(12, min(20, 10 + (target_rows // 10)))
    store_lock = Lock()
    evidence_store: dict[str, tuple[dict, str]] = {}
    fetched_url_eids: dict[str, list[dict]] = {}
    table_store: dict[str, dict] = {}
    photo_store: dict[str, tuple[dict, bytes, str]] = {}
    used_photo_hashes: set[str] = set()
    saved_sources: list[dict] = []
    seen_source_hashes: set[str] = set()
    seen_row_sigs: set[str] = set()
    monitors: list[dict] = []

    state = {
        "plan": None,
        "rows": [],
        "rejected": 0,
        "summary": "",
        "has_images": False,
        "monitors": monitors,
        "sources": saved_sources,
        "turns": 0,
        "search_count": 0,
        "finish_rejects": 0,
        "missing_required_fields": {},
    }

    user_payload = {
        "user_request": brief,
        "target_rows": target_rows,
        "current_utc_date": datetime.now(timezone.utc).date().isoformat(),
        "note": (
            "Plan the dataset with set_plan, gather grounded evidence via Keenable tools "
            "(and verified photos via find_verified_photo if photos/images are requested), "
            "commit verified rows via commit_rows up to target_rows, then call finish_dataset."
        ),
    }
    if existing_labels:
        user_payload["already_collected_entities"] = existing_labels[:40]
        user_payload["note"] += " Do NOT duplicate entities listed in already_collected_entities; find NEW distinct rows."

    messages = [
        {
            "role": "user",
            "content": json.dumps(user_payload, ensure_ascii=False),
        }
    ]

    def handle_set_plan(inp: dict) -> dict:
        raw_columns = inp.get("columns") or []
        if isinstance(raw_columns, str):
            try:
                raw_columns = json.loads(raw_columns)
            except ValueError:
                raw_columns = [s.strip() for s in raw_columns.split(",") if s.strip()]
        if not isinstance(raw_columns, list):
            raw_columns = []
        norm_columns = []
        for c in raw_columns[:16]:
            if isinstance(c, dict):
                name = model_compiler.slugify(str(c.get("name") or "")) or str(c.get("name") or "field")
                norm_columns.append({
                    "name": name,
                    "kind": str(c.get("kind") or "text"),
                    "unit": str(c.get("unit") or ""),
                    "description": str(c.get("description") or ""),
                })
            elif isinstance(c, str) and c.strip():
                name = model_compiler.slugify(c) or c.strip()
                norm_columns.append({"name": name, "kind": "text", "unit": "", "description": ""})
        names = {column["name"] for column in norm_columns}
        required = inp.get("required_fields") or []
        if not isinstance(required, list) or any(not isinstance(name, str) for name in required):
            return {"error": "required_fields must be an array of planned column names."}
        required = list(dict.fromkeys(model_compiler.slugify(name) for name in required))
        if set(required) - names:
            return {"error": "Every required field must appear in columns."}
        if state["rows"] and required != (state.get("plan") or {}).get("required_fields", []):
            return {"error": "Required fields cannot change after rows have been committed."}
        plan_obj = {
            "task_type": str(inp.get("task_type") or "structured"),
            "target_variable": str(inp.get("goal") or brief[:120]),
            "input_signal": "",
            "include_images": bool(inp.get("include_images")),
            "needs_bridge_join": bool(inp.get("needs_bridge_join")),
            "reasoning": str(inp.get("reasoning") or ""),
            "row_grain": str(inp.get("row_grain") or "")[:180],
            "required_fields": required,
            "join_strategy": {
                "bridge_field": str(inp.get("bridge_field") or ""),
                "match_mode": "orchestrated" if inp.get("needs_bridge_join") else "none",
            },
            "tables": [
                {
                    "id": "primary",
                    "name": str(inp.get("goal") or "Compiled dataset schema"),
                    "role": "direct_records",
                    "entity_field": norm_columns[0]["name"] if norm_columns else "entity",
                    "fields": norm_columns,
                }
            ],
        }
        state["plan"] = plan_obj
        emit("model_plan", plan=plan_obj)
        emit("requirements", status="planned", fields=[f["name"] for f in plan_obj["tables"][0]["fields"]])
        return {"ok": True, "columns": [f["name"] for f in plan_obj["tables"][0]["fields"]],
                "required_fields": required}

    def check_required_fields(data, field_sources):
        missing = [
            field for field in (state["plan"] or {}).get("required_fields", [])
            if data.get(field) is None or field not in field_sources
        ]
        if missing:
            state["rejected"] += 1
            for field in missing:
                gaps = state["missing_required_fields"]
                gaps[field] = gaps.get(field, 0) + 1
            emit("row_rejected", reason="Required fields lack evidence.", fields=missing)
        return missing

    def handle_keenable_search(inp: dict) -> dict:
        query = (inp.get("query") or "").strip()[:240]
        if not query:
            return {"error": "query is required"}
        with store_lock:
            state["search_count"] += 1
        hits = keenable_search_fn(
            query,
            objective=(inp.get("objective") or "")[:400],
            cap=max(1, min(int(inp.get("max_results") or 8), 15)),
            site=(inp.get("site") or "").strip() or None,
            query_time=(inp.get("query_time") or "").strip() or None,
            acquired_after=(inp.get("acquired_after") or "").strip() or None,
        )
        filtered = []
        for h in hits:
            host = (urlsplit(h.get("url", "")).hostname or "").removeprefix("www.").lower()
            if host in model_compiler.PAYWALL_DOMAINS:
                continue
            filtered.append({
                "url": h["url"],
                "title": h.get("title", "")[:140],
                "snippet": (h.get("snippet") or "")[:280],
                **({"published_at": h["published_at"]} if h.get("published_at") else {}),
            })
        return {"count": len(filtered), "results": filtered[:10]}

    def handle_keenable_fetch(inp: dict) -> dict:
        urls = [u for u in (inp.get("urls") or []) if isinstance(u, str) and u.startswith("https://")][:8]
        if not urls:
            return {"error": "Provide at least one https URL."}
        generic = {"the", "and", "for", "with", "from", "that", "this", "name", "type", "value", "data", "year", "text", "list", "number"}
        focus = set()
        column_facets: list[set[str]] = []
        for t in inp.get("focus_terms") or []:
            toks = {w for w in model_compiler.WORD_RE.findall(str(t).casefold()) if len(w) >= 2 and w not in generic}
            focus.update(toks)
            if toks:
                column_facets.append(toks)
        if state["plan"]:
            for f in state["plan"]["tables"][0]["fields"]:
                f_toks = {
                    w for w in model_compiler.WORD_RE.findall(f"{f['name']} {f.get('description', '')} {f.get('unit', '')}".casefold())
                    if len(w) >= 3 and w not in generic
                }
                focus.update(f_toks)
                if f_toks:
                    column_facets.append(f_toks)
        returned_passages = []
        fresh_urls = []
        for u in urls:
            if u in fetched_url_eids:
                returned_passages.extend(fetched_url_eids[u])
            elif u not in fresh_urls:
                fresh_urls.append(u)
        pages = keenable_fetch_fn(fresh_urls, max_chars=45000) if fresh_urls else []
        for page in pages:
            url = page.get("url") or ""
            text = page.get("content") or ""
            if not url or len(text) < 150:
                continue
            digest = hashlib.sha256(text.encode("utf-8", errors="replace")).hexdigest()
            title = page.get("title") or url
            provider = (urlsplit(url).hostname or "").removeprefix("www.")
            blocks = model_compiler.select_quantitative_passages(
                text, focus, facets=column_facets, max_blocks=5, block_chars=1700
            )
            if not blocks:
                continue
            meta = {"url": url, "title": title, "provider": provider, "sha256": digest}
            page_entries = []
            with store_lock:
                if digest not in seen_source_hashes:
                    seen_source_hashes.add(digest)
                    saved_sources.append(meta)
                    emit("source", source={"url": url, "title": title}, evidence_blocks=len(blocks))
                for block in blocks:
                    eid = f"E{len(evidence_store) + 1}"
                    evidence_store[eid] = (meta, block)
                    entry = {
                        "evidence_id": eid,
                        "title": title[:120],
                        "provider": provider,
                        "passage": block,
                    }
                    page_entries.append(entry)
                    returned_passages.append(entry)
                fetched_url_eids[url] = page_entries
        return {"fetched_pages": len(pages), "cached_urls": len(urls) - len(fresh_urls), "passages": returned_passages[:20]}

    def handle_find_photo(inp: dict) -> dict:
        entity_name = (inp.get("entity_name") or "").strip()
        visual_subject = (inp.get("visual_subject") or "").strip()
        if not entity_name:
            return {"photo_id": None, "reason": "entity_name is required"}
        emit("image_search", labels=[entity_name], requested=target_rows)
        with store_lock:
            snapshot_hashes = set(used_photo_hashes)
        found = model_compiler.find_entity_photo(
            entity_name,
            visual_subject,
            brief,
            load_api=read_image_api,
            download_bytes=read_image_bytes,
            ask_vision=ask_vision,
            used_hashes=snapshot_hashes,
            observe_sources=observe_sources,
        )
        if not found:
            return {"photo_id": None, "reason": f"No verified real photo found for {entity_name}."}
        meta, payload, ext = found
        digest = meta.get("sha256")
        with store_lock:
            if digest and digest in used_photo_hashes:
                return {"photo_id": None, "reason": f"Duplicate photo already used for another row ({entity_name})."}
            if digest:
                used_photo_hashes.add(digest)
            pid = f"P{len(photo_store) + 1}"
            photo_store[pid] = (meta, payload, ext)
        ref = meta.get("image_reference") or {}
        return {
            "photo_id": pid,
            "title": ref.get("title"),
            "license": ref.get("license"),
            "width": meta["width"],
            "height": meta["height"],
            "url": ref.get("url"),
            "image_url": ref.get("image_url"),
        }

    def handle_create_monitor(inp: dict) -> dict:
        name = (inp.get("name") or brief[:80]).strip()
        query = (inp.get("query") or "").strip()
        every = (inp.get("every") or "1d").strip()
        if not query:
            return {"error": "query is required"}
        res = create_monitor_fn(name=name, query=query, every=every)
        if res.get("id"):
            monitors.append(res)
        return res

    def collect_citations(citations):
        # Verify every citation against real fetched passages!
        valid_citations = []
        field_evidence = {}
        for cit in citations:
            if not isinstance(cit, dict):
                continue
            eid = cit.get("evidence_id")
            quote = model_compiler.normalize_text(str(cit.get("quote") or ""))
            if eid not in evidence_store:
                continue
            meta, passage = evidence_store[eid]
            if not model_compiler.quote_in_passage(quote, passage):
                continue
            # A single source line can contain the row label and the value quoted separately.
            proof = _quote_context(quote, passage)
            src_entry = {
                "url": meta["url"],
                "title": meta["title"],
                "provider": meta["provider"],
                "quote": quote[:240],
            }
            valid_citations.append((src_entry, passage))
            cited_fields = cit.get("fields") or []
            if isinstance(cited_fields, list):
                numeric_evidence = (src_entry, model_compiler.passage_numbers(proof),
                                    model_compiler.raw_passage_numbers(proof))
                for field in cited_fields:
                    field_evidence.setdefault(model_compiler.slugify(str(field)), []).append(numeric_evidence)

        return valid_citations, field_evidence

    def verified_values(raw_data, field_evidence):
        # Normalize keys and verify numeric fields appear in cited passages.
        clean_data = {}
        field_sources = {}
        nulled_nums = []

        def numeric_source(field, value):
            return next((
                source for source, numbers, raw in field_evidence.get(field, [])
                if model_compiler.number_grounded(value, numbers, field_name=field, passage_groups=[raw])
            ), None)

        for k, v in raw_data.items():
            key = model_compiler.slugify(str(k)) or str(k)
            if v is None or v == "":
                clean_data[key] = None
                continue
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                if source := numeric_source(key, v):
                    clean_data[key] = int(v) if float(v).is_integer() else round(float(v), 3)
                    field_sources[key] = source
                else:
                    clean_data[key] = None
                    nulled_nums.append(key)
            elif isinstance(v, bool):
                clean_data[key] = v
            elif isinstance(v, list):
                cleaned_items = []
                for elem in v:
                    if elem is None:
                        continue
                    if isinstance(elem, (int, float)) and not isinstance(elem, bool):
                        if source := numeric_source(key, elem):
                            field_sources.setdefault(key, source)
                            cleaned_items.append(int(elem) if float(elem).is_integer() else round(float(elem), 3))
                    else:
                        item_txt = model_compiler.normalize_text(str(elem))[:120]
                        if item_txt and item_txt not in cleaned_items:
                            cleaned_items.append(item_txt)
                clean_data[key] = cleaned_items if cleaned_items else None
            else:
                clean_data[key] = model_compiler.normalize_text(str(v))[:360]

        # Map per-field source citations cleanly.
        for field, value in clean_data.items():
            if value is not None and field in field_evidence:
                field_sources.setdefault(field, field_evidence[field][0][0])
        return clean_data, field_sources, nulled_nums

    def handle_commit_rows(inp: dict) -> dict:
        batch = inp.get("rows") or []
        if isinstance(batch, str):
            try:
                batch = json.loads(batch)
            except ValueError:
                batch = []
        if not isinstance(batch, list):
            batch = []
        accepted_now = 0
        issues = []
        for idx, item in enumerate(batch):
            if len(state["rows"]) >= target_rows:
                break
            if not isinstance(item, dict):
                state["rejected"] += 1
                issues.append(f"Row {idx}: expected an object.")
                emit("row_rejected", reason="Malformed row object.")
                continue
            label = model_compiler.normalize_text(str(item.get("label") or ""))
            raw_data = item.get("data")
            if isinstance(raw_data, str):
                try:
                    raw_data = json.loads(raw_data)
                except ValueError:
                    raw_data = None
            citations = item.get("citations") or []
            if isinstance(citations, str):
                try:
                    citations = json.loads(citations)
                except ValueError:
                    citations = []
            if not isinstance(citations, list):
                citations = []
            citations = [c for c in citations if isinstance(c, dict)]
            photo_id = item.get("photo_id")
            has_valid_photo = bool(photo_id and photo_id in photo_store)

            # Pure labeled-photo row (e.g., "photos of dogs and Monster Energy cans") with no researched attributes.
            if (not isinstance(raw_data, dict) or not raw_data) and has_valid_photo and not citations:
                missing = check_required_fields({}, {})
                if missing:
                    issues.append(f"Row {idx}: photo has no evidence for {', '.join(missing)}.")
                    continue
                meta, payload, ext = photo_store[photo_id]
                sig = f"photo:{meta.get('sha256') or photo_id}"
                if sig in seen_row_sigs:
                    state["rejected"] += 1
                    issues.append(f"Row {idx} ({label}): duplicate photo row.")
                    emit("row_rejected", reason="Duplicate photo row.")
                    continue
                seen_row_sigs.add(sig)
                row_num = row_id_offset + len(state["rows"]) + 1
                row_id = f"row-{row_num:04d}"
                rel_path = save_photo_fn(row_id, payload, ext)
                img_ref = meta.get("image_reference") or {}
                row = {
                    "id": row_id,
                    "labels": [label or "photo"],
                    "image": rel_path,
                    "reference": img_ref,
                    "origin": "claude_orchestrated",
                    **meta,
                }
                state["has_images"] = True
                state["rows"].append(row)
                accepted_now += 1
                on_row_committed(row)
                continue

            if not isinstance(raw_data, dict) or not raw_data:
                state["rejected"] += 1
                issues.append(f"Row {idx}: empty data object (and no verified photo_id).")
                emit("row_rejected", reason="Empty data object.")
                continue

            valid_citations, field_evidence = collect_citations(citations)
            if not valid_citations:
                state["rejected"] += 1
                issues.append(f"Row {idx} ({label}): no citation quote matched the cited evidence_id passage.")
                emit("row_rejected", reason="Citation quote did not match fetched evidence.")
                continue

            # Guard against cross-entity citation reuse (e.g. citing an Oleander page for Rhododendron).
            is_bridge = bool(state["plan"] and state["plan"].get("needs_bridge_join"))
            if not is_bridge:
                entity_tokens = [
                    tok for tok in model_compiler.WORD_RE.findall(label.casefold())
                    if len(tok) >= 4 and tok not in {"plant", "leaf", "leaves", "species", "common", "energy", "drink"}
                ]
                if not entity_tokens:
                    first_str = next((str(v) for v in raw_data.values() if isinstance(v, str) and v.strip()), "")
                    entity_tokens = [tok for tok in model_compiler.WORD_RE.findall(first_str.casefold()) if len(tok) >= 4]
                if entity_tokens:
                    cited_haystack = " ".join(
                        f"{s_entry.get('title', '')} {s_entry.get('url', '')} {passage}".casefold()
                        for s_entry, passage in valid_citations
                    )
                    if not any(tok in cited_haystack for tok in entity_tokens):
                        state["rejected"] += 1
                        issues.append(
                            f"Row {idx} ({label}): cited source(s) do not mention {label}; fetch a page actually about this entity."
                        )
                        emit("row_rejected", reason="Cited source does not mention entity.")
                        continue

            clean_data, field_sources, nulled_nums = verified_values(raw_data, field_evidence)
            default_src = valid_citations[0][0]
            missing = check_required_fields(clean_data, field_sources)
            if missing:
                issues.append(f"Row {idx} ({label}): missing verified values for {', '.join(missing)}.")
                continue

            non_null = [k for k, v in clean_data.items() if v is not None and k != "join_basis"]
            if not non_null:
                state["rejected"] += 1
                issues.append(f"Row {idx} ({label}): all fields were null after verification.")
                emit("row_rejected", reason="All fields unverified.")
                continue

            # Require photo if plan explicitly marked include_images and photo_id was provided or missing
            if state["plan"] and state["plan"].get("include_images") and not has_valid_photo:
                state["rejected"] += 1
                issues.append(f"Row {idx} ({label}): missing verified photo_id (call find_verified_photo first).")
                emit("row_rejected", reason="Missing verified photo.")
                continue

            dedup_payload = {k: v for k, v in clean_data.items() if k != "join_basis"}
            sig = hashlib.sha256(json.dumps(dedup_payload, sort_keys=True).encode()).hexdigest()
            entity_key = None
            primary_col = (
                state["plan"]["tables"][0]["entity_field"]
                if state["plan"] and state["plan"].get("tables")
                else None
            )
            primary_val = dedup_payload.get(primary_col) if primary_col else None
            if isinstance(primary_val, str) and primary_val.strip():
                num_fp = tuple(
                    (k, v) for k, v in sorted(dedup_payload.items())
                    if isinstance(v, (int, float)) and not isinstance(v, bool)
                )
                entity_key = f"entity:{' '.join(model_compiler.WORD_RE.findall(primary_val.casefold()))}:{num_fp}"
            if sig in seen_row_sigs or (entity_key and entity_key in seen_row_sigs):
                state["rejected"] += 1
                issues.append(f"Row {idx} ({label}): duplicate row/entity.")
                emit("row_rejected", reason="Duplicate row.")
                continue
            seen_row_sigs.add(sig)
            if entity_key:
                seen_row_sigs.add(entity_key)

            row_num = row_id_offset + len(state["rows"]) + 1
            row_id = f"row-{row_num:04d}"
            row = {
                "id": row_id,
                "data": clean_data,
                "reference": {k: v for k, v in default_src.items() if k != "quote"},
                "field_sources": field_sources,
                "origin": "claude_orchestrated",
            }
            if len(valid_citations) > 1:
                unique_refs = []
                seen_u = set()
                for s_entry, _ in valid_citations:
                    if s_entry["url"] not in seen_u:
                        seen_u.add(s_entry["url"])
                        unique_refs.append({k: v for k, v in s_entry.items() if k != "quote"})
                if len(unique_refs) > 1:
                    row["references"] = unique_refs

            if photo_id and photo_id in photo_store:
                meta, payload, ext = photo_store[photo_id]
                rel_path = save_photo_fn(row_id, payload, ext)
                row.update(
                    image=rel_path,
                    labels=[label or str(next(iter(clean_data.values())))],
                    **meta,
                )
                state["has_images"] = True

            state["rows"].append(row)
            accepted_now += 1
            on_row_committed(row)
            if nulled_nums:
                issues.append(f"Row {row_id}: numeric fields {nulled_nums} not found verbatim in cited passage -> set to null.")

        remaining = max(0, target_rows - len(state["rows"]))
        return {
            "accepted_now": accepted_now,
            "total_saved": len(state["rows"]),
            "target_rows": target_rows,
            "remaining": remaining,
            "issues": issues[:8],
        }

    def _clean_extracted_value(val, fname: str, all_nums: list[float], raw_nums: list[float]):
        if val is None or val == "":
            return None
        if isinstance(val, (int, float)) and not isinstance(val, bool):
            if model_compiler.number_grounded(val, all_nums, field_name=fname, passage_groups=[raw_nums]):
                return int(val) if float(val).is_integer() else round(float(val), 3)
            return None
        if isinstance(val, bool):
            return val
        if isinstance(val, list):
            out = []
            for elem in val:
                if elem is None:
                    continue
                txt = model_compiler.normalize_text(str(elem))[:120]
                if txt and txt not in out:
                    out.append(txt)
            return out if out else None
        return model_compiler.normalize_text(str(val))[:360]

    def handle_extract_bulk_from_url(inp: dict) -> dict:
        if extract_chunk_fn is None:
            return {"error": "Bulk extractor is not configured on this server."}
        url = (inp.get("url") or "").strip()
        if not url.startswith("https://"):
            return {"error": "Provide a valid https URL."}
        table_name = str(inp.get("table_name") or "table").strip()[:80]
        key_field = model_compiler.slugify(str(inp.get("key_field") or "entity")) or "entity"
        allow_dup_keys = bool(inp.get("allow_duplicate_keys"))
        raw_cols = inp.get("columns") or []
        if isinstance(raw_cols, str):
            try:
                raw_cols = json.loads(raw_cols)
            except ValueError:
                raw_cols = []
        col_specs = []
        for c in (raw_cols if isinstance(raw_cols, list) else [])[:14]:
            if isinstance(c, dict):
                cname = model_compiler.slugify(str(c.get("name") or "")) or str(c.get("name") or "")
                if cname:
                    col_specs.append({
                        "name": cname,
                        "kind": str(c.get("kind") or "text"),
                        "description": str(c.get("description") or ""),
                    })
            elif isinstance(c, str) and c.strip():
                cname = model_compiler.slugify(c) or c.strip()
                col_specs.append({"name": cname, "kind": "text", "description": ""})
        if not col_specs:
            return {"error": "Provide at least one column in columns[]."}
        if not any(c["name"] == key_field for c in col_specs):
            col_specs.insert(0, {"name": key_field, "kind": "text", "description": "Primary entity or join key"})
        max_rows = max(1, min(int(inp.get("max_rows") or max(200, target_rows)), 5000))

        pages = keenable_fetch_fn([url], max_chars=120000)
        if not pages or len(pages[0].get("content") or "") < 150:
            return {"error": f"Could not retrieve full text from {url}."}
        page = pages[0]
        text = page.get("content") or ""
        actual_url = page.get("url") or url
        title = page.get("title") or actual_url
        provider = (urlsplit(actual_url).hostname or "").removeprefix("www.")
        digest = hashlib.sha256(text.encode("utf-8", errors="replace")).hexdigest()
        meta = {"url": actual_url, "title": title, "provider": provider, "sha256": digest}

        # Strip trailing bibliography ("## References") only when it starts past 65% of a long document.
        if len(text) > 25000:
            ref_match = re.search(r"\n#{1,3}\s+References\s*\n", text[int(len(text) * 0.65):], re.I)
            if ref_match:
                text = text[:int(len(text) * 0.65) + ref_match.start()]

        chunks = _chunk_document(text, chunk_chars=2400, max_chunks=55)
        with store_lock:
            if digest not in seen_source_hashes:
                seen_source_hashes.add(digest)
                saved_sources.append(meta)
                emit("source", source={"url": actual_url, "title": title}, evidence_blocks=len(chunks))

        emit("generate", model="bulk_extractor", passages=len(chunks), requested=max_rows)
        allowed_col_names = {c["name"] for c in col_specs}
        sys_prompt = (
            f"Extract ALL structured rows for table '{table_name}' from this document chunk.\n"
            "RULES:\n"
            "1. Extract EVERY distinct valid row present in the chunk (never stop at a few examples!).\n"
            "2. Use ONLY the EXACT column names in columns[]. Normalize categories cleanly, lists as short string arrays, "
            "and numeric values as pure numbers in the requested unit (e.g., convert fl oz -> ml or hours -> min when requested).\n"
            "3. Set key to the primary entity/join value (same as key_field).\n"
            "4. Include a verbatim 4-25 word quote copied from the chunk proving this row.\n"
            "5. Leave fields absent from the chunk as null. NEVER fabricate values."
        )

        chunk_errors = [0]

        def _extract_one(chunk: str, depth: int = 0) -> list[dict]:
            payload = {
                "brief": brief,
                "table_name": table_name,
                "key_field": key_field,
                "columns": col_specs,
                "source_title": title[:160],
                "chunk": chunk,
            }
            try:
                res = extract_chunk_fn(sys_prompt, payload, BULK_CHUNK_SCHEMA, 8192)
            except Exception as exc:
                if type(exc).__name__ == "BudgetLimit":
                    raise
                # Never silently drop dense table chunks on OutputLimit / truncation: split in half and retry!
                if depth < 3:
                    halves = _split_chunk_in_half(chunk)
                    if len(halves) == 2:
                        return _extract_one(halves[0], depth + 1) + _extract_one(halves[1], depth + 1)
                with store_lock:
                    chunk_errors[0] += 1
                return []
            verified = []
            for item in (res.get("rows") or []):
                quote = model_compiler.normalize_text(str(item.get("quote") or ""))
                if not model_compiler.quote_in_passage(quote, chunk):
                    continue
                proof = _quote_context(quote, chunk)
                all_nums = model_compiler.passage_numbers(proof)
                raw_nums = model_compiler.raw_passage_numbers(proof)
                data = {}
                for f in (item.get("fields") or []):
                    fname = model_compiler.slugify(str(f.get("name") or ""))
                    if fname not in allowed_col_names:
                        continue
                    data[fname] = _clean_extracted_value(f.get("value"), fname, all_nums, raw_nums)
                key_val = data.get(key_field)
                if key_val is None or key_val == "":
                    key_val = model_compiler.normalize_text(str(item.get("key") or ""))
                if key_val is None or key_val == "":
                    continue
                if key_field not in data or data[key_field] is None:
                    data[key_field] = key_val
                non_null_vals = [k for k, v in data.items() if v is not None and k != key_field]
                if not non_null_vals:
                    continue
                src_entry = {"url": actual_url, "title": title, "provider": provider, "quote": quote[:240]}
                f_sources = {k: src_entry for k, v in data.items() if v is not None}
                verified.append({
                    "key": str(key_val),
                    "norm_key": model_compiler.normalize_join_key(key_val),
                    "data": data,
                    "field_sources": f_sources,
                    "reference": {"url": actual_url, "title": title, "provider": provider},
                })
            return verified

        chunk_results: list[list[dict]] = []
        if len(chunks) > 1:
            with ThreadPoolExecutor(max_workers=min(8, len(chunks))) as pool:
                chunk_results = list(pool.map(_extract_one, chunks))
        elif chunks:
            chunk_results = [_extract_one(chunks[0])]

        append_id = str(inp.get("append_to_table") or "").strip() or None
        with store_lock:
            if append_id and append_id in table_store:
                tid = append_id
                tbl = table_store[tid]
                for c in col_specs:
                    if c["name"] not in tbl["columns"]:
                        tbl["columns"].append(c["name"])
            else:
                tid = append_id if (append_id and append_id not in table_store) else f"T{len(table_store) + 1}"
                while tid in table_store:
                    tid = f"T{len(table_store) + 1}"
                tbl = {"id": tid, "name": table_name, "key_field": key_field, "columns": [c["name"] for c in col_specs], "rows": {}, "order": []}
                table_store[tid] = tbl

            added = 0
            for group in chunk_results:
                for row in group:
                    nk = row["norm_key"]
                    if not nk:
                        continue
                    if nk in tbl["rows"] and not allow_dup_keys:
                        # Merge non-null fields from later chunks for the same entity.
                        existing = tbl["rows"][nk]
                        for k, v in row["data"].items():
                            if existing["data"].get(k) is None and v is not None:
                                existing["data"][k] = v
                                existing["field_sources"][k] = row["field_sources"][k]
                    else:
                        if len(tbl["order"]) >= max_rows:
                            continue
                        store_key = nk
                        if store_key in tbl["rows"]:
                            store_key = f"{nk}#{len(tbl['order']) + 1}"
                            row["norm_key"] = store_key
                        tbl["rows"][store_key] = row
                        tbl["order"].append(store_key)
                        added += 1

            all_ordered = [tbl["rows"][k] for k in tbl["order"]]
            sample_keys = [r["key"] for r in all_ordered[:20]]
            sample_rows = [r["data"] for r in all_ordered[:3]]
            total_rows = len(all_ordered)
            col_fill = {
                col: sum(1 for r in all_ordered if r["data"].get(col) is not None)
                for col in tbl["columns"]
            }

        return {
            "table_id": tid,
            "table_name": tbl["name"],
            "key_field": tbl["key_field"],
            "columns": tbl["columns"],
            "added_now": added,
            "total_rows": total_rows,
            "chunks_processed": len(chunks),
            "chunk_errors": chunk_errors[0],
            "column_fill": col_fill,
            "sample_keys": sample_keys,
            "sample_rows": sample_rows,
        }

    def handle_add_table_rows(inp: dict) -> dict:
        table_id = str(inp.get("table_id") or "").strip() or None
        table_name = str(inp.get("table_name") or "table").strip()[:80]
        key_field = model_compiler.slugify(str(inp.get("key_field") or "entity")) or "entity"
        allow_dup_keys = True if inp.get("allow_duplicate_keys") is None else bool(inp.get("allow_duplicate_keys"))
        raw_rows = inp.get("rows") or []
        if isinstance(raw_rows, str):
            try:
                raw_rows = json.loads(raw_rows)
            except ValueError:
                raw_rows = []
        if not isinstance(raw_rows, list) or not raw_rows:
            return {"error": "Provide a non-empty rows array."}

        verified_entries = []
        issues = []
        for idx, item in enumerate(raw_rows):
            if not isinstance(item, dict):
                issues.append(f"Row {idx}: expected object.")
                continue
            label = model_compiler.normalize_text(str(item.get("label") or ""))[:140]
            raw_data = item.get("data")
            if isinstance(raw_data, str):
                try:
                    raw_data = json.loads(raw_data)
                except ValueError:
                    raw_data = {}
            if not isinstance(raw_data, dict) or not raw_data:
                issues.append(f"Row {idx} ({label}): empty data object.")
                continue
            citations = item.get("citations") or []
            if isinstance(citations, str):
                try:
                    citations = json.loads(citations)
                except ValueError:
                    citations = []
            if not isinstance(citations, list):
                citations = []

            valid_citations, field_evidence = collect_citations(citations)
            if not valid_citations:
                issues.append(f"Row {idx} ({label}): no citation quote matched the cited evidence_id passage.")
                continue
            clean_data, field_sources, nulled_nums = verified_values(raw_data, field_evidence)
            default_src = valid_citations[0][0]
            non_null = [k for k, v in clean_data.items() if v is not None and k != "join_basis"]
            if not non_null:
                issues.append(f"Row {idx} ({label}): all fields were null after verification.")
                continue
            key_val = clean_data.get(key_field)
            if key_val is None or key_val == "":
                key_val = label or str(clean_data.get(non_null[0]))
            verified_entries.append({
                "key": str(key_val),
                "norm_key": model_compiler.normalize_join_key(key_val) or f"row{idx}",
                "data": clean_data,
                "field_sources": field_sources,
                "reference": {k: v for k, v in default_src.items() if k != "quote"},
            })
            if nulled_nums:
                issues.append(f"Row {idx} ({label}): ungrounded numbers {nulled_nums} set to null.")

        with store_lock:
            if table_id and table_id in table_store:
                tid = table_id
                tbl = table_store[tid]
            else:
                tid = table_id if (table_id and table_id not in table_store) else f"T{len(table_store) + 1}"
                while tid in table_store:
                    tid = f"T{len(table_store) + 1}"
                tbl = {"id": tid, "name": table_name, "key_field": key_field, "columns": [], "rows": {}, "order": []}
                table_store[tid] = tbl

            added = 0
            for row in verified_entries:
                for col in row["data"]:
                    if col not in tbl["columns"]:
                        tbl["columns"].append(col)
                nk = row["norm_key"]
                if nk in tbl["rows"] and not allow_dup_keys:
                    existing = tbl["rows"][nk]
                    for k, v in row["data"].items():
                        if existing["data"].get(k) is None and v is not None:
                            existing["data"][k] = v
                            existing["field_sources"][k] = row["field_sources"][k]
                else:
                    store_key = nk
                    if store_key in tbl["rows"]:
                        store_key = f"{nk}#{len(tbl['order']) + 1}"
                        row["norm_key"] = store_key
                    tbl["rows"][store_key] = row
                    tbl["order"].append(store_key)
                    added += 1

            all_ordered = [tbl["rows"][k] for k in tbl["order"]]
            total_rows = len(all_ordered)
            col_fill = {
                col: sum(1 for r in all_ordered if r["data"].get(col) is not None)
                for col in tbl["columns"]
            }

        return {
            "table_id": tid,
            "table_name": tbl["name"],
            "key_field": tbl["key_field"],
            "columns": tbl["columns"],
            "added_now": added,
            "total_rows": total_rows,
            "column_fill": col_fill,
            "issues": issues[:8],
        }

    def _emit_prepared_rows(candidates: list[dict], *, attach_photos: bool, photo_entity_field: str, visual_subject: str, max_emit: int) -> tuple[int, int]:
        """Deduplicate, optionally attach vision-verified photos in parallel, and stream rows live."""
        needed = min(max_emit, max(0, target_rows - len(state["rows"])))
        if needed <= 0 or not candidates:
            return 0, 0

        # Pre-filter duplicates before spending vision calls.
        fresh = []
        local_seen = set()
        for cand in candidates:
            if check_required_fields(cand["data"], cand["field_sources"]):
                continue
            dedup_payload = {k: v for k, v in cand["data"].items() if k != "join_basis"}
            sig = hashlib.sha256(json.dumps(dedup_payload, sort_keys=True).encode()).hexdigest()
            if sig in seen_row_sigs or sig in local_seen:
                continue
            local_seen.add(sig)
            fresh.append((sig, cand))

        committed_now = 0
        photo_misses = 0

        if not attach_photos:
            for sig, cand in fresh[:needed]:
                seen_row_sigs.add(sig)
                row_num = row_id_offset + len(state["rows"]) + 1
                row_id = f"row-{row_num:04d}"
                row = {
                    "id": row_id,
                    "data": cand["data"],
                    "reference": cand["reference"],
                    "field_sources": cand["field_sources"],
                    "origin": "claude_orchestrated",
                    **({"references": cand["references"]} if cand.get("references") else {}),
                }
                state["rows"].append(row)
                committed_now += 1
                on_row_committed(row)
            return committed_now, 0

        # Parallel photo verification in waves of 6 so we don't fetch more photos than needed.
        idx_cursor = 0
        while committed_now < needed and idx_cursor < len(fresh):
            wave_size = min(6, (needed - committed_now) + 2, len(fresh) - idx_cursor)
            wave = fresh[idx_cursor:idx_cursor + wave_size]
            idx_cursor += wave_size

            def _fetch_one_photo(pair):
                sig, cand = pair
                ent = str(cand["data"].get(photo_entity_field) or cand.get("label") or next(iter(cand["data"].values()), ""))
                emit("image_search", labels=[ent], requested=target_rows)
                with store_lock:
                    snap = set(used_photo_hashes)
                found = model_compiler.find_entity_photo(
                    ent, visual_subject, brief,
                    load_api=read_image_api, download_bytes=read_image_bytes,
                    ask_vision=ask_vision, used_hashes=snap,
                )
                return sig, cand, ent, found

            with ThreadPoolExecutor(max_workers=min(6, len(wave))) as pool:
                wave_results = list(pool.map(_fetch_one_photo, wave))

            for sig, cand, ent, found in wave_results:
                if committed_now >= needed:
                    break
                if not found:
                    photo_misses += 1
                    continue
                meta, payload, ext = found
                digest = meta.get("sha256")
                with store_lock:
                    if digest and digest in used_photo_hashes:
                        photo_misses += 1
                        continue
                    if digest:
                        used_photo_hashes.add(digest)
                seen_row_sigs.add(sig)
                row_num = row_id_offset + len(state["rows"]) + 1
                row_id = f"row-{row_num:04d}"
                rel_path = save_photo_fn(row_id, payload, ext)
                row = {
                    "id": row_id,
                    "data": cand["data"],
                    "reference": cand["reference"],
                    "field_sources": cand["field_sources"],
                    "origin": "claude_orchestrated",
                    "image": rel_path,
                    "labels": [ent],
                    **meta,
                    **({"references": cand["references"]} if cand.get("references") else {}),
                }
                state["has_images"] = True
                state["rows"].append(row)
                committed_now += 1
                on_row_committed(row)

        return committed_now, photo_misses

    def handle_join_and_commit_tables(inp: dict) -> dict:
        lt_id = str(inp.get("left_table") or "")
        rt_id = str(inp.get("right_table") or "")
        if lt_id not in table_store or rt_id not in table_store:
            return {"error": f"Unknown table id. Available: {list(table_store.keys())}"}
        lt = table_store[lt_id]
        rt = table_store[rt_id]
        l_key = model_compiler.slugify(str(inp.get("left_key") or lt["key_field"])) or lt["key_field"]
        r_key = model_compiler.slugify(str(inp.get("right_key") or rt["key_field"])) or rt["key_field"]
        join_mode = str(inp.get("join_mode") or "exact_normalized")
        join_basis_note = str(inp.get("join_basis") or f"Inner join of {lt['name']} and {rt['name']} on {l_key}")
        attach_photos = bool(inp.get("attach_photos")) or bool(state["plan"] and state["plan"].get("include_images"))
        photo_entity_field = model_compiler.slugify(str(inp.get("photo_entity_field") or l_key)) or l_key
        visual_subject = str(inp.get("visual_subject") or "").strip()
        max_emit = max(1, min(int(inp.get("max_rows") or target_rows), 10000))

        left_rows = [lt["rows"][k] for k in lt["order"]]
        right_rows = [rt["rows"][k] for k in rt["order"]]

        matched: list[dict] = []
        unmatched_left: list[str] = []
        matched_right_keys: set[str] = set()

        def combine(lr, rr, basis):
            data = dict(lr["data"])
            field_sources = dict(lr["field_sources"])
            for field, value in rr["data"].items():
                if field in {r_key, "join_basis"} and l_key in data:
                    continue
                if data.get(field) is None:
                    data[field] = value
                    if field in rr["field_sources"]:
                        field_sources[field] = rr["field_sources"][field]
                elif value is not None and field not in {l_key, r_key} and data[field] != value:
                    return None
            data["join_basis"] = basis
            refs = {ref["url"]: ref for row in (lr, rr)
                    for ref in row.get("references") or [row["reference"]]}
            return {"label": lr["key"], "data": data, "field_sources": field_sources,
                    "reference": lr["reference"], "references": list(refs.values())}

        if join_mode == "nearest_number":
            try:
                max_rel_diff = max(0.05, min(float(inp.get("max_rel_diff") or 0.40), 1.0))
            except (TypeError, ValueError):
                max_rel_diff = 0.40
            numeric_right = []
            for rr in right_rows:
                rv = rr["data"].get(r_key)
                if isinstance(rv, (int, float)) and not isinstance(rv, bool):
                    numeric_right.append((float(rv), rr))
            remaining_needed = min(max_emit, max(1, target_rows - len(state["rows"])))
            raw_mpl = inp.get("max_matches_per_left")
            if isinstance(raw_mpl, int) and not isinstance(raw_mpl, bool):
                max_per_left = max(1, min(raw_mpl, 10))
            elif len(left_rows) > 0 and len(left_rows) < remaining_needed and len(numeric_right) > 1:
                max_per_left = min(6, max(1, math.ceil(remaining_needed / len(left_rows))))
            else:
                max_per_left = 1

            ranked_per_left: list[list[tuple[float, dict, float, dict]]] = []
            for lr in left_rows:
                lv = lr["data"].get(l_key)
                if not (isinstance(lv, (int, float)) and not isinstance(lv, bool)):
                    unmatched_left.append(lr["key"])
                    continue
                lv_f = float(lv)
                cands = []
                for rv, rr in numeric_right:
                    if lv_f == 0 and rv == 0:
                        rel_diff = 0.0
                    elif lv_f == 0 or rv == 0:
                        continue
                    else:
                        rel_diff = abs(lv_f - rv) / max(abs(lv_f), abs(rv))
                    if rel_diff <= max_rel_diff:
                        cands.append((rel_diff, abs(lv_f - rv), rv, rr))
                if not cands:
                    unmatched_left.append(lr["key"])
                    continue
                # Prefer complete right rows (0 nulls) over partial right rows so null signal columns never pollute joined rows.
                right_cols = [c for c in rt["columns"] if c != r_key]
                def _right_nulls(rr_obj: dict) -> int:
                    return sum(1 for c in right_cols if rr_obj["data"].get(c) is None)
                complete_cands = [c for c in cands if _right_nulls(c[3]) == 0]
                pool_cands = complete_cands if complete_cands else cands
                pool_cands.sort(key=lambda item: (_right_nulls(item[3]), item[0], item[1]))
                picked = []
                seen_right_vals = set()
                for rel_diff, _, rv, rr in pool_cands:
                    r_fp = json.dumps(
                        {k: v for k, v in rr["data"].items() if k != r_key and v is not None},
                        sort_keys=True,
                    )
                    if r_fp in seen_right_vals:
                        continue
                    seen_right_vals.add(r_fp)
                    picked.append((lv, lr, rv, rr))
                    if len(picked) >= max_per_left:
                        break
                if picked:
                    ranked_per_left.append(picked)

            # Interleave round-robin across rank 0, rank 1, ... so ALL unique left entities appear first!
            for rank in range(max_per_left):
                for picked in ranked_per_left:
                    if rank >= len(picked):
                        continue
                    lv, lr, rv, rr = picked[rank]
                    joined = combine(lr, rr, f"{join_basis_note} ({l_key}: {lv} <-> {rv})")
                    if joined:
                        matched_right_keys.add(rr["norm_key"])
                        matched.append(joined)
        else:
            right_by_key = {}
            for rr in right_rows:
                rk_val = model_compiler.normalize_join_key(rr["data"].get(r_key))
                if rk_val:
                    right_by_key.setdefault(rk_val, []).append(rr)
            for lr in left_rows:
                lk_val = model_compiler.normalize_join_key(lr["data"].get(l_key))
                candidates = right_by_key.get(lk_val, [])
                joined = [row for rr in candidates if (row := combine(lr, rr, join_basis_note)) is not None]
                # Multiple different records at this key need a more specific join key.
                if len({json.dumps(row["data"], sort_keys=True) for row in joined}) != 1:
                    unmatched_left.append(lr["key"])
                    continue
                matched_right_keys.update(rr["norm_key"] for rr in candidates)
                matched.append(joined[0])

        if inp.get("store_only"):
            with store_lock:
                number = len(table_store) + 1
                while f"T{number}" in table_store:
                    number += 1
                tid = f"T{number}"
                rows = {str(index): {**row, "key": row["label"], "norm_key": str(index)}
                        for index, row in enumerate(matched)}
                table_store[tid] = {
                    "id": tid, "name": f"{lt['name']} + {rt['name']}", "key_field": l_key,
                    "columns": list(dict.fromkeys((*lt["columns"], *rt["columns"]))),
                    "rows": rows, "order": list(rows),
                }
            emit("compiler_join", primary=len(left_rows), secondary=len(right_rows), rows=len(matched))
            return {"table_id": tid, "matched_rows": len(matched), "committed_now": 0,
                    "unmatched_left_sample": unmatched_left[:10],
                    "sample_rows": [row["data"] for row in matched[:3]]}

        committed_now, photo_misses = _emit_prepared_rows(
            matched,
            attach_photos=attach_photos,
            photo_entity_field=photo_entity_field,
            visual_subject=visual_subject,
            max_emit=max_emit,
        )
        emit("compiler_join", primary=len(left_rows), secondary=len(right_rows), rows=committed_now)
        unmatched_right = [rr["key"] for rr in right_rows if rr["norm_key"] not in matched_right_keys]
        out = {
            "matched_rows": len(matched),
            "committed_now": committed_now,
            "photo_misses": photo_misses,
            "total_saved": len(state["rows"]),
            "remaining": max(0, target_rows - len(state["rows"])),
            "unmatched_left_count": len(unmatched_left),
            "unmatched_left_sample": unmatched_left[:10],
            "unmatched_right_sample": unmatched_right[:10],
        }
        if join_mode == "nearest_number":
            unmatched_nums = [
                float(lr["data"][l_key])
                for lr in left_rows
                if lr["key"] in set(unmatched_left)
                and isinstance(lr["data"].get(l_key), (int, float))
                and not isinstance(lr["data"].get(l_key), bool)
            ]
            if unmatched_nums:
                out["unmatched_left_key_range"] = [min(unmatched_nums), max(unmatched_nums)]
            right_nums = sorted({
                float(rr["data"][r_key])
                for rr in right_rows
                if isinstance(rr["data"].get(r_key), (int, float))
                and not isinstance(rr["data"].get(r_key), bool)
            })
            out["right_key_values"] = right_nums[:20]
        if not matched:
            out["left_key_samples"] = [lr["data"].get(l_key) for lr in left_rows[:8]]
            out["right_key_samples"] = [rr["data"].get(r_key) for rr in right_rows[:8]]
        return out

    def handle_commit_table(inp: dict) -> dict:
        tid = str(inp.get("table_id") or "")
        if tid not in table_store:
            return {"error": f"Unknown table_id '{tid}'. Available: {list(table_store.keys())}"}
        tbl = table_store[tid]
        attach_photos = bool(inp.get("attach_photos")) or bool(state["plan"] and state["plan"].get("include_images"))
        photo_entity_field = model_compiler.slugify(str(inp.get("photo_entity_field") or tbl["key_field"])) or tbl["key_field"]
        visual_subject = str(inp.get("visual_subject") or "").strip()
        max_emit = max(1, min(int(inp.get("max_rows") or target_rows), 10000))
        candidates = [
            {
                "label": r["key"],
                "data": r["data"],
                "field_sources": r["field_sources"],
                "reference": r["reference"],
                "references": r.get("references"),
            }
            for r in (tbl["rows"][k] for k in tbl["order"])
        ]
        committed_now, photo_misses = _emit_prepared_rows(
            candidates,
            attach_photos=attach_photos,
            photo_entity_field=photo_entity_field,
            visual_subject=visual_subject,
            max_emit=max_emit,
        )
        return {
            "table_id": tid,
            "table_rows": len(candidates),
            "committed_now": committed_now,
            "photo_misses": photo_misses,
            "total_saved": len(state["rows"]),
            "remaining": max(0, target_rows - len(state["rows"])),
        }

    retried_empty_finish = False
    source_attempted = False
    shortlisted_urls = []
    def read_shortlist():
        if saved_sources or not shortlisted_urls:
            return ""
        urls = list(dict.fromkeys(shortlisted_urls))[:5]
        shortlisted_urls.clear()
        evidence = handle_keenable_fetch({"urls": urls})
        return " Fetched evidence: " + _truncate_for_model(evidence, limit=9000)

    for turn in range(max_turns):
        state["turns"] = turn + 1
        emit("orchestrator_step", turn=state["turns"], max_turns=max_turns, rows=len(state["rows"]), target=target_rows)
        response = call_claude_tools(SYSTEM_PROMPT, messages, TOOLS)
        content = response.get("content") or []
        if content:
            messages.append({"role": "assistant", "content": content})

        tool_uses = [block for block in content if block.get("type") == "tool_use"]
        if not tool_uses:
            if not state["rows"] and not retried_empty_finish and turn + 1 < max_turns:
                retried_empty_finish = True
                emit("orchestrator_retry")
                messages.append({"role": "user", "content": (
                    "The build has no verified rows. Continue with targeted Keenable searches and evidence tools. "
                    "Find an overlapping scope or a published subdivision that preserves the requested metrics. "
                    "Commit grounded records, or call finish_dataset with the precise coverage limit." + read_shortlist()
                )})
                continue
            state["empty_stop"] = not state["rows"]
            break
        emit("orchestrator_tools", turn=state["turns"], tools=[b["name"] for b in tool_uses])
        source_attempted |= any(b["name"] in {
            "keenable_search", "keenable_fetch", "find_verified_photo", "extract_bulk_from_url",
        } for b in tool_uses)

        # Run parallelizable read tools (`keenable_search`, `find_verified_photo`, `extract_bulk_from_url`) concurrently!
        tool_results = []
        finished = False
        read_parallel = [
            b for b in tool_uses
            if b["name"] in {"keenable_search", "find_verified_photo", "extract_bulk_from_url"}
        ]
        parallel_outputs = {}
        if len(read_parallel) > 1:
            def _exec_read(block):
                nm = block["name"]
                if nm == "keenable_search":
                    return block["id"], handle_keenable_search(block.get("input") or {})
                if nm == "extract_bulk_from_url":
                    return block["id"], handle_extract_bulk_from_url(block.get("input") or {})
                return block["id"], handle_find_photo(block.get("input") or {})
            with ThreadPoolExecutor(max_workers=min(4, len(read_parallel))) as pool:
                for bid, out in pool.map(_exec_read, read_parallel):
                    parallel_outputs[bid] = out

        for block in tool_uses:
            name = block["name"]
            bid = block["id"]
            inp = block.get("input") or {}
            if bid in parallel_outputs:
                result = parallel_outputs[bid]
            elif name == "set_plan":
                result = handle_set_plan(inp)
            elif name == "keenable_search":
                result = handle_keenable_search(inp)
            elif name == "keenable_fetch":
                result = handle_keenable_fetch(inp)
            elif name == "extract_bulk_from_url":
                result = handle_extract_bulk_from_url(inp)
            elif name == "add_table_rows":
                result = handle_add_table_rows(inp)
            elif name == "join_and_commit_tables":
                result = handle_join_and_commit_tables(inp)
            elif name == "commit_table":
                result = handle_commit_table(inp)
            elif name == "find_verified_photo":
                result = handle_find_photo(inp)
            elif name == "create_keenable_monitor":
                result = handle_create_monitor(inp)
            elif name == "commit_rows":
                result = handle_commit_rows(inp)
                if "accepted_now" in result:
                    emit("validation_batch", accepted=result["accepted_now"], total=result["total_saved"])
            elif name == "finish_dataset":
                # Prevent premature surrender on large/model requests while turns & working tables remain!
                min_acceptable = (
                    min(target_rows, max(15, min(target_rows // 2, 400)))
                    if target_rows >= 50
                    else min(target_rows, max(12, target_rows // 2))
                )
                required = (state["plan"] or {}).get("required_fields", [])
                needs_coverage = bool(required) and len(state["rows"]) < target_rows
                early_quit = (
                    turn < max_turns - 2
                    and ((target_rows >= 20 and len(state["rows"]) < min_acceptable and state["finish_rejects"] < 2)
                         or (needs_coverage and state["finish_rejects"] == 0))
                )
                if early_quit:
                    state["finish_rejects"] += 1
                    result = {
                        "ok": False,
                        "working_tables": {tid: len(tbl["order"]) for tid, tbl in table_store.items()},
                        "searches_used": state["search_count"],
                        "missing_required_fields": state["missing_required_fields"],
                        "reason": (
                            f"Only {len(state['rows'])}/{target_rows} rows passed validation. "
                            "Use targeted Keenable searches to close the remaining evidence gaps. "
                            "Match the requested record grain. If coverage is genuinely limited, explain it in the finish summary."
                        ),
                    }
                else:
                    state["summary"] = (inp.get("summary") or "").strip()
                    result = {"ok": True, "total_saved": len(state["rows"])}
                    finished = True
            else:
                result = {"error": f"Unknown tool: {name}"}

            if name == "keenable_search":
                hits = result.get("results", [])
                observe_sources(*(hit["url"] for hit in hits))
                shortlisted_urls.extend(hit["url"] for hit in hits[:2] if hit["url"].startswith("https://"))
            if name == "finish_dataset" and not state["rows"] and shortlisted_urls and not saved_sources and turn + 1 < max_turns:
                finished = False
                result.update(ok=False, evidence=read_shortlist(),
                              reason="Inspect the retrieved evidence and try a verified subset.")
            tool_results.append({
                "type": "tool_result",
                "tool_use_id": bid,
                "content": _truncate_for_model(result),
            })

        if turn == max_turns - 2 and len(state["rows"]) < target_rows and not finished:
            tool_results.append({
                "type": "text",
                "text": (
                    f"You have 1 turn remaining and {len(state['rows'])}/{target_rows} rows committed. "
                    "Commit any remaining verified working tables or rows now and call finish_dataset."
                ),
            })

        if finished and not state["rows"] and not source_attempted and not retried_empty_finish and turn + 1 < max_turns:
            retried_empty_finish = True
            finished = False
            emit("orchestrator_retry")
            tool_results.append({"type": "text", "text": (
                "No rows were saved. Search for a better source or publisher data and try committing verified records."
            )})
        messages.append({"role": "user", "content": tool_results})

        if finished or len(state["rows"]) >= target_rows:
            break

    return state
