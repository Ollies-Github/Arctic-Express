"""Local dataset workbench. Start with python3 explorer/server.py."""

import datetime as dt
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import sqlite3
import threading
import time
import subprocess
import urllib.error
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from prepare_counties import QUERY as COUNTY_SOURCE
from retinal_evidence import PUBLISHER as IDRID, retinal_facts
from release_watch import compare as compare_release
from record_evidence import SUPPORTED as RECORD_CHECKS, check_record

ROOT = Path(__file__).resolve().parent
PORT = int(os.getenv("EXPLORER_PORT", "8731"))
DB = Path(
    os.getenv(
        "EXPLORER_DB",
        str(
            Path.home()
            / "Library/Application Support/Arctic Dataset Explorer/orders.sqlite3"
        ),
    )
)
TOPICS = {
    "rail": (
        "Fintraffic historical train timetables observed arrivals station directory",
        "digitraffic.fi",
    ),
    "fmri": (
        "Haxby visual object recognition OpenNeuro ds000105 BOLD stimulus events",
        "openneuro.org",
    ),
    "county": (
        "CDC PLACES 2024 Alabama county adult current asthma 2022 crude prevalence",
        "data.cdc.gov",
    ),
    "coast": (
        "NOAA water levels The Battery New York station 8518750",
        "tidesandcurrents.noaa.gov",
    ),
    "mri": ("ON-Harmony Achieva scanner software version T1 MRI", "openneuro.org"),
    "retina": (
        "IDRiD diabetic retinopathy segmentation grading labels access",
        "idrid.grand-challenge.org",
    ),
    "ecg": ("PTB-XL ECG SCP code AFIB patient folds 1.0.3", "physionet.org"),
    "wind": ("USWTDB eia_id wind turbine database plant capacity", "energy.usgs.gov"),
}


def credential(name):
    if os.getenv(name):
        return os.environ[name]
    try:
        proc = subprocess.run(["apikey", "get", name], capture_output=True, timeout=4)
        return proc.stdout.decode().strip() if proc.returncode == 0 else ""
    except (OSError, subprocess.TimeoutExpired):
        return ""


def request_json(url, headers, body=None):
    data = json.dumps(body).encode() if body is not None else None
    with urllib.request.urlopen(
        urllib.request.Request(url, data=data, headers={"User-Agent": "ArcticDatasetLab/1.0", **headers}), timeout=28
    ) as response:
        return json.load(response)


def evidence(topic, release=None):
    query, domain = TOPICS[topic]

    def run(args):
        result = subprocess.run(
            ["keenable", *args, "--json"], capture_output=True, check=True, timeout=35
        )
        return json.loads(result.stdout)

    search = run(["search", query, "--site", domain, "--max-results", "3"])
    hits = search["results"]
    hits = [
        h
        for h in hits
        if urllib.parse.urlsplit(h["url"]).scheme == "https"
        and (urllib.parse.urlsplit(h["url"]).hostname or "").removeprefix("www.")
        == domain
    ]
    pinned = {
        "rail": "https://www.digitraffic.fi/en/railway-traffic/",
        "fmri": "https://openneuro.org/datasets/ds000105/versions/3.0.0",
        "county": COUNTY_SOURCE,
        "coast": "https://tidesandcurrents.noaa.gov/stationhome.html?id=8518750",
        "mri": "https://openneuro.org/datasets/ds004712/versions/2.0.1",
        "retina": IDRID,
        "ecg": "https://physionet.org/content/ptb-xl/1.0.3/",
        "wind": "https://energy.usgs.gov/uswtdb/api-doc",
    }[topic]
    if topic == "mri" and release in {"1.0.2", "2.0.0", "2.0.1"}:
        pinned = f"https://openneuro.org/datasets/ds004712/versions/{release}"
    # A search can return a different MRI study on the same publisher's domain.
    # Only the pinned collection can refresh evidence for its manifest.
    target = next(
        (h["url"] for h in hits if h["url"].rstrip("/") == pinned.rstrip("/")), pinned
    )
    max_chars = "18000" if topic == "retina" else "900"
    page = run(["fetch", target, "--max-chars", max_chars, "--max-age-hours", "0"])
    if not page.get("content"):
        raise ValueError("The publisher page could not be fetched.")
    return {
        "title": page.get("title") or query,
        "url": target,
        "search_candidates": len(hits),
        "usage": {
            "model_input_tokens": 0,
            "model_output_tokens": 0,
            "keenable_calls": [
                {"operation": operation, "sku": usage.get("sku"), "cost": usage.get("cost"), "paid": usage.get("paid")}
                for operation, response in (("search", search), ("fetch", page))
                for usage in [response.get("usage") or {}]
            ],
        },
        "excerpt": page["content"][:900],
        **(
            {
                "criteria": retinal_facts(
                    page["content"],
                    current=not page.get("stale") and not page.get("truncated"),
                )
            }
            if topic == "retina"
            else {}
        ),
        "retrieved": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
    }


def discover(prompt):
    query = (
        "Public research dataset, primary repository and data dictionary: "
        + prompt[:480]
    )
    run = subprocess.run(
        [
            "keenable",
            "search",
            "--mode",
            "realtime",
            "--max-results",
            "5",
            "--snippet-max-length",
            "300",
            "--json",
            "--",
            query,
        ],
        capture_output=True,
        check=True,
        timeout=30,
    )
    hits = json.loads(run.stdout).get("results", [])
    return {
        "results": [
            {
                "title": r.get("title", "Dataset source"),
                "url": r["url"],
                "excerpt": r.get("snippet", ""),
            }
            for r in hits
            if r["url"].startswith("https://")
        ]
    }


# Standard Messages API list rates, USD per million tokens, checked 2026-12-03.
# https://platform.claude.com/docs/en/about-claude/pricing
CHAT_MODELS = {
    "claude-haiku-5-5": (0.10, 0.50),
    "claude-opus-5-5": (4, 20),
}


def usage_receipt(response):
    model = response.get("model", "")
    usage = response.get("usage") or {}
    inputs, outputs = usage.get("input_tokens"), usage.get("output_tokens")
    cache_read = usage.get("cache_read_input_tokens", 0)
    cache_write = usage.get("cache_creation_input_tokens", 0)
    rates = CHAT_MODELS.get(model)
    if model == "claude-haiku-5-5" and isinstance(inputs, int) and inputs > 100_000:
        rates = (0.50, 2.50)
    estimated = None
    if (
        rates
        and type(inputs) is int
        and type(outputs) is int
        and not cache_read
        and not cache_write
        and usage.get("service_tier", "standard") == "standard"
    ):
        estimated = (inputs * rates[0] + outputs * rates[1]) / 1_000_000
    return {
        "model": model,
        "input_tokens": inputs,
        "output_tokens": outputs,
        "cache_read_tokens": cache_read,
        "cache_write_tokens": cache_write,
        "estimated_usd": estimated,
        "rate_date": "2026-12-03",
    }


def parse_brief(prompt, model="claude-haiku-5-5", context=None):
    key = credential("ANTHROPIC_API_KEY")
    if not key:
        raise ValueError(
            "Anthropic access is unavailable. Use the collection and filter controls."
        )
    headers = {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
    }
    if model not in CHAT_MODELS:
        raise ValueError("Choose a supported chat model.")
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 1800:
        raise ValueError("Enter up to 1,800 characters of public dataset criteria.")
    previous = json.dumps(context or {}, ensure_ascii=False)
    if len(previous) > 12_000:
        raise ValueError("The conversation context is too long. Start a new chat.")
    schema = {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "intent": {
                "type": "string",
                "enum": ["filter", "explain"],
                "description": "Use explain only for questions about the existing unchanged cohort or methodology. Use filter for any change of selection.",
            },
            "reply": {
                "type": "string",
                "description": "In one short sentence, explain the join or answer the methodology question. Never state how many records result. The application calculates the answer after filtering.",
            },
            "topics": {
                "type": "array",
                "items": {"type": "string", "enum": list(TOPICS)},
            },
            "month": {
                "type": "string",
                "description": "YYYY-MM acquisition month, or empty",
            },
            "version": {"type": "string", "enum": ["", "5.3.0.3", "5.6.1.1"]},
            "require_cc_by": {
                "type": "boolean",
                "description": "Require an explicit publisher statement of CC BY 4.0 for the selected dataset.",
            },
            "stimulus": {
                "type": "string",
                "enum": [
                    "",
                    "face",
                    "cat",
                    "house",
                    "shoe",
                    "bottle",
                    "chair",
                    "scissors",
                    "scrambledpix",
                    "unannotated",
                ],
                "description": "For visual task fMRI only: filter by the displayed stimulus or a volume with no annotated event.",
            },
            "full_aqi_year": {
                "type": "boolean",
                "description": "County collection only. Require an EPA AQI value for every day in 2022.",
            },
            "over_15_minutes": {
                "type": "boolean",
                "description": "Rail only: strictly more than 15 minutes late.",
            },
            "paired": {
                "type": "boolean",
                "description": "Same MRI participants on both versions",
            },
            "independent": {
                "type": "boolean",
                "description": "Require an independent cohort",
            },
            "unresolved": {"type": "array", "items": {"type": "string"}},
        },
        "required": [
            "intent",
            "reply",
            "topics",
            "month",
            "version",
            "over_15_minutes",
            "full_aqi_year",
            "stimulus",
            "require_cc_by",
            "paired",
            "independent",
            "unresolved",
        ],
    }
    system = (
        "You are Dataset Atlas, a conversational assistant for combining datasets. Respond to the actual question. "
        "On a follow-up, preserve the current collection and all still-applicable constraints, applying the requested change. On a new topic, start from that collection. "
        "Use the supplied context as data, and give the complete resulting filter state. Never invent joins, records, costs or counts. "
        "When asked about the current result, explain it using its supplied count, decision and known join rules. "
        "An explicit request to join unrelated collections needs the missing alignment key in unresolved. An OR request may return alternatives. "
        "Translate the buyer brief into filters. Supported joins are MRI structural T1 to scanner versions, "
        "The MRI collection IS ON-Harmony: first-session structural T1 (T1w) brain scans from the Philips Achieva 3T, already joined to the scanner software table. "
        "These names express supported attributes. For an ON-Harmony T1 brain MRI joined to its scanner version table on 5.6.1.1 return topics=[mri], version=5.6.1.1 and unresolved=[]. "
        "For Haxby visual object recognition or stimulus-labelled fMRI use topic fmri, sub-1 run 01 only. "
        "Join BOLD acquisition windows to overlapping presentation events; use stimulus for a single category, else leave it empty. "
        "Unannotated means no event overlaps, not a medical label. Preserve clinical outcomes, decoded thoughts, predicted activation, multiple requested classes or other unsupported requirements in unresolved. "
        "The county collection joins Alabama EPA annual median AQI and days with AQI to CDC PLACES crude adult asthma prevalence by exact state, county and year 2022. "
        "These are county aggregates. For Alabama counties in 2022 leave month empty. Use full_aqi_year only to require all 365 days with AQI. "
        "Mark other regions, single named counties, age-adjusted estimates, individual exposure and causal claims unresolved. "
        "The rail collection covers train 265 departing in December 2025, Rovaniemi commercial arrivals joined to the station directory; the observed arrival may be on the next UTC day. "
        "For that fixed departure period leave month empty. Use month only for requests explicitly restricting the month of observed arrivals. Set over_15_minutes for strictly more than 15 minutes late. Preserve other delay thresholds in unresolved. Other supported joins are "
        "IDRiD diabetic retinopathy (DR) photographs to their DR severity grades and segmentation task images, ECG AFIB labels to fold 10 waveforms, turbines to plant registry, and June 1 2022 observed water levels at The Battery to six-minute tide predictions. "
        "For example, labelled DR photos acquired in June 2022 combined with severity grades has topics=[retina], month=2022-06, unresolved=[]. DR is the dataset domain, and its DR severity grades ARE supported. A request for tumour masks in MRI is unsupported. "
        "Set require_cc_by for explicit CC BY 4.0 requirements. The app verifies the current IDRiD publisher statement. Other licensing, specific commercial uses, or consent requirements remain unresolved. "
        "Preserve every unsupported restriction in unresolved, including unspecified X, disease labels for MRI, "
        "publication dates, exact days, ranges or years without month, other join targets, and ambiguous requests. "
        "Multiple modalities may be alternatives. Never imply subjects in separate datasets can be linked."
    )
    res = request_json(
        "https://api.anthropic.com/v1/messages",
        headers,
        {
            "model": model,
            "max_tokens": 2048,
            "system": system,
            "messages": [
                {
                    "role": "user",
                    "content": json.dumps(
                        {"workspace": json.loads(previous), "question": prompt},
                        ensure_ascii=False,
                    ),
                }
            ],
            "output_config": {"format": {"type": "json_schema", "schema": schema}},
        },
    )
    if res.get("stop_reason") != "end_turn":
        return {
            "topics": [],
            "reply": "The model stopped before it finished interpreting the question. Try a shorter request.",
            "usage": usage_receipt(res),
        }
    filters = json.loads(next(b["text"] for b in res["content"] if b["type"] == "text"))
    return {**filters, "usage": usage_receipt(res)}


def connect():
    DB.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB, timeout=10)
    conn.execute(
        "CREATE TABLE IF NOT EXISTS reports (token TEXT PRIMARY KEY, brief TEXT NOT NULL, checkout TEXT UNIQUE, order_id TEXT UNIQUE, paid INTEGER DEFAULT 0)"
    )
    conn.execute(
        "CREATE TABLE IF NOT EXISTS jobs (token TEXT PRIMARY KEY, attempts INTEGER DEFAULT 0, available INTEGER DEFAULT 0, report TEXT)"
    )
    return conn


wake_worker = threading.Event()


def run_one_job():
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(
            "SELECT jobs.token,reports.brief FROM jobs JOIN reports USING(token) WHERE report IS NULL AND attempts<3 AND available<=? ORDER BY available LIMIT 1",
            (time.time(),),
        ).fetchone()
        if row is None:
            return False
        token, raw_brief = row
        db.execute(
            "UPDATE jobs SET attempts=attempts+1,available=? WHERE token=?",
            (time.time() + 180, token),
        )
    brief = json.loads(raw_brief)
    try:
        publisher = evidence(brief["collection"], brief.get("source_version"))
        if brief.get("requirements", {}).get("require_cc_by") and not any(
            fact["field"] == "Stated usage terms" and fact["status"] == "Documented"
            for fact in publisher.get("criteria", [])
        ):
            brief["records"] = []
            brief["decision"] = (
                "Needs confirmation: current publisher evidence could not confirm the requested CC BY 4.0 terms."
            )
        result = {
            "manifest": brief,
            "publisher_check": publisher,
            "coverage": {
                "matching_rows": len(brief["records"]),
                "basis": "Selected record manifest",
                "decision": brief.get("decision"),
                "follow_up": brief.get("vendor_questions", []),
            },
        }
        if brief["collection"] in RECORD_CHECKS and brief["records"]:
            result["sample_check"] = check_record(
                brief["collection"],
                brief["records"][0]["id"],
                brief.get("source_version"),
            )
        with connect() as db:
            db.execute(
                "UPDATE jobs SET report=? WHERE token=? AND report IS NULL",
                (json.dumps(result), token),
            )
    except (ValueError, KeyError, OSError, subprocess.SubprocessError):
        pass  # The persisted lease permits bounded retries after a provider failure.
    return True


def work_loop():
    while True:
        while run_one_job():
            pass
        wake_worker.wait(60)
        wake_worker.clear()


def create_checkout(brief):
    if brief.get("collection") not in TOPICS or not isinstance(
        brief.get("records"), list
    ):
        raise ValueError("Select a collection before ordering a report.")
    key = credential("CREEM_TEST_API_KEY")
    product = os.getenv("CREEM_TEST_PRODUCT_ID", "prod_6VPE92tUr4wK5DZ4rbW73I")
    if not key:
        return {
            "preview": True,
            "url": "https://www.creem.io/test/payment/prod_6VPE92tUr4wK5DZ4rbW73I",
        }
    catalog = json.loads((ROOT / "public/catalog.json").read_text())
    indexed = {row["id"]: row for row in catalog["records"][brief["collection"]]}
    ids = [row["id"] if isinstance(row, dict) else row for row in brief["records"]]
    if not all(isinstance(item, str) and item in indexed for item in ids) or len(
        set(ids)
    ) != len(ids):
        raise ValueError("Selected records do not match the saved catalog.")
    brief["records"] = [indexed[item] for item in ids]
    brief.pop("sample_check", None)  # The worker fetches an independent receipt.
    token = secrets.token_urlsafe(24)
    with connect() as db:
        db.execute(
            "INSERT INTO reports(token,brief) VALUES (?,?)", (token, json.dumps(brief))
        )
    checkout = request_json(
        "https://test-api.creem.io/v1/checkouts",
        {"x-api-key": key, "Content-Type": "application/json"},
        {
            "product_id": product,
            "request_id": token,
            "success_url": f"http://localhost:{PORT}/?report={token}",
            "metadata": {"report_token": token},
        },
    )
    url = checkout.get("checkout_url", "")
    u = urllib.parse.urlsplit(url)
    if (
        u.scheme != "https"
        or not (u.hostname or "").endswith(".creem.io")
        and u.hostname != "creem.io"
    ):
        raise ValueError("Creem returned an unexpected checkout address.")
    with connect() as db:
        db.execute(
            "UPDATE reports SET checkout=? WHERE token=?", (checkout["id"], token)
        )
    return {"url": url}


def fulfill(checkout):
    token = checkout.get("request_id") or checkout.get("metadata", {}).get(
        "report_token"
    )
    order = checkout.get("order") or {}
    if (
        not token
        or checkout.get("status") != "completed"
        or not order.get("id")
        or order.get("status") != "paid"
    ):
        return False
    with connect() as db:
        # The scoped checkout was created for one product. Repeated deliveries reuse the same report.
        cursor = db.execute(
            "UPDATE reports SET paid=1,order_id=? WHERE token=? AND checkout=? AND paid=0",
            (order["id"], token, checkout["id"]),
        )
        created = bool(cursor.rowcount)
        if created:
            db.execute("INSERT OR IGNORE INTO jobs(token) VALUES (?)", (token,))
    if created:
        wake_worker.set()
    return created


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT / "public"), **kwargs)

    def log_message(self, fmt, *args):
        pass

    def reply(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/api/report/"):
            token = self.path.rsplit("/", 1)[1]
            with connect() as db:
                row = db.execute(
                    "SELECT brief,checkout,paid FROM reports WHERE token=?", (token,)
                ).fetchone()
            if not row:
                return self.reply(404, {"error": "Unknown report."})
            try:
                expired = False
                if not row[2] and row[1]:
                    checkout = request_json(
                        "https://test-api.creem.io/v1/checkouts?"
                        + urllib.parse.urlencode({"checkout_id": row[1]}),
                        {"x-api-key": credential("CREEM_TEST_API_KEY")},
                    )
                    expired = checkout.get("status") == "expired"
                    fulfill(checkout)
                with connect() as db:
                    paid = db.execute(
                        "SELECT paid FROM reports WHERE token=?", (token,)
                    ).fetchone()[0]
                    job = (
                        db.execute(
                            "SELECT report,attempts,available FROM jobs WHERE token=?",
                            (token,),
                        ).fetchone()
                        if paid
                        else None
                    )
                report = json.loads(job[0]) if job and job[0] else None
                exhausted = job and job[1] >= 3 and job[2] < time.time()
                return self.reply(
                    200,
                    {
                        "paid": bool(paid),
                        "report": report,
                        "status": "ready"
                        if report
                        else "source unavailable"
                        if exhausted
                        else "checking publisher"
                        if paid
                        else "expired"
                        if expired
                        else "awaiting payment",
                    },
                )
            except Exception:
                return self.reply(
                    502,
                    {
                        "error": "Payment verification is unavailable. Retry from this report link."
                    },
                )
        return super().do_GET()

    def do_POST(self):
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if not 0 < n <= 65536:
                return self.reply(413, {"error": "Request size is outside the limit."})
            raw = self.rfile.read(n)
            if self.path == "/api/webhook":
                secret = credential("CREEM_TEST_WEBHOOK_SECRET")
                if not secret or not hmac.compare_digest(
                    self.headers.get("creem-signature", ""),
                    hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest(),
                ):
                    return self.reply(403, {"error": "Invalid signature."})
                event = json.loads(raw)
                changed = event.get("eventType") == "checkout.completed" and fulfill(
                    event["object"]
                )
                return self.reply(200, {"created": bool(changed)})
            origin = self.headers.get("Origin")
            if origin and origin not in {
                f"http://127.0.0.1:{PORT}",
                f"http://localhost:{PORT}",
            }:
                return self.reply(403, {"error": "Use the local workbench."})
            if self.headers.get_content_type() != "application/json":
                return self.reply(415, {"error": "JSON required."})
            args = json.loads(raw)
            if self.path == "/api/releases":
                return self.reply(
                    200, compare_release(args["baseline"], args.get("software", ""))
                )
            if self.path == "/api/discover":
                return self.reply(200, discover(str(args["brief"])))
            if self.path == "/api/record-evidence":
                return self.reply(
                    200, check_record(args["topic"], args["id"], args.get("release"))
                )
            if self.path == "/api/evidence":
                return self.reply(200, evidence(args["topic"], args.get("release")))
            if self.path == "/api/interpret":
                return self.reply(
                    200,
                    parse_brief(
                        args["brief"],
                        args.get("model", "claude-haiku-5-5"),
                        args.get("context"),
                    ),
                )
            if self.path == "/api/checkout":
                return self.reply(200, create_checkout(args))
            return self.reply(404, {"error": "Unknown action."})
        except (ValueError, KeyError) as err:
            return self.reply(400, {"error": str(err)[:160]})
        except Exception:
            return self.reply(
                502,
                {
                    "error": "The provider could not complete this request. Your local filters still work."
                },
            )


if __name__ == "__main__":
    threading.Thread(target=work_loop, daemon=True).start()
    print(f"Dataset Atlas at http://127.0.0.1:{PORT}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
