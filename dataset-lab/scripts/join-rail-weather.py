"""Rebuild historical train arrivals with the previous hour's urban temperature."""
import csv
import gzip
import hashlib
import io
import json
import math
from datetime import datetime
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
FMI_RECORD = "https://fmi.b2share.csc.fi/records/wx7z0-e3x36"
FMI_FILES = "https://fmi.b2share.csc.fi/api/records/wx7z0-e3x36/files/"
STATIONS = "https://rata.digitraffic.fi/api/v1/metadata/stations"

def read(url):
    request = Request(url, headers={"Accept-Encoding": "gzip", "User-Agent": "ArcticDatasetLab/1.0"})
    with urlopen(request, timeout=30) as response:
        payload = response.read()
        return gzip.decompress(payload) if response.headers.get("Content-Encoding") == "gzip" else payload

def distance_km(a, b):
    lat1, lon1, lat2, lon2 = map(math.radians, (*a, *b))
    h = math.sin((lat2-lat1)/2)**2 + math.cos(lat1)*math.cos(lat2)*math.sin((lon2-lon1)/2)**2
    return 6371 * 2 * math.asin(math.sqrt(h))

rail = json.loads((ROOT / "lib/atlas.json").read_text())["rail"]
station, = (r for r in json.loads(read(STATIONS)) if r["stationShortCode"] == "ROI" and r["countryCode"] == "FI")
station_bytes = read(FMI_FILES + "Rovaniemi_Table1.txt/content")
sensor_table = station_bytes.decode("latin-1").splitlines()[1:]
sensors = [line.split() for line in sensor_table if line.strip()]
distance, sensor = min((distance_km((station["latitude"], station["longitude"]), (float(row[2]), float(row[3]))), row[0]) for row in sensors)
weather_bytes = read(FMI_FILES + "Rovaniemi_202512.dat/content")
hourly = weather_bytes.decode("ascii")
measurements = {}
for obs in csv.DictReader(io.StringIO(hourly), delimiter="\t"):
    if obs["Station_code"] == sensor:
        key = obs["YMDHH24"]
        if key in measurements:
            raise ValueError(f"Duplicate measurement for {sensor} at {key}")
        measurements[key] = (float(obs["MeanT"]), int(obs["N/h"]))

records = []
for r in rail:
    if r["station_code"] != station["stationShortCode"] or r["station_uic"] != station["stationUICCode"]:
        raise ValueError("Unexpected arrival station")
    arrival = datetime.fromisoformat(r["actual_utc"].replace("Z", "+00:00"))
    end = arrival.replace(minute=0, second=0, microsecond=0)
    observation = measurements.get(end.strftime("%Y%m%d%H"))
    reason = "Outside December weather coverage" if end.strftime("%Y%m") != "202512" else "Observation missing"
    valid = observation and observation[0] != -999 and observation[1] > 0
    records.append({
        "serviceDate": r["id"], "actualUtc": r["actual_utc"], "delaySeconds": r["delay_seconds"],
        "trainSource": r["source"], "hourEndUtc": end.isoformat() if valid else None,
        "temperatureC": observation[0] if valid else None, "measurements": observation[1] if valid else None,
        "status": "Matched" if valid else reason
    })
output = {"sensor": sensor, "distanceKm": round(distance, 2), "weatherRecord": FMI_RECORD,
          "fileChecksum": "md5:" + hashlib.md5(weather_bytes).hexdigest(),
          "stationChecksum": "md5:" + hashlib.md5(station_bytes).hexdigest(),
          "weatherSource": FMI_FILES + "Rovaniemi_202512.dat/content", "stationSource": STATIONS,
          "sensorTable": FMI_FILES + "Rovaniemi_Table1.txt/content", "rows": records}
(ROOT / "lib/rail-weather.json").write_text(json.dumps(output, indent=2) + "\n")
print(f"{sum(r['status']=='Matched' for r in records)} of {len(records)} arrivals matched to sensor {sensor} at {distance:.2f} km.")
