"""Rebuild a candidate Achieva T1 manifest against tagged OpenNeuro releases."""

import csv
import functools
import io
import json
import re
import urllib.parse
import urllib.request
from datetime import datetime, timezone

REPO = "https://api.github.com/repos/OpenNeuroDatasets/ds004712"
OPENNEURO = "https://openneuro.org/crn/datasets/ds004712/snapshots"
BASELINES = {"1.0.2", "2.0.0", "2.0.1"}
SCAN = re.compile(
    r"(sub-\d+)/ses-NOT1ACH001/anat/\1_ses-NOT1ACH001_T1w\.(json|nii\.gz)$"
)


def read(url):
    with urllib.request.urlopen(
        urllib.request.Request(
            url, headers={"User-Agent": "Dataset-Atlas-release-check"}
        ),
        timeout=28,
    ) as response:
        return response.read()


@functools.lru_cache(maxsize=12)
def build(version, commit):
    tree = json.loads(read(f"{REPO}/git/trees/{commit}?recursive=1"))
    if tree.get("truncated"):
        raise ValueError("The publisher returned an incomplete file tree.")
    matrix_version = "2.0.0" if version == "1.0.2" else version
    matrix_url = f"{OPENNEURO}/{matrix_version}/files/software_versions.csv"
    matrix = csv.DictReader(io.StringIO(read(matrix_url).decode("utf-8-sig")))
    software = {}
    for row in matrix:
        subject = row[""].strip()
        if not subject.isdigit():
            continue
        key = f"sub-{int(subject):05d}"
        if key in software:
            raise ValueError("Duplicate participant in the software matrix.")
        software[key] = row["NOT1ACH"].strip()
    files = {}
    for entry in tree["tree"]:
        match = SCAN.fullmatch(entry["path"])
        if match:
            participant, extension = match.groups()
            files.setdefault(participant, {})[extension] = entry["sha"]
    records = {}
    for participant, scan in sorted(files.items()):
        if software.get(participant) and "nii.gz" in scan and "json" in scan:
            records[participant] = {
                "participant": participant,
                "software": software[participant],
                "image_entry": scan["nii.gz"],
                "header_entry": scan["json"],
            }
    return records, matrix_url


def compare(baseline, software):
    if baseline not in BASELINES or software not in {"", "5.3.0.3", "5.6.1.1"}:
        raise ValueError("Select an available baseline and scanner software.")
    tags = json.loads(read(f"{REPO}/tags?per_page=100"))
    releases = {
        x["name"]: x["commit"]["sha"]
        for x in tags
        if re.fullmatch(r"\d+\.\d+\.\d+", x["name"])
    }
    latest = max(releases, key=lambda version: tuple(map(int, version.split("."))))
    if baseline not in releases:
        raise ValueError("The baseline tag is unavailable.")
    before, _ = build(baseline, releases[baseline])
    after, matrix = build(latest, releases[latest])

    def qualifying(rows):
        return {
            key: row
            for key, row in rows.items()
            if not software or row["software"] == software
        }

    old, new = qualifying(before), qualifying(after)
    return {
        "baseline": baseline,
        "latest": latest,
        "commit": releases[latest],
        "software": software or "all",
        "checked": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "added": sorted(new.keys() - old.keys()),
        "removed": sorted(old.keys() - new.keys()),
        "changed": sorted(k for k in old.keys() & new.keys() if old[k] != new[k]),
        "records": list(new.values()),
        "matrix_source": matrix,
        "release_source": f"https://openneuro.org/datasets/ds004712/versions/{latest}",
    }
