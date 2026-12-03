"""General Claude-orchestrated dataset builder using Anthropic tool use + Keenable + vision verification."""

from __future__ import annotations

import hashlib
import json
import re
from concurrent.futures import ThreadPoolExecutor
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
                "include_images": {"type": "boolean"},
                "needs_bridge_join": {"type": "boolean"},
                "bridge_field": {"type": "string"},
            },
            "required": ["task_type", "goal", "reasoning", "columns", "include_images"],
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

SYSTEM_PROMPT = """You are an autonomous Dataset Orchestrator. Your job is to turn ANY user request—whether a model idea ("predict Y from X"), a multimodal photo+attributes dataset, a time-aware comparison, or an obscure niche compilation—into a clean, verified, immediately workable structured dataset.

CORE OPERATING PRINCIPLES:
1. THINK LIKE A DATA SCIENTIST, NOT A NAIVE SCRAPER:
   - First call `set_plan` to design the exact columns needed for the user's goal.
   - If the user describes a predictive model ("predict Y from X") where no single public table pairs X and Y directly, decompose the problem! Search for BOTH the entity/target profiles (with bridge attributes like caffeine_mg, capacity_mw, species, country) AND empirical measurements of the signal X (e.g., clinical trials, registries, benchmarks), then combine them into unified rows citing BOTH sources in `citations[]` and explaining the join in a `join_basis` column!
   - If the user asks for photos/images along with attributes (e.g., leaves + region + toxicity), research CONCRETE NAMED entities (covering diverse classes—e.g., both toxic and non-toxic/edible!), make sure ALL requested attributes are filled (run a targeted follow-up `keenable_search` if an attribute like `native_region` was missing from your first source!), and call `find_verified_photo` for each entity!
   - If the user asks for a time comparison or point-in-time historical data, pass `query_time` to `keenable_search`.
   - If the user asks for a self-updating / continuously refreshed dataset, also call `create_keenable_monitor`.

2. PARALLEL MULTI-FACET DISCOVERY & SOURCE QUALITY:
   - Prefer open-access full-text sources (e.g., pmc.ncbi.nlm.nih.gov, ncbi.nlm.nih.gov, wikipedia.org, government/university tables, manufacturer nutrition specs) over paywalled abstracts.
   - On Turn 1, when a request spans 2+ distinct domains (e.g., geology + aviation disruption, engineering specs + human displacement, wood density + CITES conservation, aircraft specs + cabin physiology), fire 2–3 `keenable_search` calls IN PARALLEL covering EACH domain facet immediately—don't search only one facet and leave the second domain empty!
   - Batch tool calls in parallel whenever helpful (e.g., multiple `keenable_search` calls at once, or multiple `find_verified_photo` calls in one turn!).
   - When choosing which entities to include in a cross-domain dataset, prefer well-documented entities where evidence exists across ALL requested domains rather than committing mostly-empty rows (while still leaving genuinely unstated fields as `null`).

3. ML-READY STRUCTURED VALUES (NO PROSE EXTRACTS IN FEATURE COLUMNS):
   - NEVER paste raw sentences, verbose source extracts, or parenthetical caveats into `data` fields! Full verbatim prose belongs ONLY in `citations[].quote`.
   - Normalize every `data` field to crisp, machine-usable values consistent across ALL rows:
     * Category / label columns (e.g., `human_toxicity`, `edibility`, `sentiment`): pick a small canonical vocabulary in `set_plan` (`allowed_values`, e.g., `"toxic"`, `"moderately_toxic"`, `"non_toxic"`) and use ONLY those exact consistent labels across every row—never write `"Toxic / highly toxic"` on one row and `"Non-toxic to people (culinary herb)"` on another.
     * Multi-value / geographic / tag columns (e.g., `native_regions`, `countries`, `active_compounds`): output a clean JSON array of short normalized items (e.g., `["Mediterranean", "Iran", "India", "Southern China"]` or `["oleandrin", "cardiac glycosides"]`)—strip filler words like `"native to"`, `"from ... to ..."`, or `"naturalized in"`.
     * Numeric columns: output pure numbers (`80`, `3.7`, `1300000`) in a single consistent unit across all rows. Standard scale conversions (`1.3 million` -> `1300000`, `$1.7 billion` -> `1700000000`), standard unit conversions (`miles` -> `km`, `g/cm³` -> `kg/m³`, `°F` -> `°C`, `ft` -> `m`), ambient `0` (`ambient pressure` -> `0`), and exact percentages from cited counts (`40 of 46` -> `87.0`) are verified automatically when you cite the passage containing the underlying figures.
     * Text / entity columns: concise canonical names (`"Nerium oleander"`, `"Oleander"`), not paragraphs.

4. ZERO HALLUCINATION CONTRACT:
   - Every committed row MUST cite real `evidence_id`s returned by `keenable_fetch` with exact 4-25 word verbatim quotes from those passages.
   - When combining two sources on a single row (e.g., a product spec table + a clinical/empirical study), include BOTH `evidence_id`s in `citations[]` and map each source's `fields` cleanly—every numeric value in `data` MUST appear in (or convert directly from) one of that row's cited passages (otherwise the validator will null it out).
   - Commit clean, distinct, non-duplicate entities covering diverse classes/values up to `target_rows`, then call `finish_dataset`.
"""


def _truncate_for_model(obj, limit: int = 14000) -> str:
    text = json.dumps(obj, ensure_ascii=False)
    if len(text) <= limit:
        return text
    return text[:limit] + "... [truncated]"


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
    max_turns: int | None = None,
    row_id_offset: int = 0,
    existing_labels: list[str] | None = None,
    observe_sources=lambda *urls: None,
) -> dict:
    """Run Claude as the autonomous dataset orchestrator with deterministic quote/number verification."""
    if max_turns is None:
        max_turns = max(12, min(20, 8 + target_rows // 3))
    store_lock = Lock()
    evidence_store: dict[str, tuple[dict, str]] = {}
    fetched_url_eids: dict[str, list[dict]] = {}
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
    }

    user_payload = {
        "user_request": brief,
        "target_rows": target_rows,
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
        plan_obj = {
            "task_type": str(inp.get("task_type") or "structured"),
            "target_variable": str(inp.get("goal") or brief[:120]),
            "input_signal": "",
            "include_images": bool(inp.get("include_images")),
            "needs_bridge_join": bool(inp.get("needs_bridge_join")),
            "reasoning": str(inp.get("reasoning") or ""),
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
        return {"ok": True, "columns": [f["name"] for f in plan_obj["tables"][0]["fields"]]}

    def handle_keenable_search(inp: dict) -> dict:
        query = (inp.get("query") or "").strip()[:240]
        if not query:
            return {"error": "query is required"}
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

            # Verify every citation against real fetched passages!
            valid_citations = []
            all_cited_numbers = []
            cited_raw_groups = []
            field_sources = {}
            for cit in citations:
                eid = cit.get("evidence_id")
                quote = model_compiler.normalize_text(str(cit.get("quote") or ""))
                if eid not in evidence_store:
                    continue
                meta, passage = evidence_store[eid]
                if not model_compiler.quote_in_passage(quote, passage):
                    continue
                src_entry = {
                    "url": meta["url"],
                    "title": meta["title"],
                    "provider": meta["provider"],
                    "quote": quote[:240],
                }
                valid_citations.append((src_entry, passage, cit.get("fields") or []))
                all_cited_numbers.extend(model_compiler.passage_numbers(passage))
                cited_raw_groups.append(model_compiler.raw_passage_numbers(passage))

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
                        for s_entry, passage, _ in valid_citations
                    )
                    if not any(tok in cited_haystack for tok in entity_tokens):
                        state["rejected"] += 1
                        issues.append(
                            f"Row {idx} ({label}): cited source(s) do not mention {label}; fetch a page actually about this entity."
                        )
                        emit("row_rejected", reason="Cited source does not mention entity.")
                        continue

            # Normalize keys and verify numeric fields appear in cited passages.
            clean_data = {}
            nulled_nums = []
            for k, v in raw_data.items():
                key = model_compiler.slugify(str(k)) or str(k)
                if v is None or v == "":
                    clean_data[key] = None
                    continue
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    if model_compiler.number_grounded(
                        v, all_cited_numbers, field_name=key, passage_groups=cited_raw_groups
                    ):
                        clean_data[key] = int(v) if float(v).is_integer() else round(float(v), 3)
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
                            if model_compiler.number_grounded(elem, all_cited_numbers):
                                cleaned_items.append(int(elem) if float(elem).is_integer() else round(float(elem), 3))
                        else:
                            item_txt = model_compiler.normalize_text(str(elem))[:120]
                            if item_txt and item_txt not in cleaned_items:
                                cleaned_items.append(item_txt)
                    clean_data[key] = cleaned_items if cleaned_items else None
                else:
                    clean_data[key] = model_compiler.normalize_text(str(v))[:360]

            # Map per-field source citations cleanly.
            default_src = valid_citations[0][0]
            for src_entry, _, cited_fields in valid_citations:
                for cf in cited_fields:
                    ck = model_compiler.slugify(str(cf)) or str(cf)
                    if ck in clean_data and clean_data[ck] is not None:
                        field_sources[ck] = src_entry
            for k, v in clean_data.items():
                if v is not None and k not in field_sources:
                    field_sources[k] = default_src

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
                for s_entry, _, _ in valid_citations:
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

    for turn in range(max_turns):
        state["turns"] = turn + 1
        emit("orchestrator_step", turn=state["turns"], max_turns=max_turns, rows=len(state["rows"]), target=target_rows)
        response = call_claude_tools(SYSTEM_PROMPT, messages, TOOLS)
        content = response.get("content") or []
        messages.append({"role": "assistant", "content": content})

        tool_uses = [block for block in content if block.get("type") == "tool_use"]
        if not tool_uses:
            break
        emit("orchestrator_tools", turn=state["turns"], tools=[b["name"] for b in tool_uses])

        # Run parallelizable read tools (`keenable_search`, `find_verified_photo`) concurrently if multiple requested!
        tool_results = []
        finished = False
        read_parallel = [
            b for b in tool_uses
            if b["name"] in {"keenable_search", "find_verified_photo"}
        ]
        parallel_outputs = {}
        if len(read_parallel) > 1:
            def _exec_read(block):
                if block["name"] == "keenable_search":
                    return block["id"], handle_keenable_search(block.get("input") or {})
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
            elif name == "find_verified_photo":
                result = handle_find_photo(inp)
            elif name == "create_keenable_monitor":
                result = handle_create_monitor(inp)
            elif name == "commit_rows":
                result = handle_commit_rows(inp)
                if "accepted_now" in result:
                    emit("validation_batch", accepted=result["accepted_now"], total=result["total_saved"])
            elif name == "finish_dataset":
                state["summary"] = (inp.get("summary") or "").strip()
                result = {"ok": True, "total_saved": len(state["rows"])}
                finished = True
            else:
                result = {"error": f"Unknown tool: {name}"}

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
                    "Call commit_rows with all verified rows you have gathered so far, then call finish_dataset."
                ),
            })

        messages.append({"role": "user", "content": tool_results})

        if finished or len(state["rows"]) >= target_rows:
            break

    return state
