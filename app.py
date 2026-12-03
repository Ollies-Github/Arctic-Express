"""Run the local dataset workspace."""

import argparse
import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from shutil import copyfileobj
from threading import Lock
from urllib.parse import urlsplit

from dataset_builder import BuildError, MAX_ROWS, OUTPUTS, ROOT, build

ACTIVE_BUILD = Lock()
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
}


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

    def do_GET(self):
        path = urlsplit(self.path).path
        if path in ASSETS:
            filename, media_type = ASSETS[path]
            self.send_file(ROOT / "web" / filename, media_type)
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
                with latest.with_name("dataset.jsonl").open(encoding="utf-8") as file:
                    receipt = {key: data[key] for key in ("keenable_usage", "claude_calls", "claude_usage", "estimated_api_costs_usd") if key in data}
                    summary = {**receipt, "id": data["id"], "rows": data["rows"],
                               "download_filename": data.get("download_filename"),
                               "enriched_rows": data.get("enriched_rows", 0),
                               "preview": [json.loads(line) for _, line in zip(range(5), file)]}
            payload = json.dumps(summary).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(payload)
            return
        match = re.fullmatch(r"/download/(\d{8}-[a-f0-9]{12})/(dataset\.jsonl|manifest\.json|dataset\.zip)", path)
        if match:
            run_id, filename = match.groups()
            content_type = {"dataset.jsonl": "application/x-ndjson", "manifest.json": "application/json",
                            "dataset.zip": "application/zip"}[filename]
            self.send_file(OUTPUTS / run_id / filename, content_type, attachment=True)
            return
        match = re.fullmatch(r"/image/(\d{8}-[a-f0-9]{12})/(row-\d{4,6}\.(?:jpg|png))", path)
        if match:
            run_id, filename = match.groups()
            content_type = "image/png" if filename.endswith(".png") else "image/jpeg"
            self.send_file(OUTPUTS / run_id / "images" / filename, content_type)
            return
        self.send_error(404)

    def do_POST(self):
        if urlsplit(self.path).path != "/build":
            self.send_error(404)
            return
        if self.headers.get("Content-Type", "").partition(";")[0] != "application/json":
            self.send_error(415, "Send JSON")
            return
        host = self.headers.get("Host", "").partition(":")[0]
        if host not in {"127.0.0.1", "localhost"} or self.headers.get("Sec-Fetch-Site") == "cross-site":
            self.send_error(403)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 10_000:
                raise ValueError()
            payload = json.loads(self.rfile.read(length))
            brief = payload["brief"]
            count = payload.get("rows", 5)
            budget = payload.get("budget")
            keenable_budget = payload.get("keenable_budget")
            claude_budget = payload.get("claude_budget")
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
                result = build(brief, count, self.emit, budget=budget, keenable_budget=keenable_budget,
                               claude_budget=claude_budget, previous_build_id=previous_build_id)
                self.emit("complete", manifest={key: value for key, value in result.items() if key != "sources"})
            except BuildError as error:
                self.emit("error", message=str(error))
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        finally:
            ACTIVE_BUILD.release()

    def emit(self, event, **info):
        if event in {"requirements", "enrichment_evidence", "enrichment_review", "enrichment_audit", "coverage", "source_warning"}:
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
