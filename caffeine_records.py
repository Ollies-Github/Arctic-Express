"""Read published caffeine measurements with their original serving basis."""

from __future__ import annotations

import json
import re
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

TRACK = "https://trackcaffeine.com/dataset/"
TRACK_JSON = "https://trackcaffeine.com/data/caffeine-dataset.json"
CHART = "https://caffeineshark.com/energy-drink-caffeine-chart"


def matches(brief):
    return bool(re.search(r"\bcaff(?:ei|ie)ne\b", brief, re.I)
                and re.search(r"\benergy[ -]+drinks?\b", brief, re.I))


class Chart(HTMLParser):
    def __init__(self):
        super().__init__()
        self.records = []
        self.cells = None
        self.cell = None

    def handle_starttag(self, tag, attributes):
        if tag == "tr":
            self.cells = []
        elif tag == "td" and self.cells is not None:
            self.cell = []
        elif tag == "a" and self.cell is not None and not self.cells:
            url = dict(attributes).get("href", "")
            if urlsplit(url).path.startswith("/drinks/"):
                self.link = urljoin(CHART, url)
                self.label = []
                self.in_link = True

    def handle_endtag(self, tag):
        if tag == "a" and self.in_link:
            self.in_link = False
        elif tag == "td" and self.cell is not None:
            self.cells.append(" ".join("".join(self.cell).split()))
            self.cell = None
        elif tag == "tr" and self.cells is not None:
            if len(self.cells) >= 3 and self.link and self.label:
                self.records.append((" ".join("".join(self.label).split()), self.link, *self.cells[1:3]))
            self.cells = None
            self.link, self.label, self.in_link = "", [], False

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)
        if self.in_link:
            self.label.append(data)

    link = ""
    label = ()
    in_link = False


def record(product, serving_ml, caffeine_mg, reference, serving_size):
    return {"data": {
        "product": product,
        "serving_size": serving_size,
        "serving_ml": round(serving_ml, 1),
        "caffeine_mg_per_serving": caffeine_mg,
        "caffeine_mg_per_100_ml": round(caffeine_mg / serving_ml * 100, 1),
    }, "reference": reference, "origin": "imported"}


def track_rows(payload):
    if not payload:
        return
    try:
        data = json.loads(payload)
    except ValueError:
        return
    for item in data.get("drinks", []):
        ml, mg = item.get("serving_ml"), item.get("caffeine_mg")
        if (item.get("category") == "energy" and item.get("name")
            and isinstance(ml, (float, int)) and ml > 0 and isinstance(mg, (float, int)) and mg >= 0):
            yield record(item["name"], ml, mg, {
                "url": item.get("url") or TRACK, "title": "TrackCaffeine Open Caffeine Dataset",
                "dataset_url": TRACK, "license": "CC BY 4.0", "provider": "TrackCaffeine",
            }, f"{ml:g} mL")


def chart_rows(payload):
    if not payload:
        return
    chart = Chart()
    chart.feed(payload.decode("utf-8", errors="replace"))
    for name, url, serving, caffeine in chart.records:
        size = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(fl\s*oz|oz|ml)", serving, re.I)
        value = re.fullmatch(r"(\d+(?:\.\d+)?)\s*mg", caffeine, re.I)
        if not size or not value:
            continue
        amount = float(size.group(1))
        ml = amount if size.group(2).casefold() == "ml" else amount * 29.5735295625
        mg = float(value.group(1))
        if ml > 0:
            yield record(name, ml, int(mg) if mg.is_integer() else mg,
                         {"url": url, "title": "CaffeineShark Energy Drink Caffeine Chart",
                          "dataset_url": CHART, "provider": "CaffeineShark"}, serving)


def product_key(row):
    data = row["data"]
    name = re.sub(r"\(\s*\d+(?:\.\d+)?\s*(?:ml|fl\s*oz)\s*\)", "", data["product"].casefold())
    name = re.sub(r"\benergy\s+drinks?\b|\benergy$", "", name)
    return (re.sub(r"[^a-z0-9]", "", name), round(data["serving_ml"] / 5))


def rows(read, emit):
    with ThreadPoolExecutor(max_workers=2) as pool:
        native, table = pool.map(read, (TRACK_JSON, CHART))
    seen = set()
    for reader, payload in ((track_rows, native), (chart_rows, table)):
        announced = False
        for row in reader(payload):
            key = product_key(row)
            if key in seen:
                continue
            seen.add(key)
            if not announced:
                emit("dataset_source", source={**row["reference"], "license": row["reference"].get("license", "Published chart")})
                announced = True
            yield row
