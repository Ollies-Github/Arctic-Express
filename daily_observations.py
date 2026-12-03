"""Join Finnish passenger rail operations and measured precipitation by local day."""

import gzip
import io
import json
import math
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, time, timedelta, timezone
from urllib.parse import urlencode
from xml.etree import ElementTree
from zoneinfo import ZoneInfo


HELSINKI = ZoneInfo("Europe/Helsinki")
RAIL_URL = "https://rata.digitraffic.fi/api/v1/trains/"
WEATHER_URL = "https://opendata.fmi.fi/wfs?"
RAIL_HEADERS = {"Digitraffic-User": "DeriveDatasetBuilder", "Accept": "application/json", "Accept-Encoding": "gzip"}
HOUR = timedelta(hours=1)
DAY = timedelta(days=1)


def requested_days(brief):
    text = brief.casefold()
    if not all(re.search(term, text) for term in (
        r"\bhelsinki\b", r"\btrains?\b", r"\b(?:rainfall|precipitation)\b",
        r"\b(?:per day|a day|daily|each day|by day)\b",
    )):
        return None
    span = re.search(r"\b(?:last|past|previous)\s+(\d+|one|two|three|four)\s+(days?|weeks?)\b", text)
    if not span:
        return None
    words = {"one": 1, "two": 2, "three": 3, "four": 4}
    days = int(span[1]) if span[1].isdigit() else words[span[1]]
    days *= 7 if span[2].startswith("week") else 1
    return days if 1 <= days <= 31 else None


def source(url, title, publisher):
    return {"url": url, "title": title, "publisher": publisher, "license": "CC BY 4.0"}


def weather_requests(first, until):
    def iso_utc(value):
        return value.strftime("%Y-%m-%dT%H:%M:%SZ")

    start = datetime.combine(first, time.min, HELSINKI).astimezone(timezone.utc) + HOUR
    end = datetime.combine(until, time.min, HELSINKI).astimezone(timezone.utc)
    while start <= end:
        stop = min(start + 167 * HOUR, end)
        yield WEATHER_URL + urlencode({
            "service": "WFS", "version": "2.0.0", "request": "GetFeature",
            "storedquery_id": "fmi::observations::weather::simple",
            "fmisid": 100971, "parameters": "r_1h", "timestep": 60,
            "starttime": iso_utc(start), "endtime": iso_utc(stop),
        })
        start = stop + HOUR


def read_weather(raw):
    root = ElementTree.fromstring(raw)
    if not root.tag.endswith("}FeatureCollection"):
        raise ValueError("FMI did not return an observation collection.")
    for row in root.findall(".//{*}BsWfsElement"):
        if row.findtext("{*}ParameterName") != "r_1h":
            continue
        stamp = datetime.fromisoformat(row.findtext("{*}Time"))
        amount = float(row.findtext("{*}ParameterValue"))
        if math.isfinite(amount) and amount >= -1:
            yield stamp, max(0.0, amount)


def read_rail(raw):
    if raw.startswith(b"\x1f\x8b"):
        with gzip.GzipFile(fileobj=io.BytesIO(raw)) as archive:
            raw = archive.read(28_000_001)
        if len(raw) > 28_000_000:
            raise ValueError("Digitraffic returned a larger day file than expected.")
    trains = json.loads(raw)
    if not isinstance(trains, list) or not trains:
        raise ValueError("Digitraffic did not return a complete rail day file.")
    for train in trains:
        if train.get("cancelled") or train.get("trainCategory") not in {"Commuter", "Long-distance"}:
            continue
        identifier = train["departureDate"], train["trainNumber"]
        for stop in train["timeTableRows"]:
            if (stop.get("stationShortCode") != "HKI" or not stop.get("commercialStop")
                or stop.get("cancelled") or not stop.get("actualTime")):
                continue
            date = datetime.fromisoformat(stop["actualTime"]).astimezone(HELSINKI).date()
            yield date, identifier


def collect(days, download, emit, *, today=None):
    until = today or datetime.now(HELSINKI).date()
    first = until - days * DAY
    dates = [first + offset * DAY for offset in range(days)]
    rail = {day: source(RAIL_URL + day.isoformat(), f"Helsinki Central rail records, {day}", "Fintraffic Digitraffic")
            for day in [first - DAY, *dates]}
    weather = [source(url, "Kaisaniemi hourly precipitation observations", "Finnish Meteorological Institute")
               for url in weather_requests(first, until)]
    references = [*rail.values(), *weather]

    def load(ref):
        is_rail = ref["url"].startswith(RAIL_URL)
        raw = download(ref["url"], headers=RAIL_HEADERS if is_rail else None, limit=4_000_000, timeout=15)
        return list(read_rail(raw) if is_rail else read_weather(raw))

    emit("direct_evidence", count=len(references))
    with ThreadPoolExecutor(max_workers=4) as pool:
        samples = list(pool.map(load, references))

    trains = defaultdict(set)
    rail_refs = defaultdict(list)
    weather_samples = defaultdict(dict)
    weather_refs = defaultdict(list)
    for ref, file_rows in zip(references, samples):
        emit("source", source=ref)
        if ref["url"].startswith(RAIL_URL):
            for day, journey in file_rows:
                trains[day].add(journey)
                if not rail_refs[day] or rail_refs[day][-1] != ref:
                    rail_refs[day].append(ref)
        else:
            for stamp, amount in file_rows:
                day = (stamp - timedelta(microseconds=1)).astimezone(HELSINKI).date()
                weather_samples[day][stamp] = amount
                if not weather_refs[day] or weather_refs[day][-1] != ref:
                    weather_refs[day].append(ref)

    rows = []
    missing_days = []
    for day in dates:
        start = datetime.combine(day, time.min, HELSINKI).astimezone(timezone.utc)
        stop = datetime.combine(day + DAY, time.min, HELSINKI).astimezone(timezone.utc)
        expected = int((stop - start) / HOUR)
        amounts = [weather_samples[day].get(start + hour * HOUR) for hour in range(1, expected + 1)]
        if any(amount is None for amount in amounts):
            missing_days.append(day.isoformat())
            continue
        train_refs = rail_refs[day] or [rail[day - DAY], rail[day]]
        rain_refs = weather_refs[day]
        rows.append({
            "data": {"date": day.isoformat(), "trains_per_day": len(trains[day]), "rainfall_mm": round(sum(amounts), 2)},
            "reference": train_refs[0],
            "references": [*train_refs, *rain_refs],
            "field_sources": {"trains_per_day": train_refs[0], "rainfall_mm": rain_refs[0]},
            "origin": "computed",
        })
    average = round(sum(r["data"]["rainfall_mm"] for r in rows) / len(rows), 2) if rows else None
    return rows, references, {
        "from": first.isoformat(), "through": (until - DAY).isoformat(), "timezone": HELSINKI.key,
        "train_scope": "Unique observed passenger journeys with a commercial stop at Helsinki Central (HKI)",
        "precipitation_scope": "Hourly precipitation totals from Helsinki Kaisaniemi (FMI 100971), summed by local calendar day",
        "mean_daily_rainfall_mm": average, "complete_days": len(rows), "missing_days": missing_days,
    }
