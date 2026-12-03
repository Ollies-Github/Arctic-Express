"""The Hades II launch example shared by the cover and the dataset builder."""

import json
from math import ceil
from pathlib import Path


SNAPSHOT = Path(__file__).parent / "web" / "launch-window.json"
BRIEF = "Join Hades II Steam reviews with Wikipedia pageviews around launch"
JOIN = "Match daily counts by product and UTC date. Classify each day against Supergiant’s v1.0 release date."


def load():
    return json.loads(SNAPSHOT.read_text(encoding="utf-8"))


def period(day, release):
    if day == release:
        return "launch"
    return "before" if day < release else "after"


def cover_fields():
    sample = load()
    rows = sample["rows"]
    top = max(5000, ceil(max(row["pageviews"] for row in rows) / 5000) * 5000)
    points = [f"{i * 100 / (len(rows) - 1):.3f}% {100 * (1 - row['pageviews'] / top):.3f}%"
              for i, row in enumerate(rows)]
    fields = {"outline": ", ".join([*points, "100% 100%", "0 100%"]), "axis_max": f"{top // 1000}k"}
    for window in ("before", "after"):
        days = [row for row in rows if period(row["date_utc"], sample["release"]) == window]
        positive = sum(row["recommended"] for row in days)
        total = positive + sum(row["not_recommended"] for row in days)
        fields[window + "_share"] = f"{100 * positive / total:.1f}%" if total else "—"
        fields[window + "_count"] = f"{positive:,} of {total:,} reviews"
    return fields


def materialize():
    sample = load()
    publisher = {"url": sample["release_source"], "title": "Supergiant · v1.0 release date"}
    sources = [publisher]
    rows = []
    for day in sample["rows"]:
        steam = {"url": day["review_source"], "title": "Valve · daily English Steam-purchase reviews"}
        wiki = {"url": day["views_source"], "title": "Wikimedia · daily English Wikipedia pageviews"}
        data = {"product": sample["product"], "date_utc": day["date_utc"],
                "release_date": sample["release"], "period": period(day["date_utc"], sample["release"]),
                "recommended": day["recommended"], "not_recommended": day["not_recommended"],
                "pageviews": day["pageviews"], "retrieved_at": sample["retrieved_at"]}
        rows.append({"data": data, "reference": steam, "references": [wiki, publisher],
                     "field_sources": {"pageviews": wiki, "recommended": steam, "not_recommended": steam,
                                       "release_date": publisher}})
        sources.extend((steam, wiki))
    metadata = {"recipe": "launch", "join": JOIN, "matching_rows": len(rows),
                "capture_method": sample["capture_method"], "review_scope": sample["review_scope"],
                "pageview_scope": sample["pageview_scope"], "retrieved_at": sample["retrieved_at"]}
    return rows, sources, metadata
