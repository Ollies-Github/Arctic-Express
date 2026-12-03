"""Rebuild one public Haxby run, its volume/event joins and axial preview tiles."""

import argparse
import csv
import gzip
import hashlib
import io
import json
import struct
import subprocess
from decimal import Decimal
from pathlib import Path

PUBLIC = Path(__file__).parent / "public"
ROOT = "https://raw.githubusercontent.com/OpenNeuroDatasets/ds000105/3.0.0/"
RUN = "sub-1/func/sub-1_task-objectviewing_run-01_"
EVENTS = ROOT + RUN + "events.tsv"
TIMING = ROOT + "task-objectviewing_bold.json"
BOLD = (
    "https://openneuro.org/crn/datasets/ds000105/snapshots/3.0.0/files/"
    + RUN.replace("/", ":")
    + "bold.nii.gz"
)
STUDY = "https://openneuro.org/datasets/ds000105/versions/3.0.0"
ANNEX_MD5 = "7e1f97ca1367d33f06e12170feeabe4a"


def join_events(tsv, tr, count):
    volumes = [[] for _ in range(count)]
    for event in csv.DictReader(io.StringIO(tsv), delimiter="\t"):
        onset = Decimal(event["onset"])
        duration = Decimal(event["duration"])
        end = onset + duration
        if not (
            duration > 0 and 0 <= onset < end <= tr * count and event["trial_type"]
        ):
            raise ValueError("Event falls outside this recorded scan or lacks a label")
        for i in range(int(onset // tr), min(count, int(end // tr) + 1)):
            overlap = min(end, (i + 1) * tr) - max(onset, i * tr)
            if overlap > 0:
                volumes[i].append(
                    dict(
                        stimulus=event["trial_type"],
                        onset_seconds=float(onset),
                        duration_seconds=float(duration),
                        overlap_seconds=float(overlap),
                    )
                )
    return [
        dict(
            id=f"vol-{i + 1:03d}",
            anchor=str(i * tr),
            value=", ".join(dict.fromkeys(e["stimulus"] for e in events))
            or "No annotated stimulus",
            events=events,
            date=None,
            source=EVENTS,
        )
        for i, events in enumerate(volumes)
    ]


def rebuild(path):
    import numpy as np
    from PIL import Image

    if hashlib.md5(path.read_bytes()).hexdigest() != ANNEX_MD5:
        raise ValueError("File differs from the tagged Git-annex object")
    result = subprocess.run(
        ["keenable", "fetch", EVENTS, TIMING, "--json"],
        capture_output=True,
        check=True,
        timeout=60,
    )
    responses = {r["url"]: r["content"] for r in json.loads(result.stdout)["results"]}
    tr = Decimal(str(json.loads(responses[TIMING])["RepetitionTime"]))
    raw = gzip.decompress(path.read_bytes())
    dims = struct.unpack_from("<8h", raw, 40)
    dt_code, bits = struct.unpack_from("<hh", raw, 70)
    dx, dy, _, header_tr = struct.unpack_from("<4f", raw, 80)
    offset = int(struct.unpack_from("<f", raw, 108)[0])
    if (
        dims[:5] != (4, 40, 64, 64, 121)
        or (dt_code, bits) != (4, 16)
        or raw[123] & 56 != 8
        or Decimal(str(header_tr)) != tr
        or raw[344:348] != b"n+1\0"
    ):
        raise ValueError("Unexpected NIfTI geometry, units or timing")
    x, y, z, t = dims[1:5]
    volumes = np.frombuffer(
        raw, dtype="<i2", count=x * y * z * t, offset=offset
    ).reshape((x, y, z, t), order="F")
    slices = volumes[:, :, z // 2, :].transpose(2, 1, 0)[:, ::-1, :]
    lo, hi = np.percentile(slices[slices > 0], [1, 99])
    display = np.clip((slices.astype(float) - lo) * 255 / (hi - lo), 0, 255).astype(
        "uint8"
    )
    tiles = display.reshape(11, 11, y, x).transpose(0, 2, 1, 3).reshape(11 * y, 11 * x)
    rows = join_events(responses[EVENTS], tr, t)
    data = json.loads((PUBLIC / "catalog.json").read_text())
    data["records"]["fmri"] = rows
    data["sources"]["fmri"] = [STUDY, EVENTS, TIMING, BOLD]
    data["fmri_run"] = dict(
        participant="sub-1",
        run="01",
        tr_seconds=float(tr),
        volume_count=t,
        interval="Half-open acquisition windows",
        image_md5=ANNEX_MD5,
        slice_index_zero_based=z // 2,
        tile_width=x,
        tile_height=y,
        columns=11,
        pixel_spacing_mm=[dx, dy],
    )
    Image.fromarray(tiles).save(PUBLIC / "haxby-run01.png")
    (PUBLIC / "catalog.json").write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    )
    print(
        f"{t} volumes; {len({e['onset_seconds'] for r in rows for e in r['events']})} unique event onsets; TR {tr} s"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "nifti", type=Path, help="Pinned run-01 BOLD NIfTI (URL in BOLD)"
    )
    rebuild(parser.parse_args().nifti)
