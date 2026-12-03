"""Creem Test Mode checkout, order verification, and webhook handling for Dataset Builder."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock

ROOT = Path(__file__).resolve().parent
OUTPUTS = ROOT / "outputs"
ORDERS_FILE = OUTPUTS / ".creem_orders.json"
DEFAULT_API_BASE = "https://test-api.creem.io/v1"
ORDERS_LOCK = Lock()


def load_dotenv(path: Path | None = None) -> None:
    """Load key=value pairs from .env without overriding existing environment variables."""
    env_file = path or (ROOT / ".env")
    if not env_file.is_file():
        return
    for raw_line in env_file.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


class CreemError(Exception):
    """User-readable Creem integration error."""


def api_base() -> str:
    return os.environ.get("CREEM_API_BASE", DEFAULT_API_BASE).rstrip("/")


def api_key() -> str:
    return (
        os.environ.get("CREEM_TEST_API_KEY", "").strip()
        or os.environ.get("CREEM_API_KEY", "").strip()
    )


def product_id() -> str:
    return (
        os.environ.get("CREEM_TEST_PRODUCT_ID", "").strip()
        or os.environ.get("CREEM_PRODUCT_ID", "").strip()
    )


def webhook_secret() -> str:
    return (
        os.environ.get("CREEM_TEST_WEBHOOK_SECRET", "").strip()
        or os.environ.get("CREEM_WEBHOOK_SECRET", "").strip()
    )


def is_configured() -> bool:
    return bool(api_key() and product_id())


def _request_json(method: str, path: str, *, payload: dict | None = None) -> dict:
    key = api_key()
    if not key:
        raise CreemError("CREEM_TEST_API_KEY is not configured on the server.")
    url = f"{api_base()}{path}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {
        "x-api-key": key,
        "User-Agent": "DeriveDataDatasetBuilder/1.0",
    }
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        detail = ""
        try:
            body = json.loads(err.read().decode("utf-8"))
            msg = body.get("message") or body.get("error") or ""
            detail = msg if isinstance(msg, str) else json.dumps(msg)
        except Exception:
            pass
        raise CreemError(
            f"Creem API returned HTTP {err.code}" + (f": {detail[:200]}" if detail else ".")
        ) from err
    except (urllib.error.URLError, TimeoutError, ValueError) as err:
        raise CreemError(f"Could not reach Creem API: {err}") from err


def _read_orders() -> dict:
    if not ORDERS_FILE.is_file():
        return {}
    try:
        return json.loads(ORDERS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _write_orders(orders: dict) -> None:
    OUTPUTS.mkdir(parents=True, exist_ok=True)
    tmp = ORDERS_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(orders, indent=2, sort_keys=True), encoding="utf-8")
    tmp.replace(ORDERS_FILE)


def _persist_build_receipt(record: dict) -> None:
    build_id = record.get("build_id")
    if not build_id:
        return
    build_dir = OUTPUTS / build_id
    if not build_dir.is_dir():
        return
    receipt = {
        "provider": "creem",
        "mode": "test" if "test-api" in api_base() else "live",
        "order_token": record["token"],
        "checkout_id": record.get("checkout_id"),
        "order_id": record.get("order_id"),
        "product_id": record.get("product_id"),
        "status": record.get("status"),
        "paid": bool(record.get("paid")),
        "amount": record.get("amount"),
        "currency": record.get("currency"),
        "customer_email": record.get("customer_email"),
        "paid_at": record.get("paid_at"),
    }
    (build_dir / "creem_receipt.json").write_text(
        json.dumps(receipt, indent=2), encoding="utf-8"
    )


def get_build_receipt(build_id: str) -> dict | None:
    if not build_id:
        return None
    receipt_file = OUTPUTS / build_id / "creem_receipt.json"
    if not receipt_file.is_file():
        return None
    try:
        return json.loads(receipt_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def is_build_paid(build_id: str) -> bool:
    receipt = get_build_receipt(build_id)
    return bool(receipt and receipt.get("paid"))


def sync_pending_build_order(build_id: str) -> dict | None:
    """If a build has a pending Creem checkout, check Creem's API so return/refresh always unlocks."""
    existing = get_build_receipt(build_id)
    if existing and existing.get("paid"):
        return existing
    if not build_id or not api_key():
        return existing
    with ORDERS_LOCK:
        orders = _read_orders()
        matching = [
            rec for rec in orders.values()
            if rec.get("build_id") == build_id and rec.get("checkout_id") and not rec.get("paid")
        ]
    if not matching:
        return existing
    matching.sort(key=lambda r: r.get("created_at", ""), reverse=True)
    try:
        verified = verify_order(matching[0]["token"])
        if verified.get("paid"):
            return get_build_receipt(build_id) or verified
    except CreemError:
        pass
    return existing


def free_preview_limit(total_rows: int) -> int:
    """How many validated rows are visible in the free preview before Creem unlock."""
    if total_rows <= 2:
        return 1
    if total_rows <= 6:
        return 2
    return 3


def create_checkout(
    *,
    base_url: str,
    build_id: str | None = None,
    rows: int | None = None,
    units: int = 1,
) -> dict:
    prod = product_id()
    if not prod:
        raise CreemError("CREEM_TEST_PRODUCT_ID is not configured on the server.")
    if not isinstance(units, int) or not 1 <= units <= 1000:
        raise CreemError("Units must be an integer between 1 and 1,000.")

    token = secrets.token_urlsafe(18)
    parsed_base = urllib.parse.urlsplit(base_url.rstrip("/"))
    if parsed_base.hostname == "127.0.0.1":
        netloc = f"localhost:{parsed_base.port}" if parsed_base.port else "localhost"
        base_url = urllib.parse.urlunsplit((parsed_base.scheme, netloc, parsed_base.path, "", ""))
    query = {"creem_order": token}
    if build_id:
        query["build_id"] = build_id
    success_url = f"{base_url.rstrip('/')}/?{urllib.parse.urlencode(query)}"

    metadata = {"order_token": token}
    if build_id:
        metadata["build_id"] = build_id
    if isinstance(rows, int) and rows > 0:
        metadata["rows"] = str(rows)

    payload = {
        "product_id": prod,
        "request_id": token,
        "units": units,
        "success_url": success_url,
        "metadata": metadata,
    }
    response = _request_json("POST", "/checkouts", payload=payload)
    checkout_url = response.get("checkout_url", "")
    checkout_id = response.get("id", "")
    parsed = urllib.parse.urlsplit(checkout_url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or (host != "creem.io" and not host.endswith(".creem.io")):
        raise CreemError("Creem returned an unexpected checkout URL.")

    record = {
        "token": token,
        "checkout_id": checkout_id,
        "checkout_url": checkout_url,
        "product_id": prod,
        "build_id": build_id,
        "rows": rows,
        "units": units,
        "status": response.get("status", "pending"),
        "paid": False,
        "order_id": None,
        "amount": None,
        "currency": None,
        "customer_email": None,
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "paid_at": None,
    }
    with ORDERS_LOCK:
        orders = _read_orders()
        orders[token] = record
        _write_orders(orders)

    return {
        "token": token,
        "checkout_id": checkout_id,
        "checkout_url": checkout_url,
        "product_id": prod,
        "mode": "test" if "test-api" in api_base() else "live",
    }


def _apply_checkout_payload(record: dict, checkout: dict) -> bool:
    status = checkout.get("status") or record.get("status", "pending")
    order = checkout.get("order") or {}
    customer = checkout.get("customer") or {}
    record["status"] = status
    if order.get("id"):
        record["order_id"] = order["id"]
    if order.get("amount") is not None:
        record["amount"] = order["amount"]
    if order.get("currency"):
        record["currency"] = order["currency"]
    if customer.get("email"):
        record["customer_email"] = customer["email"]

    is_paid = status == "completed" and order.get("status") == "paid" and bool(order.get("id"))
    if is_paid and not record.get("paid"):
        record["paid"] = True
        record["paid_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        _persist_build_receipt(record)
        return True
    if is_paid:
        _persist_build_receipt(record)
    return False


def verify_order(token: str) -> dict:
    with ORDERS_LOCK:
        orders = _read_orders()
        record = orders.get(token)
    if not record:
        raise CreemError("Unknown Creem order token.")

    if not record.get("paid") and record.get("checkout_id"):
        query = urllib.parse.urlencode({"checkout_id": record["checkout_id"]})
        checkout = _request_json("GET", f"/checkouts?{query}")
        with ORDERS_LOCK:
            orders = _read_orders()
            current = orders.get(token, record)
            _apply_checkout_payload(current, checkout)
            orders[token] = current
            _write_orders(orders)
            record = current

    return {
        "token": record["token"],
        "build_id": record.get("build_id"),
        "checkout_id": record.get("checkout_id"),
        "order_id": record.get("order_id"),
        "product_id": record.get("product_id"),
        "status": record.get("status"),
        "paid": bool(record.get("paid")),
        "amount": record.get("amount"),
        "currency": record.get("currency"),
        "customer_email": record.get("customer_email"),
        "paid_at": record.get("paid_at"),
    }


def verify_webhook_signature(raw_body: bytes, signature: str) -> bool:
    secret = webhook_secret()
    if not secret or not signature:
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature.strip(), expected)


def handle_webhook(raw_body: bytes, signature: str) -> dict:
    if not verify_webhook_signature(raw_body, signature):
        raise CreemError("Invalid Creem webhook signature.")
    try:
        event = json.loads(raw_body.decode("utf-8"))
    except ValueError as err:
        raise CreemError("Invalid JSON webhook payload.") from err

    event_type = event.get("eventType") or event.get("event_type") or ""
    obj = event.get("object") or {}
    if event_type != "checkout.completed":
        return {"handled": False, "event_type": event_type}

    token = obj.get("request_id") or (obj.get("metadata") or {}).get("order_token")
    if not token:
        return {"handled": False, "event_type": event_type}

    with ORDERS_LOCK:
        orders = _read_orders()
        record = orders.get(token)
        if not record:
            return {"handled": False, "event_type": event_type}
        if record.get("checkout_id") and obj.get("id") and obj["id"] != record["checkout_id"]:
            return {"handled": False, "event_type": event_type}
        changed = _apply_checkout_payload(record, obj)
        orders[token] = record
        _write_orders(orders)

    return {"handled": True, "newly_paid": changed, "token": token}
