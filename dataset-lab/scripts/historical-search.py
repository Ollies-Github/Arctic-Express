"""Read Keenable captures as of an explicit UTC cutoff. Prints a JSON receipt."""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import sys
import urllib.error
import urllib.request

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("query")
parser.add_argument("--as-of", required=True, help="RFC 3339 timestamp including time zone")
parser.add_argument("--limit", type=int, default=5, choices=range(1, 51), metavar="1..50")
args = parser.parse_args()
try:
    cutoff = dt.datetime.fromisoformat(args.as_of.replace("Z", "+00:00"))
    if cutoff.tzinfo is None or cutoff > dt.datetime.now(dt.timezone.utc):
        raise ValueError
except ValueError:
    parser.error("Use a past timestamp with an explicit UTC offset.")
key = os.getenv("KEENABLE_API_KEY")
config = Path.home() / ".keenable/config.json"
if not key and config.is_file():
    key = json.loads(config.read_text()).get("api_key")
if not key:
    sys.exit("Time Machine requires a Keenable account with archive access.")
payload = {"query":args.query,"as_of":args.as_of,"max_results":args.limit}
request = urllib.request.Request("https://api.keenable.ai/v1/time-machine/search", data=json.dumps(payload).encode(),
                                 headers={"X-API-Key":key,"Content-Type":"application/json","User-Agent":"ArcticDatasetLab/1.0"})
try:
    with urllib.request.urlopen(request, timeout=25) as response:
        result = json.load(response)
except urllib.error.HTTPError as error:
    if error.code == 403:
        sys.exit("Keenable denied archive access (HTTP 403). No current-web results were substituted.")
    sys.exit(f"Time Machine returned HTTP {error.code}.")
records = []
for r in result["results"]:
    capture = dt.datetime.fromisoformat(r["acquired_at"].replace("Z", "+00:00"))
    if capture.tzinfo is None or capture > cutoff:
        sys.exit("Provider capture falls outside the cutoff. Export stopped.")
    records.append({k:r.get(k) for k in ("url","title","acquired_at","snippets")})
print(json.dumps({"as_of":args.as_of,"source":"Keenable Time Machine","results":records,
                  "usage":result.get("usage"),"application_model_tokens":0},indent=2))
