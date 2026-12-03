"""Run the local dataset workspace."""

import argparse
import io
import json
import re
import uuid
import zipfile
from datetime import datetime, timezone
from html import escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from shutil import copyfileobj
from string import Template
from threading import Lock
from urllib.parse import urlsplit

import creem_billing
import dataset_shop
import launch_study
from build_workflow import saved_workflow, save_workflow, step, workflow_steps
from dataset_builder import BuildError, MAX_ROWS, OUTPUTS, ROOT, build

creem_billing.load_dotenv()

ACTIVE_BUILD = Lock()
SESSIONS_LOCK = Lock()
ASSETS = {
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/front-page.css": ("front-page.css", "text/css; charset=utf-8"),
    "/front-page.js": ("front-page.js", "text/javascript; charset=utf-8"),
    "/mcp-architecture": ("../dataset-lab/public/mcp-architecture.html", "text/html; charset=utf-8"),
    "/mcp-architecture.css": ("../dataset-lab/public/mcp-architecture.css", "text/css; charset=utf-8"),
    "/tide-print.mjs": ("tide-print.mjs", "text/javascript; charset=utf-8"),
    "/tide-print.webp": ("tide-print.webp", "image/webp"),
    "/tide-sample.json": ("tide-sample.json", "application/json"),
    "/fonts/geist.woff2": ("../dataset-lab/public/fonts/geist.woff2", "font/woff2"),
    "/fonts/geist-mono.woff2": ("../dataset-lab/public/fonts/geist-mono.woff2", "font/woff2"),
    "/samples/brain-slice.png": ("../dataset-lab/public/example-volume.png", "image/png"),
    "/build-tree.js": ("build-tree.js", "text/javascript; charset=utf-8"),
    "/shop.js": ("shop.js", "text/javascript; charset=utf-8"),
}


def _sessions_file():
    return OUTPUTS / ".sessions.json"


def mcp_skill_text():
    skill_file = ROOT / "dataset-lab" / "lib" / "arctic-agent-skill.json"
    return "\n".join(json.loads(skill_file.read_text(encoding="utf-8")))


def _load_sessions_unlocked() -> dict:
    file = _sessions_file()
    if not file.is_file():
        return {}
    try:
        data = json.loads(file.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _save_sessions_unlocked(sessions: dict) -> None:
    OUTPUTS.mkdir(exist_ok=True)
    target = _sessions_file()
    tmp = target.with_name(f".sessions.{uuid.uuid4().hex[:8]}.tmp")
    tmp.write_text(json.dumps(sessions, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(target)


def _enrich_session(session: dict) -> dict:
    out = dict(session)
    build_id = out.get("build_id")
    if build_id and re.fullmatch(r"\d{8}-[a-f0-9]{12}", str(build_id)):
        manifest_path = OUTPUTS / build_id / "manifest.json"
        if manifest_path.is_file():
            try:
                manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
                out["rows"] = int(manifest.get("rows", 0))
                out["download_filename"] = manifest.get("download_filename")
                out["unlocked"] = creem_billing.is_build_paid(build_id)
            except (OSError, ValueError):
                pass
    return out


def _build_summary_from_manifest(manifest: dict) -> dict:
    build_id = manifest["id"]
    download_filename = manifest.get("download_filename") or "dataset.jsonl"
    return {
        "id": build_id,
        "brief": manifest.get("brief") or manifest.get("message") or "",
        "rows": int(manifest.get("rows", 0)),
        "requested_rows": int(manifest.get("requested_rows", manifest.get("rows", 0))),
        "created_at": manifest.get("created_at") or "",
        "row_type": manifest.get("row_type") or "records",
        "download_filename": download_filename,
        "has_images": download_filename == "dataset.zip",
        "sources_count": len(manifest.get("sources") or []),
        "estimated_api_cost_usd": manifest.get("estimated_api_cost_usd"),
        "unlocked": creem_billing.is_build_paid(build_id),
    }


def list_builds(limit: int = 80) -> list[dict]:
    manifests = sorted(OUTPUTS.glob("20*/manifest.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    builds = []
    for path in manifests[:limit]:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("id") and (path.with_name("dataset.jsonl")).is_file():
                builds.append(_build_summary_from_manifest(data))
        except (OSError, ValueError):
            continue
    return builds


def _seed_sessions_from_builds_unlocked() -> dict:
    """One-time bootstrap: when .sessions.json does not exist yet, seed recent builds as sessions."""
    seeded = {}
    for build in list_builds(limit=15):
        brief = build["brief"] or build["id"]
        sid = f"build-{build['id'][-12:]}"
        rows = build["rows"]
        status_note = f"Compiled {rows:,} rows."
        seeded[sid] = {
            "id": sid,
            "title": " ".join(brief.split())[:140],
            "messages": [
                {"role": "request", "text": brief},
                {"role": "response", "text": status_note},
            ],
            "build_id": build["id"],
            "activity": status_note,
            "status": "Complete",
            "created_at": build["created_at"],
            "updated_at": build["created_at"],
        }
    if seeded:
        _save_sessions_unlocked(seeded)
    return seeded


def list_sessions() -> list[dict]:
    with SESSIONS_LOCK:
        if not _sessions_file().is_file():
            sessions = _seed_sessions_from_builds_unlocked()
        else:
            sessions = _load_sessions_unlocked()
    enriched = [_enrich_session(s) for s in sessions.values() if isinstance(s, dict)]
    enriched.sort(key=lambda s: s.get("updated_at") or s.get("created_at") or "", reverse=True)
    return enriched[:50]


def upsert_session(payload: dict) -> dict:
    raw_id = payload.get("id")
    if raw_id is not None:
        if not isinstance(raw_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{8,64}", raw_id):
            raise ValueError("Invalid session id.")
        session_id = raw_id
    else:
        session_id = uuid.uuid4().hex[:12]

    raw_build_id = payload.get("build_id")
    if raw_build_id is not None and not re.fullmatch(r"\d{8}-[a-f0-9]{12}", str(raw_build_id)):
        raise ValueError("Invalid build id.")
    build_id = str(raw_build_id) if raw_build_id else None

    raw_messages = payload.get("messages")
    messages = []
    if isinstance(raw_messages, list):
        for item in raw_messages[-40:]:
            if isinstance(item, dict) and item.get("role") in {"request", "response"} and isinstance(item.get("text"), str):
                messages.append({"role": item["role"], "text": item["text"][:4000]})

    raw_title = payload.get("title")
    title = str(raw_title).strip()[:140] if isinstance(raw_title, str) and raw_title.strip() else ""
    if not title:
        first_req = next((m["text"] for m in messages if m["role"] == "request"), "")
        title = " ".join(first_req.split())[:140] or "Untitled session"

    activity_text = str(payload.get("activity") or "").strip()[:300]
    status_text = str(payload.get("status") or "Ready").strip()[:40]
    now = datetime.now(timezone.utc).isoformat()

    with SESSIONS_LOCK:
        sessions = _load_sessions_unlocked()
        existing = sessions.get(session_id) if isinstance(sessions.get(session_id), dict) else {}
        record = {
            "id": session_id,
            "title": existing.get("title") or title,
            "messages": messages,
            "build_id": build_id or existing.get("build_id"),
            "activity": activity_text or existing.get("activity") or "",
            "status": status_text or existing.get("status") or "Ready",
            "created_at": existing.get("created_at") or now,
            "updated_at": now,
        }
        if isinstance(raw_title, str) and raw_title.strip():
            record["title"] = title
        sessions[session_id] = record
        # Keep the 60 most recent sessions cleanly bounded.
        if len(sessions) > 60:
            ordered = sorted(sessions.items(), key=lambda kv: kv[1].get("updated_at", ""), reverse=True)[:60]
            sessions = dict(ordered)
        _save_sessions_unlocked(sessions)
    return _enrich_session(record)


def delete_session(session_id: str) -> bool:
    with SESSIONS_LOCK:
        sessions = _load_sessions_unlocked()
        if session_id not in sessions:
            return False
        del sessions[session_id]
        _save_sessions_unlocked(sessions)
    return True


class Workspace(BaseHTTPRequestHandler):
    def send_file(self, file, content_type, *, attachment=False):
        if not file.is_file():
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(file.stat().st_size))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        if attachment:
            self.send_header("Content-Disposition", f'attachment; filename="{file.name}"')
        self.end_headers()
        with file.open("rb") as stream:
            copyfileobj(stream, self.wfile)

    def send_json(self, status_code, data):
        payload = json.dumps(data).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path in {"/integrations", "/integrations/"}:
            self.send_response(302)
            self.send_header("Location", "/console?connect=mcp")
            self.end_headers()
            return
        if path == "/integrations/SKILL.md":
            body = mcp_skill_text().encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/markdown; charset=utf-8")
            self.send_header("Content-Disposition", 'attachment; filename="SKILL.md"')
            self.send_header("Content-Length", str(len(body)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)
            return
        if path in {"/", "/console", "/console/"}:
            web = ROOT / "web"
            template = Template((web / "launch-plate.html").read_text(encoding="utf-8"))
            plate = template.substitute(launch_study.cover_fields())
            page = (web / ("home.html" if path == "/" else "index.html")).read_text(encoding="utf-8")
            if path != "/":
                page = page.replace("<!-- mcp-skill -->", escape(mcp_skill_text(), quote=False))
            body = page.replace("<!-- launch-plate -->", plate).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)
            return
        if path in ASSETS:
            filename, media_type = ASSETS[path]
            self.send_file(ROOT / "web" / filename, media_type)
            return
        if path == "/sessions":
            self.send_json(200, {"sessions": list_sessions()})
            return
        if path == "/builds":
            self.send_json(200, {"builds": list_builds()})
            return
        if path == "/creem/status":
            self.send_json(
                200,
                {
                    "configured": creem_billing.is_configured(),
                    "mode": "test" if "test-api" in creem_billing.api_base() else "live",
                    "product_id": creem_billing.product_id() or None,
                },
            )
            return
        if path == "/shop/catalog":
            self.send_json(200, dataset_shop.shop_info())
            return
        order_match = re.fullmatch(r"/creem/order/([A-Za-z0-9_-]{8,80})", path)
        if order_match:
            try:
                order = creem_billing.verify_order(order_match[1])
                self.send_json(200, order)
            except creem_billing.CreemError as error:
                code = 404 if "Unknown" in str(error) else 502
                self.send_json(code, {"error": str(error)})
            return
        build_match = re.fullmatch(r"/builds/(\d{8}-[a-f0-9]{12})", path)
        if path == "/latest-build" or build_match:
            if build_match:
                latest = OUTPUTS / build_match[1] / "manifest.json"
                if not latest.is_file():
                    self.send_error(404)
                    return
            else:
                latest = max(OUTPUTS.glob("20*/manifest.json"), key=lambda file: file.stat().st_mtime, default=None)
            summary = None
            if latest:
                data = json.loads(latest.read_text(encoding="utf-8"))
                build_id = data["id"]
                total_rows = int(data.get("rows", 0))
                creem_receipt = creem_billing.sync_pending_build_order(build_id)
                unlocked = bool(creem_receipt and creem_receipt.get("paid"))
                quote = creem_billing.quote_for_build(build_id, data)
                preview_cap = 30 if unlocked else creem_billing.free_preview_limit(total_rows)
                with latest.with_name("dataset.jsonl").open(encoding="utf-8") as file:
                    receipt = {key: data[key] for key in ("keenable_usage", "claude_calls", "claude_usage", "estimated_api_costs_usd") if key in data}
                    preview_rows = [json.loads(line) for _, line in zip(range(preview_cap), file)]
                    summary = {
                        **receipt,
                        "id": build_id,
                        "brief": data.get("brief") or data.get("message") or "",
                        "rows": total_rows,
                        "requested_rows": int(data.get("requested_rows") or total_rows),
                        "rejected_rows": data.get("rejected_rows"),
                        "missing_field_counts": data.get("missing_field_counts", {}),
                        "sources_seen": data.get("sources_seen"),
                        "unstructured_lines_parsed": data.get("unstructured_lines_parsed"),
                        "daily_observations": data.get("daily_observations"),
                        "analysis_note": data.get("analysis_note") or (
                            data.get("orchestrator_summary") if total_rows < int(data.get("requested_rows") or total_rows)
                            else None
                        ),
                        "created_at": data.get("created_at"),
                        "stop_reason": data.get("stop_reason"),
                        "download_filename": data.get("download_filename"),
                        "enriched_rows": data.get("enriched_rows", 0),
                        "model_plan": data.get("model_plan"),
                        "sources": (data.get("sources") or [])[:30],
                        "unlocked": unlocked,
                        "preview_limit": preview_cap,
                        "locked_rows": 0 if unlocked else max(0, total_rows - len(preview_rows)),
                        "creem_receipt": creem_receipt,
                        "checkout_quote": quote,
                        "subscription_quote": creem_billing.subscription_quote(quote),
                        "test_subscription": creem_billing.get_test_subscription(build_id),
                        "workflow": saved_workflow(latest.parent),
                        "preview": preview_rows,
                    }
            self.send_json(200, summary)
            return
        match = re.fullmatch(r"/download/(\d{8}-[a-f0-9]{12})/(dataset\.jsonl|preview\.jsonl|preview\.zip|manifest\.json|dataset\.zip|creem_receipt\.json)", path)
        if match:
            run_id, filename = match.groups()
            if filename in {"dataset.jsonl", "dataset.zip"} and not creem_billing.is_build_paid(run_id):
                self.send_json(402, {"error": "Complete Creem checkout to unlock and download the full dataset."})
                return
            if filename in {"preview.jsonl", "preview.zip"}:
                source_file = OUTPUTS / run_id / "dataset.jsonl"
                manifest_file = OUTPUTS / run_id / "manifest.json"
                if not source_file.is_file() or not manifest_file.is_file():
                    self.send_error(404)
                    return
                total_rows = int(json.loads(manifest_file.read_text(encoding="utf-8")).get("rows", 0))
                cap = creem_billing.free_preview_limit(total_rows)
                with source_file.open(encoding="utf-8") as handle:
                    sample_lines = [line for _, line in zip(range(cap), handle)]
                sample_bytes = "".join(sample_lines).encode("utf-8")
                if filename == "preview.jsonl":
                    self.send_response(200)
                    self.send_header("Content-Type", "application/x-ndjson")
                    self.send_header("Content-Length", str(len(sample_bytes)))
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("Content-Disposition", 'attachment; filename="preview.jsonl"')
                    self.end_headers()
                    self.wfile.write(sample_bytes)
                    return
                buffer = io.BytesIO()
                images_root = (OUTPUTS / run_id / "images").resolve()
                with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                    archive.writestr("preview.jsonl", sample_bytes)
                    for line in sample_lines:
                        try:
                            row_obj = json.loads(line)
                        except ValueError:
                            continue
                        rel_img = row_obj.get("image")
                        if isinstance(rel_img, str) and rel_img.startswith("images/"):
                            candidate = (OUTPUTS / run_id / rel_img).resolve()
                            if candidate.parent == images_root and candidate.is_file():
                                archive.write(candidate, rel_img)
                zip_bytes = buffer.getvalue()
                self.send_response(200)
                self.send_header("Content-Type", "application/zip")
                self.send_header("Content-Length", str(len(zip_bytes)))
                self.send_header("X-Content-Type-Options", "nosniff")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Disposition", 'attachment; filename="preview.zip"')
                self.end_headers()
                self.wfile.write(zip_bytes)
                return
            content_type = {
                "dataset.jsonl": "application/x-ndjson",
                "manifest.json": "application/json",
                "creem_receipt.json": "application/json",
                "dataset.zip": "application/zip",
            }[filename]
            self.send_file(OUTPUTS / run_id / filename, content_type, attachment=True)
            return
        match = re.fullmatch(r"/image/(\d{8}-[a-f0-9]{12})/(row-(\d{4,6})\.(?:jpg|png))", path)
        if match:
            run_id, filename, row_num_str = match.groups()
            if not creem_billing.is_build_paid(run_id):
                manifest_file = OUTPUTS / run_id / "manifest.json"
                if manifest_file.is_file():
                    total_rows = int(json.loads(manifest_file.read_text(encoding="utf-8")).get("rows", 0))
                    if int(row_num_str) > creem_billing.free_preview_limit(total_rows):
                        self.send_json(402, {"error": "Complete Creem checkout to unlock images beyond the free preview."})
                        return
            content_type = "image/png" if filename.endswith(".png") else "image/jpeg"
            self.send_file(OUTPUTS / run_id / "images" / filename, content_type)
            return
        self.send_error(404)

    def do_POST(self):
        path = urlsplit(self.path).path
        if path == "/creem/webhook":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 65_536:
                    self.send_json(413, {"error": "Webhook payload too large."})
                    return
                raw = self.rfile.read(length)
                result = creem_billing.handle_webhook(raw, self.headers.get("creem-signature", ""))
                self.send_json(200, result)
            except creem_billing.CreemError as error:
                code = 403 if "signature" in str(error).lower() else 400
                self.send_json(code, {"error": str(error)})
            return

        if path not in {"/build", "/creem/checkout", "/creem/subscription", "/shop/checkout", "/sessions"}:
            self.send_error(404)
            return
        if self.headers.get("Content-Type", "").partition(";")[0] != "application/json":
            self.send_error(415, "Send JSON")
            return
        host = self.headers.get("Host", "").partition(":")[0]
        if host not in {"127.0.0.1", "localhost"} or self.headers.get("Sec-Fetch-Site") == "cross-site":
            self.send_error(403)
            return

        if path == "/sessions":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 100_000:
                    raise ValueError("Invalid payload size.")
                payload = json.loads(self.rfile.read(length))
                if not isinstance(payload, dict):
                    raise ValueError("Expected JSON object.")
                saved = upsert_session(payload)
                self.send_json(200, saved)
            except (ValueError, TypeError) as error:
                self.send_json(400, {"error": str(error) or "Invalid session payload."})
            return

        if path in {"/creem/checkout", "/creem/subscription", "/shop/checkout"}:
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 10_000:
                    raise ValueError()
                payload = json.loads(self.rfile.read(length))
                if path == "/shop/checkout":
                    slug = payload.get("slug")
                    if not isinstance(slug, str) or slug not in dataset_shop.LISTINGS:
                        self.send_json(404, {"error": "This dataset release is unavailable."})
                        return
                elif not isinstance(payload.get("build_id"), str) or not creem_billing.BUILD_ID.fullmatch(payload["build_id"]):
                    raise ValueError()
            except (ValueError, KeyError, TypeError, AttributeError):
                self.send_json(400, {"error": "Invalid Creem checkout request."})
                return
            host_header = self.headers.get("Host", f"127.0.0.1:{self.server.server_port}")
            base_url = f"http://{host_header}"
            if path == "/shop/checkout":
                try:
                    self.send_json(200, dataset_shop.checkout(slug, base_url))
                except creem_billing.CreemError as error:
                    self.send_json(502, {"error": str(error)})
                return
            build_id = payload["build_id"]
            if not (OUTPUTS / build_id / "manifest.json").is_file():
                self.send_json(404, {"error": "This build does not exist."})
                return
            subscription = path == "/creem/subscription"
            if not subscription and creem_billing.is_build_paid(build_id):
                self.send_json(409, {"error": "This export is already unlocked."})
                return
            try:
                start_checkout = creem_billing.create_subscription_checkout if subscription else creem_billing.create_checkout
                checkout = start_checkout(
                    base_url=base_url,
                    build_id=build_id,
                )
                self.send_json(200, checkout)
            except creem_billing.CreemError as error:
                self.send_json(502, {"error": str(error)})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 10_000:
                raise ValueError()
            payload = json.loads(self.rfile.read(length))
            brief = payload["brief"]
            count = payload.get("rows", 5)
            previous_build_id = payload.get("previous_build_id")
            if not isinstance(brief, str) or type(count) is not int or not 1 <= count <= MAX_ROWS:
                raise ValueError()
        except (ValueError, KeyError, TypeError, AttributeError):
            self.send_error(400, "Provide a brief and a valid row count")
            return

        if not ACTIVE_BUILD.acquire(blocking=False):
            self.send_error(409, "A dataset build is already running")
            return
        try:
            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
            self.send_header("Connection", "close")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.close_connection = True
            try:
                self.client_disconnected = False
                self._streamed_rows = 0
                self._preview_cap = creem_billing.free_preview_limit(count)
                self.workflow = []
                self.emit_build_event("brief_received", requested=count)
                result = build(brief, count, self.emit_build_event, previous_build_id=previous_build_id)
                total_rows = int(result.get("rows", 0))
                unlocked = creem_billing.is_build_paid(result["id"])
                final_cap = 30 if unlocked else creem_billing.free_preview_limit(total_rows)
                self.add_workflow_step(step("verify", "Finish validation",
                                            f"{total_rows:,} exported rows. {result.get('rejected_rows', 0):,} rejected."))
                self.add_workflow_step(step("export", "Write dataset and manifest",
                                            result.get("download_filename") or "dataset.jsonl"))
                save_workflow(OUTPUTS / result["id"], self.workflow)
                manifest = {
                    **{key: value for key, value in result.items() if key != "sources"},
                    "unlocked": unlocked,
                    "preview_limit": final_cap,
                    "locked_rows": 0 if unlocked else max(0, total_rows - min(self._streamed_rows, final_cap)),
                    "checkout_quote": creem_billing.quote_for_build(result["id"], result),
                }
                self.emit("complete", manifest=manifest)
            except BuildError as error:
                self.emit("error", message=str(error))
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        finally:
            ACTIVE_BUILD.release()

    def do_DELETE(self):
        path = urlsplit(self.path).path
        host = self.headers.get("Host", "").partition(":")[0]
        if host not in {"127.0.0.1", "localhost"} or self.headers.get("Sec-Fetch-Site") == "cross-site":
            self.send_error(403)
            return
        match = re.fullmatch(r"/sessions/([A-Za-z0-9_-]{8,64})", path)
        if not match:
            self.send_error(404)
            return
        if not delete_session(match[1]):
            self.send_error(404)
            return
        self.send_json(200, {"deleted": True})

    def emit_build_event(self, event, **info):
        for milestone in workflow_steps(event, info):
            self.add_workflow_step(milestone)
        if event in {"catalog", "dataset_target"} and isinstance(info.get("requested"), int):
            self._preview_cap = creem_billing.free_preview_limit(info["requested"])
        if event == "row":
            self._streamed_rows += 1
            if self._streamed_rows > self._preview_cap:
                self.emit("row_locked", index=self._streamed_rows)
                return
            row = info["row"]
            if isinstance(row.get("data"), dict):
                info["row"] = {**row, "data": {field: value for field, value in row["data"].items() if value is not None}}
        self.emit(event, **info)

    def add_workflow_step(self, milestone):
        self.workflow.append(milestone)
        self.emit("workflow", step=milestone)

    def emit(self, event, **info):
        if event in {"requirements", "model_plan", "enrichment_evidence", "enrichment_review", "enrichment_audit", "coverage", "source_warning"}:
            self.log_message("%s %s", event, json.dumps(info, ensure_ascii=False))
        if self.client_disconnected:
            return
        data = json.dumps({"event": event, **info}, ensure_ascii=False) + "\n"
        try:
            self.wfile.write(data.encode())
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            self.client_disconnected = True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    options = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", options.port), Workspace) as server:
        print(f"Dataset Builder is at http://127.0.0.1:{options.port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
