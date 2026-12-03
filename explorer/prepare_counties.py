"""Rebuild the 2022 Alabama county join from the public EPA and CDC files."""

import csv
import io
import json
import subprocess
import urllib.request
import zipfile
from pathlib import Path
from urllib.parse import urlencode

CATALOG = Path(__file__).parent / "public/catalog.json"
EPA = "https://aqs.epa.gov/aqsweb/airdata/annual_aqi_by_county_2022.zip"
CDC = "https://data.cdc.gov/resource/fu4u-a9bh.json"
PARAMS = dict(
    stateabbr="AL", year="2022", measureid="CASTHMA", datavaluetypeid="CrdPrv"
)
QUERY = CDC + "?" + urlencode(PARAMS)


def join_counties(air, health):
    lookup = {}
    codes = set()
    for row in health:
        if any(row.get(k) != v for k, v in PARAMS.items()):
            continue
        key = (row["statedesc"], row["locationname"], row["year"])
        fips = row["locationid"]
        if key in lookup or fips in codes:
            raise ValueError(f"Ambiguous CDC county record for {key}")
        if len(fips) != 5 or not fips.isdigit() or not fips.startswith("01"):
            raise ValueError(f"Invalid Alabama FIPS for {key}")
        lookup[key] = row
        codes.add(fips)

    records = []
    matched = set()
    for row in air:
        key = (row["State"], row["County"], row["Year"])
        if key[0] != "Alabama" or key[2] != "2022":
            continue
        if key not in lookup or key in matched:
            raise ValueError(f"Missing or ambiguous county match for {key}")
        matched.add(key)
        h = lookup[key]
        records.append(
            dict(
                id=h["locationid"],
                anchor=key[1],
                value=float(h["data_value"]),
                median_aqi=int(row["Median AQI"]),
                days_with_aqi=int(row["Days with AQI"]),
                year=2022,
                prevalence_type=h["data_value_type"],
                unit=h["data_value_unit"],
                lower_ci=float(h["low_confidence_limit"]),
                upper_ci=float(h["high_confidence_limit"]),
                date=None,
                source=QUERY + "&locationid=" + h["locationid"],
            )
        )
    return sorted(records, key=lambda row: row["id"])


if __name__ == "__main__":
    with urllib.request.urlopen(EPA, timeout=60) as response:
        with zipfile.ZipFile(io.BytesIO(response.read())) as archive:
            with archive.open("annual_aqi_by_county_2022.csv") as f:
                air = list(csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig")))
    response = subprocess.run(
        [
            "keenable",
            "fetch",
            QUERY,
            "--max-age-hours",
            "0",
            "--max-chars",
            "150000",
            "--json",
        ],
        capture_output=True,
        check=True,
        timeout=60,
    )
    health = json.loads(json.loads(response.stdout)["content"])
    records = join_counties(air, health)
    if len(health) != 67 or not records:
        raise ValueError(
            "Check coverage of the Alabama county source files before updating."
        )
    data = json.loads(CATALOG.read_text())
    data["sources"]["county"] = [EPA, QUERY]
    data["records"]["county"] = records
    CATALOG.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    print(
        f"{len(records)} county matches from {len(health)} CDC estimates; "
        f"{sum(r['days_with_aqi'] == 365 for r in records)} have 365 observed days."
    )
