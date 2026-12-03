"""Rebuild the public Hades II launch sample. Run from any directory with Python 3."""

import json
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
RELEASE = date(2025, 9, 25)
PUBLISHER = "https://www.supergiantgames.com/blog/hades2-faq/"
STEAM = "https://api.steampowered.com/IUserReviewsService/GetAppReviews/v1/"
VIEWS = ("https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/"
         "en.wikipedia.org/all-access/user/Hades_II/daily")


def read(url):
    request = Request(url, headers={
        "User-Agent": "DeriveLaunchStudy/1.0 (https://github.com/Ollies-Github/Arctic-Express)",
        "Accept": "application/json",
    })
    with urlopen(request, timeout=20) as response:
        return json.load(response)


def collect():
    days = [RELEASE + timedelta(days=offset) for offset in range(-7, 8)]
    views_url = f"{VIEWS}/{days[0]:%Y%m%d}/{days[-1]:%Y%m%d}"
    traffic = {item["timestamp"][:8]: item["views"] for item in read(views_url)["items"]}
    rows = []
    for day in days:
        start = int(datetime.combine(day, time.min, tzinfo=timezone.utc).timestamp())
        filters = {"appid": 1145350, "languages": ["english"], "filter": 1, "review_type": 0,
                   "purchase_type": 0, "date_range_start": start, "date_range_end": start + 86399,
                   "num_per_page": 1}
        url = STEAM + "?" + urlencode({"input_json": json.dumps(filters, separators=(",", ":"))})
        response = read(url)["response"]
        counts = response["query_summary"]
        total = counts["total_reviews"]
        yes, no = counts.get("total_positive", 0), counts.get("total_negative", 0)
        if total != yes + no or total != response["total_matching"]:
            raise ValueError(f"Inconsistent Steam recommendation totals for {day}")
        if any(not start <= review["timestamp_created"] < start + 86400
               for review in response.get("reviews", [])):
            raise ValueError(f"Steam returned a review outside {day}")
        rows.append({"date_utc": day.isoformat(), "pageviews": traffic[f"{day:%Y%m%d}"],
                     "recommended": yes, "not_recommended": no, "review_source": url,
                     "views_source": f"{VIEWS}/{day:%Y%m%d}/{day:%Y%m%d}"})
    return {
        "product": "Hades II", "release": RELEASE.isoformat(), "release_source": PUBLISHER,
        "retrieved_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "capture_method": "Retrospective public API snapshot. Steam reviews can be edited. "
                          "No historical page capture or monitor was used for this sample.",
        "review_scope": "English reviews by Steam purchasers, grouped by the UTC day the review was created.",
        "pageview_scope": "User-agent-classified views of the English Wikipedia article across all access methods.",
        "views_source": views_url, "rows": rows,
    }


if __name__ == "__main__":
    snapshot = collect()
    path = ROOT / "web" / "launch-window.json"
    # Keep the existing snapshot intact if one of the source reads fails.
    path.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Saved {len(snapshot['rows'])} daily aggregates.")
