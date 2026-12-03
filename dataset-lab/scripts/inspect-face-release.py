"""Generate the displayed release evidence from the JSONL attached to Creem."""
import argparse
import hashlib
import json
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("rows", type=Path)
parser.add_argument("report", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
raw = args.rows.read_bytes()
report = json.loads(args.report.read_text())
digest = hashlib.sha256(raw).hexdigest()
if digest != report["file_sha256"]:
    raise ValueError("Artifact differs from its build receipt")

records = [json.loads(line) for line in raw.splitlines() if line.strip()]
samples = []
events = set()
keys = set()
for row in records:
    key = (row["participant"], row["run"], row["id"])
    if key in keys or row["participant"] != "sub-1" or row["run"] != "01":
        raise ValueError(f"Unexpected or repeated volume {key}")
    keys.add(key)
    start, end = row["start_seconds"], row["end_seconds"]
    if end - start != 2.5 or row["stimulus"] != "face" or not row["events"]:
        raise ValueError("Unexpected window or label")
    if row["event_source"] != report["events_url"] or row["volume_source"] != report["release_volume_url"]:
        raise ValueError("Publisher references differ from the build receipt")
    timing = []
    for event in row["events"]:
        onset, duration = event["onset_seconds"], event["duration_seconds"]
        overlap = min(end, onset + duration) - max(start, onset)
        if duration <= 0 or overlap <= 0 or overlap != event["overlap_seconds"] or event["stimulus"] != "face":
            raise ValueError("Invalid stimulus overlap")
        events.add((onset, duration))
        timing.append([onset, duration, overlap])
    samples.append({"id": row["id"], "start": start, "end": end, "events": sorted(timing)})
if len(records) != report["rows"] or len(events) != report["face_events"]:
    raise ValueError("Release counts differ from the build receipt")

evidence = {
    "sha256": digest, "size": len(raw), "snapshot": report["source_version"],
    "volumes": report["input_volumes"], "presentations": report["input_events"],
    "faceEvents": len(events), "duplicateIds": len(records) - len(keys),
    "rows": samples, "eventsUrl": report["events_url"], "timingUrl": report["timing_url"],
    "datasetUrl": report["dataset"], "volumeUrl": report["release_volume_url"],
    "usage": {"calls": report["keenable"]["calls"], "searches": report["keenable"]["searches"], "pages": report["keenable"]["pages_fetched"],
              "allowanceUsd": report["keenable"]["allowance_usd"], "prepaidUsd": report["keenable"]["prepaid_usd"],
              "model": report["anthropic"]["model"], "inputTokens": report["anthropic"]["input_tokens"],
              "outputTokens": report["anthropic"]["output_tokens"], "cacheRead": report["anthropic"]["cache_read_tokens"],
              "cacheWrite": report["anthropic"]["cache_write_tokens"], "rateDate": report["anthropic"]["rate_date"],
              "modelEstimatedUsd": report["anthropic"]["estimated_usd"]},
}
args.output.write_text(json.dumps(evidence, indent=2) + "\n")
