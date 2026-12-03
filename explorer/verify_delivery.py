"""Replay a synthetic Creem event in a temporary database and fetch real publisher evidence."""

import hashlib
import hmac
import json
import os
import secrets
import tempfile
import threading
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

import server


def replay():
    catalog = json.loads((server.ROOT / "public/catalog.json").read_text())
    brief = {
        "collection": "mri",
        "source_version": "2.0.1",
        "requirements": {"version": "5.6.1.1"},
        "records": [r for r in catalog["records"]["mri"] if r["value"] == "5.6.1.1"],
        "decision": "14 participants have matching scanner software.",
        "vendor_questions": ["Can you document independent patient-level evaluation?"],
    }
    secret = secrets.token_hex(32)
    checkout = {
        "id": "local-checkout",
        "request_id": "local-report",
        "status": "completed",
        "order": {"id": "local-order", "status": "pending"},
    }
    with (
        tempfile.TemporaryDirectory() as tmp,
        patch.object(server, "DB", Path(tmp) / "orders.sqlite3"),
        patch.dict(os.environ, {"CREEM_TEST_WEBHOOK_SECRET": secret}),
    ):
        with server.connect() as db:
            db.execute(
                "INSERT INTO reports(token,brief,checkout) VALUES (?,?,?)",
                ("local-report", json.dumps(brief), "local-checkout"),
            )
        http = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        base = f"http://127.0.0.1:{http.server_port}"
        thread = threading.Thread(target=http.serve_forever, daemon=True)
        thread.start()

        def send(valid_signature=True):
            raw = json.dumps(
                {"eventType": "checkout.completed", "object": checkout}
            ).encode()
            signature = (
                hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
                if valid_signature
                else "invalid"
            )
            request = urllib.request.Request(
                base + "/api/webhook",
                data=raw,
                headers={
                    "creem-signature": signature,
                    "Content-Type": "application/json",
                },
            )
            with urllib.request.urlopen(request, timeout=10) as response:
                return json.load(response)["created"]

        try:
            try:
                send(False)
                raise AssertionError("Invalid event accepted")
            except urllib.error.HTTPError as error:
                assert error.code == 403
            assert not send(), "Unpaid event was accepted"
            checkout["order"]["status"] = "paid"
            assert send(), "First paid event did not create a job"
            assert not send(), "Duplicate event created a job"
            assert server.run_one_job(), "Missing fulfillment job"
            assert not server.run_one_job(), "Unexpected second job"
            with urllib.request.urlopen(
                base + "/api/report/local-report", timeout=10
            ) as response:
                delivery = json.load(response)
            assert delivery["paid"] and delivery["status"] == "ready", delivery[
                "status"
            ]
            result = delivery["report"]
            assert result["coverage"]["matching_rows"] == 14
            sample = result["sample_check"]
            assert sample["status"] == "Matched" and sample["id"] == "sub-10975"
            assert sample["fields"]["Matrix version for participant"] == "5.6.1.1"
            print(
                "Delivered report contains a live two-source sample check for",
                sample["id"],
            )
            assert (
                result["publisher_check"]["url"]
                == "https://openneuro.org/datasets/ds004712/versions/2.0.1"
            )
            print(
                "Local signed event replay: invalid signature rejected, unpaid ignored, two paid deliveries produced one job."
            )
            print(
                "Report fetched via HTTP: 14 matching records; Keenable fetched "
                + result["publisher_check"]["url"]
                + " at "
                + result["publisher_check"]["retrieved"]
            )
        finally:
            http.shutdown()
            http.server_close()
            thread.join()


if __name__ == "__main__":
    replay()
