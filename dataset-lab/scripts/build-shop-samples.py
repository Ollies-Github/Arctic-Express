"""Rebuild the five fixed shop CSVs from publisher data. Requires NumPy and Pillow.

Run with a cache directory as the sole argument. Missing public inputs are downloaded.
The index records a hash for every exported CSV. Retain the input cache to reproduce a snapshot.
"""
import csv
import hashlib
import io
import json
import sys
import urllib.request
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from statistics import median

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path(sys.argv[1])
OUT = ROOT / "public" / "shop"
CACHE.mkdir(parents=True, exist_ok=True)
OUT.mkdir(parents=True, exist_ok=True)
RETINA = "https://zenodo.org/records/10519652/files/retinamnist.npz?download=1"
LARGER = RETINA.replace("retinamnist.", "retinamnist_128.")
JPL = "https://ssd-api.jpl.nasa.gov/cad.api?date-min=2022-06-01&date-max=2022-07-01&dist-max=0.05&body=Earth"
USGS = "https://earthquake.usgs.gov/fdsnws/event/1/"
EPA = "https://aqs.epa.gov/aqsweb/airdata/daily_aqi_by_county_2022.zip"
CDC = "https://data.cdc.gov/resource/fu4u-a9bh.json?year=2022&measureid=CASTHMA&datavaluetypeid=CrdPrv&%24limit=5000&%24order=locationid"


def source(name, url, checksum=None):
    path = CACHE / name
    raw = path.read_bytes() if path.exists() else urllib.request.urlopen(url, timeout=100).read()
    if checksum and hashlib.md5(raw).hexdigest() != checksum:
        raise ValueError(f"{name} differs from the MedMNIST publisher checksum")
    if not path.exists():
        path.write_bytes(raw)
    return path


def local(name):
    return json.loads((ROOT / name).read_text())


index = {}


def write_records(path, records):
    buffer = io.StringIO(newline="")
    writer = csv.DictWriter(buffer, fieldnames=records[0].keys(), lineterminator="\n")
    writer.writeheader()
    writer.writerows(records)
    data = buffer.getvalue().encode("utf-8")
    if path.suffix == ".zip":
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as z:
            member = zipfile.ZipInfo(path.stem + ".csv")
            member.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(member, data, compresslevel=6)
        data = archive.getvalue()
    path.write_bytes(data)
    return dict(rows=len(records), sha256=hashlib.sha256(data).hexdigest(),
                bytes=len(data), filename=path.name)


def save(key, records, sources):
    filename = key + (".zip" if key == "quake" else ".csv")
    index[key] = dict(**write_records(OUT / filename, records), sources=sources,
                      sample={k: v for k, v in records[0].items() if "url" not in k and "source" not in k})


def grid(bg, line):
    im = Image.new("RGB", (880, 300), bg)
    d = ImageDraw.Draw(im)
    for x in range(32, 880, 62):
        d.line((x, 12, x, 286), fill=line)
    for y in range(24, 288, 44):
        d.line((26, y, 850, y), fill=line)
    return im, d


def dot(d, x, y, r, color):
    d.ellipse((x-r, y-r, x+r, y+r), fill=color)


def cover(key, im):
    im.save(OUT / (key + ".webp"), "WEBP", quality=89, method=5)


# Preserve the publisher's splits, ordinal grades and zero-based image indices.
retina = source("retinamnist.npz", RETINA, "bd4c0672f1bba3e3a89f0e4e876791e4")
highres = source("retinamnist_128.npz", LARGER, "e48e916a24454daf90583d4e6efb1a18")
with np.load(retina, allow_pickle=False) as data, np.load(highres, allow_pickle=False) as art:
    records = []
    for split in ("train", "val", "test"):
        grades = data[split + "_labels"].reshape(-1)
        if not np.array_equal(grades, art[split + "_labels"].reshape(-1)) or not set(grades) <= set(range(5)):
            raise ValueError("Mismatched RetinaMNIST ordering or grade schema")
        records.extend(dict(split=split, image_index=i, grade=int(g), array=split + "_images")
                       for i, g in enumerate(grades))
    save("retina", records, [RETINA, "https://zenodo.org/records/10519652", LARGER])
    im, d = grid("#241b24", "#352830")
    # Three enlarged, unaltered training images from the higher-resolution variant.
    for j, i in enumerate((0, 1, 2)):
        tile = Image.fromarray(art["train_images"][i]).resize((244, 244), Image.Resampling.LANCZOS)
        im.paste(tile, (48 + j*270, 28))
    cover("retina", im)
    index["retina"]["splits"] = dict(Counter(r["split"] for r in records))

weather = local("lib/rail-weather.json")
linked = [r for r in weather["rows"] if r["temperatureC"] is not None and r["status"] == "Matched"]
records = [dict(service_date=r["serviceDate"], actual_arrival_utc=r["actualUtc"], delay_seconds=r["delaySeconds"],
                temperature_c=r["temperatureC"], weather_hour_end_utc=r["hourEndUtc"], readings=r["measurements"],
                sensor=weather["sensor"], station_distance_km=weather["distanceKm"], train_source=r["trainSource"],
                weather_source=weather["weatherRecord"]) for r in linked]
save("winter", records, [weather["weatherRecord"], weather["weatherSource"], "https://www.digitraffic.fi/en/railway-traffic/"])
im, d = grid("#14333b", "#294952")
temps = [r["temperature_c"] for r in records]
low, high = min(temps)-2, max(temps)+2
points = [(37 + i*804/(len(temps)-1), 270-(t-low)*238/(high-low)) for i, t in enumerate(temps)]
zero = 270-(0-low)*238/(high-low)
d.line((26, zero, 852, zero), fill="#77999e", width=2)
d.line(points, fill="#94dfdc", width=4)
for x, y in points:
    dot(d, x, y, 4, "#d4f1dc")
cover("winter", im)

daily = defaultdict(dict)
with zipfile.ZipFile(source("epa-daily.zip", EPA)) as archive:
    with archive.open("daily_aqi_by_county_2022.csv") as data:
        for r in csv.DictReader(io.TextIOWrapper(data, encoding="utf-8-sig")):
            key = r["State Code"] + r["County Code"]
            if not r["Date"].startswith("2022-") or r["Date"] in daily[key]:
                raise ValueError(f"Unexpected EPA county/date: {key} {r['Date']}")
            daily[key][r["Date"]] = int(r["AQI"])
estimates = json.loads(source("cdc.json", CDC).read_text())
records = []
seen = set()
for r in estimates:
    key = r["locationid"]
    if key in seen or r["year"] != "2022" or r["measureid"] != "CASTHMA" or r["datavaluetypeid"] != "CrdPrv":
        raise ValueError(f"Unexpected CDC key: {key}")
    seen.add(key)
    if key in daily and r.get("data_value") is not None:
        records.append(dict(fips=key, county=r["locationname"], state=r["stateabbr"], year=2022,
                            median_aqi=median(daily[key].values()), days_with_aqi=len(daily[key]),
                            adult_asthma_pct=float(r["data_value"]), lower_ci=float(r["low_confidence_limit"]),
                            upper_ci=float(r["high_confidence_limit"]),
                            cdc_source="https://data.cdc.gov/resource/fu4u-a9bh.json?year=2022&measureid=CASTHMA&datavaluetypeid=CrdPrv&locationid="+key))
records.sort(key=lambda r:r["fips"])
save("air", records, [EPA, CDC])
index["air"]["monitoredCount"] = len(daily)
index["air"]["estimateCount"] = len(estimates)
im, d = grid("#263638", "#35494b")
aqi = [r["median_aqi"] for r in records]
lo = min(r["lower_ci"] for r in records)-.3
hi = max(r["upper_ci"] for r in records)+.3
def cy(v):
    return 272-(v-lo)*242/(hi-lo)
for r in records:
    x = 56+(r["median_aqi"]-min(aqi))*772/max(1,max(aqi)-min(aqi))
    d.line((x,cy(r["lower_ci"]),x,cy(r["upper_ci"])), fill="#b9cbb1", width=2)
    dot(d,x,cy(r["adult_asthma_pct"]),6,"#ffb896")
cover("air", im)

payload = json.loads(source("jpl.json", JPL).read_text())
records = []
for item in payload["data"]:
    r = dict(zip(payload["fields"], item, strict=True))
    when = datetime.strptime(r["cd"], "%Y-%b-%d %H:%M")
    if when.strftime("%Y-%m") != "2022-06":
        continue
    records.append(dict(designation=r["des"], approach_tdb=when.isoformat(timespec="minutes"),
                        nominal_distance_au=r["dist"], min_distance_au=r["dist_min"],
                        max_distance_au=r["dist_max"], relative_speed_km_s=r["v_rel"], orbit_solution_id=r["orbit_id"]))
save("space", records, [JPL, "https://ssd-api.jpl.nasa.gov/doc/cad.html"])
im, d = grid("#201f36", "#39364c")
for r in records:
    when = datetime.fromisoformat(r["approach_tdb"])
    x = 34+((when.day-1)+when.hour/24+when.minute/1440)*806/30
    def distance(v):
        return max(16, 275-float(v)*4900)
    d.line((x,distance(r["min_distance_au"]),x,distance(r["max_distance_au"])), fill="#b5a3d8", width=2)
    dot(d,x,distance(r["nominal_distance_au"]),4,"#f1ba97")
cover("space", im)

# USGS caps responses at 20,000 events. Export non-overlapping calendar months
# and keep each event's revision timestamp for historical evaluations.
parts, records, seen = {}, [], set()
im, d = grid("#202b33", "#35444c")
counts = np.zeros((300, 880), dtype=int)
large = []
for m in range(1, 13):
    month = f"2022-{m:02}"
    end = f"2022-{m+1:02}-01" if m<12 else "2023-01-01"
    url = USGS + f"query?format=csv&starttime={month}-01&endtime={end}&eventtype=earthquake&orderby=time-asc"
    batch = []
    with source("comcat-"+month+".csv", url).open() as stream:
        for r in csv.DictReader(stream):
            if r["time"][:7] != month:
                continue
            if r["type"] != "earthquake" or r["id"] in seen:
                raise ValueError("Unexpected event " + r["id"])
            seen.add(r["id"])
            batch.append(dict(event_id=r["id"], origin_utc=r["time"], latitude=r["latitude"], longitude=r["longitude"],
                              depth_km=r["depth"], magnitude=r["mag"], magnitude_type=r["magType"], review_status=r["status"],
                              updated_utc=r["updated"], source="https://earthquake.usgs.gov/earthquakes/eventpage/"+r["id"]))
            x = max(0, min(879, int((float(r["longitude"])+180)*879/360)))
            y = max(0, min(299, int((90-float(r["latitude"]))*299/180)))
            counts[y,x] += 1
            if r["mag"] and float(r["mag"])>=7:
                large.append((x,y))
    if not 0 < len(batch) < 20000:
        raise ValueError("Verify ComCat pagination for " + month)
    parts[month] = dict(**write_records(OUT / ("quake-"+month+".zip"), batch), source=url)
    records.extend(batch)
save("quake", records, [parts["2022-01"]["source"],
                        "https://earthquake.usgs.gov/data/comcat/"])
index["quake"]["months"] = parts
for y,x in zip(*np.nonzero(counts)):
    n = counts[y,x]
    color = "#95c9c4" if n<4 else "#eac09a" if n<20 else "#ff8e69"
    d.point((int(x),int(y)),fill=color)
for x,y in large:
    d.ellipse((x-3,y-3,x+3,y+3),outline="#ffd0a1",width=1)
cover("quake", im)

rail = local("public/samples/rail-order-report.json")["records"]
im, d = grid("#163731", "#274a43")
values = [r["delay_seconds"]/60 for r in rail]
low, high = min(values)-4, max(values)+4
def y_delay(v):
    return 272-(v-low)*244/(high-low)
d.line((28,y_delay(0),851,y_delay(0)), fill="#b4c6b6", width=2)
for i, delay in enumerate(values):
    x = 40 + i*26.6
    top,bottom = sorted((y_delay(0), y_delay(delay)))
    d.rounded_rectangle((x,top,x+14,max(top+1,bottom)), radius=2, fill="#ffc59f" if delay>0 else "#a5d9c4")
cover("rail", im)
(ROOT / "lib" / "shop-files.json").write_text(json.dumps(index, indent=2, ensure_ascii=False)+"\n")
for key, entry in index.items():
    print(key, entry["rows"], entry["sha256"][:12])
