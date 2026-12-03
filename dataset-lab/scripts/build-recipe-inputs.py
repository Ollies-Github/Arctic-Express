"""Freeze publisher fields for the reviewable, version-1 cross-source recipes."""
import csv
import hashlib
import io
import json
import argparse
from urllib.request import Request, urlopen
import zipfile
from collections import defaultdict
from pathlib import Path
from statistics import median

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("cache", type=Path)
parser.add_argument("--download", action="store_true", help="Download missing public inputs into the cache.")
args = parser.parse_args()
cache = args.cache
urls = {
    "epa-daily.zip": "https://aqs.epa.gov/aqsweb/airdata/daily_aqi_by_county_2022.zip",
    "cdc-measures.json": "https://data.cdc.gov/resource/fu4u-a9bh.json?%24where=year%3D%272022%27%20AND%20datavaluetypeid%3D%27CrdPrv%27%20AND%20measureid%20IN%20%28%27CASTHMA%27%2C%27DIABETES%27%2C%27COPD%27%29&%24limit=15000&%24order=locationid,measureid",
    "census-2022.zip": "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2022_Gazetteer/2022_Gaz_counties_national.zip",
    "weather.tsv": "https://fmi.b2share.csc.fi/api/records/wx7z0-e3x36/files/Rovaniemi_202512.dat/content",
}
if args.download:
    cache.mkdir(parents=True, exist_ok=True)
    for name, url in urls.items():
        dest = cache / name
        if not dest.exists():
            with urlopen(Request(url, headers={"User-Agent": "ArcticDatasetLab/1.0"}), timeout=90) as response:
                dest.write_bytes(response.read())
# Inputs: simple cache filenames for the URLs in the published source manifest.
epa = defaultdict(dict)
names = {}
with zipfile.ZipFile(cache / "epa-daily.zip") as z, z.open("daily_aqi_by_county_2022.csv") as f:
    for row in csv.DictReader(io.TextIOWrapper(f)):
        fips = row["State Code"] + row["County Code"]
        if row["Date"] in epa[fips] or not row["Date"].startswith("2022-"):
            raise ValueError(f"Unexpected date for {fips}")
        epa[fips][row["Date"]] = int(row["AQI"])
        names[fips] = row["county Name"] + ", " + row["State Name"]
pollution = [[f,names[f],len(day),median(day.values()),sum(v>100 for v in day.values())] for f,day in sorted(epa.items())]
health = []
seen = set()
for r in json.loads((cache / "cdc-measures.json").read_text()):
    k = (r["locationid"],r["measureid"])
    if k in seen or r["year"]!="2022" or r["datavaluetypeid"]!="CrdPrv" or k[1] not in ("CASTHMA","DIABETES","COPD"):
        raise ValueError("Unexpected CDC record")
    seen.add(k)
    if k[0] in epa and r.get("data_value") is not None:
        health.append([*k,float(r["data_value"]),float(r["low_confidence_limit"]),float(r["high_confidence_limit"])])
weather = (cache / "weather.tsv").read_bytes()
if hashlib.md5(weather).hexdigest() != "e09e5ac0082269afe6e494cb4cc1131a":
    raise ValueError("Weather input differs from the frozen publisher release")
hourly = []
for r in csv.DictReader(io.StringIO(weather.decode("ascii")),delimiter="\t"):
    if r["Station_code"]=="69812" and float(r["MeanT"])!=-999 and int(r["N/h"])>0:
        k=r["YMDHH24"]
        hourly.append([k[:4]+"-"+k[4:6]+"-"+k[6:8]+"T"+k[8:10]+":00:00Z",float(r["MeanT"]),int(r["N/h"])])
if len(pollution) != 1004 or len(health) != 2952:
    raise ValueError("County snapshot coverage changed. Review the release before assigning a new version.")
if len({r[0] for r in hourly})!=len(hourly): raise ValueError("Duplicate weather hour")
train=json.loads((root/"public/samples/rail-order-report.json").read_text())["records"]
geo = []
with zipfile.ZipFile(cache / "census-2022.zip") as z, z.open("2022_Gaz_counties_national.txt") as f:
    for row in csv.DictReader(io.TextIOWrapper(f, encoding="latin-1"), delimiter="\t"):
        r = {k.strip():v.strip() for k,v in row.items()}
        if r["GEOID"] in epa:
            geo.append([r["GEOID"], int(r["ALAND"]), float(r["INTPTLAT"]), float(r["INTPTLONG"])])
data=dict(geo=sorted(geo),epa=pollution,cdc=sorted(health),hourly=sorted(hourly),train=[[r["id"],r["actual_utc"],r["delay_seconds"],r["source"]] for r in train])
(root/"lib/recipe-inputs-v1.json").write_text(json.dumps(data,ensure_ascii=False,separators=(",",":"))+"\n")
print({k:len(v) for k,v in data.items()})
