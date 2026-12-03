"""Creem Test Mode checkout, order verification, and webhook handling for Dataset Builder."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from decimal import Decimal, ROUND_CEILING, ROUND_HALF_UP
from pathlib import Path
from threading import Lock

ROOT = Path(__file__).resolve().parent
OUTPUTS = ROOT / "outputs"
ORDERS_FILE = OUTPUTS / ".creem_orders.json"
DEFAULT_API_BASE = "https://test-api.creem.io/v1"
ORDERS_LOCK = Lock()
PRICE_CURRENCY = "USD"
BASE_PRICE_CENTS = 100
CREEM_MIN_PRODUCT_CENTS = 100
CREEM_MIN_CHARGE_CENTS = 50
TOKEN_RATE_CENTS_PER_10K = 10
DATA_RATE_CENTS_PER_MIB = 25
MAX_PRICE_CENTS = 99_999_999
BUILD_ID = re.compile(r"\d{8}-[a-f0-9]{12}")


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
    if record.get("kind") == "subscription":
        return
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
        "quote": record.get("quote"),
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
            if rec.get("build_id") == build_id and rec.get("kind") != "subscription"
            and rec.get("checkout_id") and not rec.get("paid")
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


def quote_for_build(build_id: str, manifest: dict | None = None) -> dict | None:
    if not isinstance(build_id, str) or not BUILD_ID.fullmatch(build_id):
        return None
    directory = OUTPUTS / build_id
    try:
        if manifest is None:
            manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
        if not isinstance(manifest, dict) or manifest.get("id") != build_id:
            return None
        rows = manifest.get("rows")
        filename = manifest.get("download_filename") or "dataset.jsonl"
        if type(rows) is not int or rows < 1 or filename not in {"dataset.jsonl", "dataset.zip"}:
            return None
        export = directory / filename
        if not export.is_file():
            return None
        byte_count = export.stat().st_size
        if byte_count <= 0:
            return None
    except (OSError, ValueError):
        return None

    usage = manifest.get("claude_usage")
    usage = usage if isinstance(usage, dict) else {}
    tokens = sum(usage[key] for key in ("input_tokens", "output_tokens")
                 if type(usage.get(key)) is int and usage[key] >= 0)
    cents = (
        BASE_PRICE_CENTS
        + Decimal(tokens) * TOKEN_RATE_CENTS_PER_10K / 10_000
        + Decimal(byte_count) * DATA_RATE_CENTS_PER_MIB / (1024 ** 2)
    )
    amount = int(cents.to_integral_value(rounding=ROUND_CEILING))
    if amount > MAX_PRICE_CENTS:
        return None
    return {"amount": amount, "currency": PRICE_CURRENCY, "tokens": tokens, "bytes": byte_count}


def create_checkout(*, base_url: str, build_id: str) -> dict:
    quote = quote_for_build(build_id)
    if not quote:
        raise CreemError("This build has no completed export to price.")
    prod = product_id()
    if not prod:
        raise CreemError("CREEM_TEST_PRODUCT_ID is not configured on the server.")
    product = _request_json("GET", f"/products?{urllib.parse.urlencode({'product_id': prod})}")
    if product.get("billing_type") != "onetime" or product.get("currency") != quote["currency"]:
        raise CreemError("The configured Creem product must be a one-time USD product.")
    return _open_checkout(base_url, prod, quote, build_id=build_id)


def create_shop_checkout(*, base_url: str, slug: str, product: dict) -> dict:
    quote = {"amount": product["price"], "currency": product["currency"]}
    return _open_checkout(base_url, product["id"], quote, shop_slug=slug)


def subscription_quote(export_quote):
    if api_base() != DEFAULT_API_BASE or not api_key() or not export_quote:
        return None
    monthly_cents = (Decimal(export_quote["amount"]) / 4).to_integral_value(rounding=ROUND_HALF_UP)
    return {"amount": int(monthly_cents), "currency": export_quote["currency"], "interval": "month",
            "minimum_charge": CREEM_MIN_CHARGE_CENTS}


def get_test_subscription(build_id):
    if api_base() != DEFAULT_API_BASE:
        return None
    with ORDERS_LOCK:
        entries = _read_orders()
        confirmed = max(
            (record for record in entries.values() if record.get("build_id") == build_id
             and record.get("kind") == "subscription" and record.get("subscription_id") and record.get("paid")),
            key=lambda record: record.get("paid_at", ""), default=None,
        )
    return {"id": confirmed["subscription_id"], "quote": confirmed["quote"]} if confirmed else None


def create_subscription_checkout(*, base_url: str, build_id: str) -> dict:
    quote = subscription_quote(quote_for_build(build_id))
    if not quote:
        raise CreemError("Monthly updates are unavailable for this export.")
    if quote["amount"] < quote["minimum_charge"]:
        raise CreemError("The monthly price is below Creem’s $0.50 minimum charge.")
    # Creem requires a list price of at least one dollar for paid recurring products.
    list_price = max(quote["amount"], CREEM_MIN_PRODUCT_CENTS)
    product = _request_json("POST", "/products", payload={
        "external_id": f"derive-monthly-updates-usd-{quote['amount']}",
        "name": "Derive monthly dataset updates",
        "description": "Monthly subscription for updates to your Derive dataset.",
        "price": list_price,
        "currency": quote["currency"],
        "billing_type": "recurring",
        "billing_period": "every-month",
        "tax_mode": "exclusive",
        "tax_category": "saas",
    })
    if (not product.get("id") or product.get("billing_type") != "recurring"
        or product.get("billing_period") != "every-month" or product.get("price") != list_price
        or product.get("currency") != quote["currency"]):
        raise CreemError("Creem could not verify the monthly price.")
    discount = None
    if list_price > quote["amount"]:
        discount_amount = list_price - quote["amount"]
        discount = _request_json("POST", "/discounts", payload={
            "external_id": f"derive-monthly-usd-{quote['amount']}",
            "name": "Monthly updates price",
            "type": "fixed",
            "amount": discount_amount,
            "currency": quote["currency"],
            "duration": "forever",
            "applies_to_products": [product["id"]],
        })
        if (not discount.get("id") or not discount.get("code") or discount.get("type") != "fixed"
            or discount.get("amount") != discount_amount or discount.get("currency") != quote["currency"]
            or discount.get("duration") != "forever" or discount.get("applies_to_products") != [product["id"]]):
            raise CreemError("Creem could not verify the recurring discount.")
    return _open_checkout(base_url, product["id"], quote, build_id=build_id, subscription=True, discount=discount)


def _open_checkout(base_url, prod, quote, *, build_id=None, shop_slug=None, subscription=False, discount=None):
    token = secrets.token_urlsafe(18)
    parsed_base = urllib.parse.urlsplit(base_url.rstrip("/"))
    if parsed_base.hostname == "127.0.0.1":
        netloc = f"localhost:{parsed_base.port}" if parsed_base.port else "localhost"
        base_url = urllib.parse.urlunsplit((parsed_base.scheme, netloc, parsed_base.path, "", ""))
    target = {"shop_item": shop_slug} if shop_slug else {"build_id": build_id}
    kind = {"kind": "subscription"} if subscription else {}
    query = {"creem_order": token, **target, **kind}
    success_url = f"{base_url.rstrip('/')}/?{urllib.parse.urlencode(query)}"

    payload = {
        "product_id": prod,
        "request_id": token,
        "units": 1,
        "success_url": success_url,
        "metadata": {"order_token": token, **target, **kind},
    }
    custom_price = not shop_slug and not subscription
    if discount:
        payload["discount_code"] = discount["code"]
    if custom_price:
        payload["custom_price"] = quote["amount"]
        payload["metadata"].update(claude_tokens=str(quote["tokens"]), dataset_bytes=str(quote["bytes"]))
    response = _request_json("POST", "/checkouts", payload=payload)
    checkout_url = response.get("checkout_url", "")
    checkout_id = response.get("id", "")
    parsed = urllib.parse.urlsplit(checkout_url)
    host = (parsed.hostname or "").lower()
    if not checkout_id or parsed.scheme != "https" or (host != "creem.io" and not host.endswith(".creem.io")):
        raise CreemError("Creem returned an unexpected checkout URL.")
    if subscription and not parsed.path.startswith("/test/checkout/"):
        raise CreemError("Creem returned an unexpected subscription checkout.")
    if discount:
        query = urllib.parse.urlencode({"checkout_id": checkout_id})
        checkout = _request_json("GET", f"/checkouts?{query}")
        if (checkout.get("discount") or {}).get("id") != discount["id"]:
            raise CreemError("Creem did not apply the quoted monthly price.")
    if custom_price and response.get("custom_price") != quote["amount"]:
        raise CreemError("Creem did not confirm the quoted dataset price.")

    record = {
        "token": token,
        "checkout_id": checkout_id,
        "checkout_url": checkout_url,
        "product_id": prod,
        **({"discount_id": discount["id"]} if discount else {}),
        "build_id": build_id,
        "shop_slug": shop_slug,
        **kind,
        "quote": quote,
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
        "quote": quote,
        "mode": "test" if "test-api" in api_base() else "live",
        "shop_slug": shop_slug,
        **kind,
    }


def _apply_checkout_payload(record: dict, checkout: dict) -> bool:
    status = checkout.get("status") or record.get("status", "pending")
    order = checkout.get("order") or {}
    customer = checkout.get("customer") or {}
    record["status"] = status
    if order.get("id"):
        record["order_id"] = order["id"]
    paid_amount = order.get("amount_paid")
    amount_due = order.get("amount_due")
    if type(paid_amount) is int and paid_amount > 0:
        record["amount"] = paid_amount
        record["currency"] = order.get("fx_currency") or order.get("currency")
    elif order.get("amount") is not None:
        record["amount"] = order["amount"]
        record["currency"] = order.get("currency")
    if customer.get("email"):
        record["customer_email"] = customer["email"]

    is_paid = status == "completed" and order.get("status") == "paid" and bool(order.get("id"))
    quote = record.get("quote")
    subscription_checkout = record.get("kind") == "subscription"
    discount = checkout.get("discount")
    discount_id = discount.get("id") if isinstance(discount, dict) else discount
    if is_paid and quote and (
        checkout.get("id") != record["checkout_id"]
        or (not record.get("shop_slug") and not subscription_checkout and checkout.get("custom_price") != quote["amount"])
        or order.get("product") != record["product_id"]
        or order.get("currency") != quote["currency"]
        or type(order.get("amount")) is not int
        or order["amount"] < quote["amount"]
        or (record.get("discount_id") and discount_id != record["discount_id"])
        or (type(amount_due) is int and type(paid_amount) is int and paid_amount < amount_due)
    ):
        record["status"] = "price_mismatch"
        return False
    if is_paid and subscription_checkout:
        subscription = checkout.get("subscription")
        subscription_id = subscription.get("id") if isinstance(subscription, dict) else subscription
        if not isinstance(subscription_id, str) or not subscription_id.startswith("sub_"):
            record["status"] = "pending"
            return False
        record["subscription_id"] = subscription_id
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
        "shop_slug": record.get("shop_slug"),
        "kind": record.get("kind"),
        "subscription_id": record.get("subscription_id"),
        "checkout_id": record.get("checkout_id"),
        "order_id": record.get("order_id"),
        "product_id": record.get("product_id"),
        "status": record.get("status"),
        "paid": bool(record.get("paid")),
        "amount": record.get("amount"),
        "quote": record.get("quote"),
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
