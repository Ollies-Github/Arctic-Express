"""Public build milestones shown in Derive's workflow tree."""

import json
from urllib.parse import urlsplit


TOOL_PHASES = {
    "set_plan": ("plan", "Declare output schema"),
    "keenable_search": ("discover", "Search with Keenable"),
    "keenable_fetch": ("read", "Fetch source pages"),
    "find_verified_photo": ("discover", "Look up candidate photos"),
    "extract_bulk_from_url": ("compile", "Extract rows in bulk"),
    "add_table_rows": ("compile", "Add verified rows to working table"),
    "join_and_commit_tables": ("compile", "Join source tables"),
    "commit_table": ("verify", "Validate and save the extracted table"),
    "commit_rows": ("verify", "Validate proposed rows"),
    "finish_dataset": ("compile", "Finish candidate collection"),
}


def step(phase, title, detail="", *, state="done", link=None, children=None):
    item = {"phase": phase, "title": title, "detail": detail, "state": state}
    if link:
        item["link"] = link
    if children:
        item["children"] = children
    return item


def workflow_step(event, info):
    if event == "brief_received":
        return step("plan", "Accept dataset brief", f"{info['requested']:,} rows requested.")
    if event == "requirements":
        if info["status"] == "planning":
            return step("plan", "Interpret the brief", "Identify the rows, required fields and source constraints.", state="active")
        fields = info.get("fields") or []
        return step("plan", "Set the output fields", ", ".join(fields) or "Keep the requested fields from the source.")
    if event == "model_plan":
        plan = info["plan"]
        fields = [
            step("plan", table["name"], ", ".join(
                f"{field['name']} ({field['unit']})" if field.get("unit") else field["name"]
                for field in table.get("fields", [])
            ))
            for table in plan.get("tables", [])
        ]
        bridge = plan.get("join_strategy", {}).get("bridge_field")
        return step("plan", "Plan the source tables", f"Join on {bridge}." if bridge else "Compile records directly.",
                    children=fields)
    if event == "catalog":
        return step("discover", "Check existing datasets",
                    "Review the previous export." if info.get("follow_up") else "Look for reusable native records.", state="active")
    if event == "search":
        query = info["query"]
        if info.get("query_time"):
            query = f"{query} (as of {info['query_time']})"
        objective = info.get("objective")
        children = [step("discover", "Search goal", objective)] if objective else None
        return step("discover", "Search with Keenable", query, state="active", children=children)
    if event == "search_complete":
        return step("discover", "Shortlist source pages", f"{info['selected']} selected from {info['matches']} results.")
    if event == "fetch":
        return step("read", "Fetch with Keenable", f"Requested {info['count']} pages.", state="active")
    if event == "fetch_complete":
        return step("read", "Keenable pages read", f"Read {info['available']} of {info['count']} requested pages.")
    if event in {"source", "dataset_source", "source_skipped"}:
        source = info["source"]
        url = source.get("url") or ""
        link = url if urlsplit(url).scheme == "https" else None
        detail = source.get("license") or source.get("release") or ""
        if "evidence_blocks" in info:
            detail = f"{info['evidence_blocks']} evidence passages"
        if event == "source_skipped":
            detail = "No usable evidence for this brief."
        return step("discover" if event == "dataset_source" else "read", source.get("title") or url, detail, link=link,
                    state="notice" if event == "source_skipped" else "done")
    if event == "direct_evidence":
        return step("read", "Read from the publisher", f"{info['count']} indexed records or publisher files.")
    if event == "orchestrator_retry":
        return step("discover", "Continue source discovery", "The first attempt ended with no verified rows.", state="active")
    if event == "atlas":
        return step("compile", "Join the pinned source snapshots", f"{info['available']} matching records. {info['join']}")
    if event == "compiler_table":
        detail = f"{info['count']} records extracted." if "count" in info else "Find sources and map their values to the planned fields."
        return step("compile", info["name"], detail, state="done" if "count" in info else "active")
    if event == "compiler_join":
        return step("compile", "Join and compile tables",
                    f"{info['primary']} primary and {info['secondary']} secondary records produced {info['rows']} output rows.")
    if event == "page_analysis":
        if info["status"] == "reading":
            return step("read", "Read the specified page", "Use the page from your brief.", state="active")
        return step("compile", "Count words from the source", f"{info['words']:,} words counted and {info['rows']} ranks computed.")
    if event == "generate":
        return step("compile", "Extract structured records",
                    f"Up to {info['requested']} rows from {info['passages']} evidence passages.", state="active")
    if event == "image_search":
        return step("discover", "Find reusable images", " + ".join(info["labels"]), state="active")
    if event in {"review", "image_review", "generation_review", "import_audit", "enrichment_audit"}:
        labels = {
            "review": "Check imported records", "image_review": "Verify image labels",
            "generation_review": "Verify generated records", "import_audit": "Audit inclusion and exclusion rules",
            "enrichment_audit": "Audit added field values",
        }
        return step("verify", labels[event], f"{info['count']} candidates submitted for review.", state="active")
    if event == "coverage":
        return step("verify", "Check coverage of required fields",
                    f"{info['complete']} of {info['checked']} records have all required fields.")
    if event == "validation_batch":
        return step("verify", "Check rows against cited evidence",
                    f"{info['accepted']:,} accepted in this batch. {info['total']:,} saved in total.")
    if event == "row_rejected" and info.get("fields"):
        return step("verify", "Reject unsupported fields", ", ".join(info["fields"]), state="notice")
    if event == "monitor_created":
        return step("discover", "Register a Keenable source monitor")
    if event == "export_pruned":
        fields = info["fields"]
        return step("export", "Omit fields with no values",
                    ", ".join(fields[:8]) + (f" and {len(fields) - 8} more" if len(fields) > 8 else ""))
    if event == "enrichment_evidence":
        return step("read", "Read evidence for missing fields", f"{info['count']} records from {info['provider']}.")
    if event == "enrichment_review":
        return step("verify", "Match missing fields to sources",
                    f"{info['rows']} records compared with {info['sources']} sources.", state="active")
    if event in {"progress", "import_progress"}:
        count = info["rows"] if event == "progress" else info["imported"] + info["reused"]
        return step("verify", "Track accepted records", f"{count:,} accepted · {info['rejected']:,} rejected")
    if event == "batch_reduced":
        return step("compile", "Use a smaller batch", f"Reduced the next request to {info['requested']} rows.", state="notice")
    if event == "source_warning":
        return step("read", "Source warning", info["message"], state="notice")
    if event == "replan":
        return step("plan", "Revise the source search", "Use coverage gaps to focus the next search.", state="active")
    return None


def workflow_steps(event, info):
    if event == "atlas" and info.get("source_urls"):
        sources = []
        for url in dict.fromkeys(info["source_urls"]):
            address = urlsplit(url)
            if address.scheme == "https" and address.hostname:
                sources.append(step("read", address.hostname, link=url))
        if sources:
            return [step("read", "Read the pinned snapshot", "Original source files for this join.", children=sources),
                    workflow_step(event, info)]
    if event == "orchestrator_tools":
        return [step(TOOL_PHASES[name][0], TOOL_PHASES[name][1], f"Compiler pass {info['turn']}.", state="active")
                for name in dict.fromkeys(info["tools"]) if name in TOOL_PHASES]
    milestone = workflow_step(event, info)
    return [milestone] if milestone else []


def saved_workflow(directory):
    try:
        return json.loads((directory / "workflow.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []


def save_workflow(directory, steps):
    path = directory / "workflow.json"
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(steps, ensure_ascii=False) + "\n", encoding="utf-8")
    temporary.replace(path)
