"""Recheck one catalog join using machine-readable public records fetched by Keenable."""

import csv
import datetime as dt
import io
import json
import subprocess
from pathlib import Path

CATALOG = Path(__file__).parent / "public/catalog.json"
SUPPORTED = {"mri", "rail"}
RAIL_DIRECTORY = "https://rata.digitraffic.fi/api/v1/metadata/stations"


def fetch_pair(urls):
    response = subprocess.run(
        [
            "keenable",
            "fetch",
            *urls,
            "--max-age-hours",
            "0",
            "--max-chars",
            "190000",
            "--json",
        ],
        capture_output=True,
        check=True,
        timeout=45,
    )
    pages = json.loads(response.stdout)["results"]
    if len(pages) != len(urls) or not all(
        p.get("content") and not p.get("error") for p in pages
    ):
        raise ValueError("Both publisher files are required for this comparison.")
    return [p["content"] for p in pages]


def mri_fields(row, header_text, matrix_text):
    header = json.loads(header_text)
    matrix = csv.DictReader(io.StringIO(matrix_text.lstrip("\ufeff")))
    participant = int(row["id"].removeprefix("sub-"))
    values = [
        r["NOT1ACH"].strip()
        for r in matrix
        if r[""].strip().isdigit() and int(r[""]) == participant
    ]
    software = header["SoftwareVersions"].split("\\")
    matches = (
        values == [row["value"]]
        and row["value"] in software
        and header["Modality"] == "MR"
        and header["MagneticFieldStrength"] == 3
        and header["ManufacturersModelName"] == "Achieva"
        and "T1" in header["SeriesDescription"].upper()
    )
    return matches, {
        "Header software versions": " / ".join(software),
        "Matrix version for participant": ", ".join(values)
        or "No matching participant",
        "Scan series": header["SeriesDescription"],
        "Model and field strength": f"{header['ManufacturersModelName']} · {header['MagneticFieldStrength']} T",
    }


def rail_fields(row, train_text, directory_text):
    trips = [
        t
        for t in json.loads(train_text)
        if t["trainNumber"] == row["train_number"]
        and t["departureDate"] == row["id"]
        and not t["cancelled"]
    ]
    if len(trips) != 1:
        return False, {"Matching services": len(trips)}
    stops = [
        r
        for r in trips[0]["timeTableRows"]
        if r["stationShortCode"] == row["station_code"]
        and r["type"] == "ARRIVAL"
        and r.get("commercialStop")
        and not r["cancelled"]
    ]
    if len(stops) != 1 or not stops[0].get("actualTime"):
        return False, {
            "Matching arrival events": len(stops),
            "Actual arrival": "Missing or ambiguous",
        }
    stop = stops[0]
    stations = [
        s["stationName"]
        for s in json.loads(directory_text)
        if all(
            s[k] == stop[k]
            for k in ("stationUICCode", "stationShortCode", "countryCode")
        )
    ]
    scheduled = dt.datetime.fromisoformat(stop["scheduledTime"])
    actual = dt.datetime.fromisoformat(stop["actualTime"])
    seconds = (actual - scheduled).total_seconds()
    matches = (
        stop["countryCode"] == "FI"
        and stop["stationUICCode"] == row["station_uic"]
        and stations == [row["anchor"]]
        and scheduled == dt.datetime.fromisoformat(row["scheduled_utc"])
        and actual == dt.datetime.fromisoformat(row["actual_utc"])
        and seconds == row["delay_seconds"]
    )
    return matches, {
        "Station": ", ".join(stations) or "Missing station",
        "Scheduled UTC": stop["scheduledTime"],
        "Actual UTC": stop["actualTime"],
        "Signed delay in seconds": seconds,
    }


def check_record(topic, record_id, release=None):
    if topic not in SUPPORTED:
        raise ValueError("Choose an MRI or rail record.")
    catalog = json.loads(CATALOG.read_text())
    row = next((r for r in catalog["records"][topic] if r["id"] == record_id), None)
    if row is None:
        raise ValueError("Select a record from the saved catalog.")
    if topic == "mri":
        release = release or "2.0.1"
        if record_id not in catalog["releases"].get(release, {}).get(
            "participants", []
        ):
            raise ValueError("This participant is absent from the selected release.")
        matrix_release = "2.0.0" if release == "1.0.2" else release
        base = f"{record_id}/{row['anchor']}/anat/{record_id}_{row['anchor']}_T1w.json"
        urls = [
            f"https://raw.githubusercontent.com/OpenNeuroDatasets/ds004712/{release}/{base}",
            f"https://openneuro.org/crn/datasets/ds004712/snapshots/{matrix_release}/files/software_versions.csv",
        ]
        labels = [f"T1 header · {release}", f"Scanner matrix · {matrix_release}"]
    else:
        urls = [row["source"], RAIL_DIRECTORY]
        labels = ["Historical service timetable", "Current station directory"]
    receipt = {
        "id": record_id,
        "scope": "One selected public record",
        "sources": dict(zip(labels, urls)),
        "completed_fetches": 0,
    }
    try:
        files = fetch_pair(urls)
        receipt["completed_fetches"] = len(files)
        matches, fields = (mri_fields if topic == "mri" else rail_fields)(row, *files)
        receipt.update(
            status="Matched" if matches else "Publisher mismatch", fields=fields
        )
    except (
        OSError,
        ValueError,
        TypeError,
        KeyError,
        subprocess.SubprocessError,
        csv.Error,
        AttributeError,
    ):
        receipt.update(
            status="Needs confirmation",
            fields={
                "Evidence": "Both publisher records must be readable and comparable."
            },
        )
    receipt["checked_utc"] = dt.datetime.now(dt.timezone.utc).isoformat(
        timespec="seconds"
    )
    return receipt
