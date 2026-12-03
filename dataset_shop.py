"""Versioned shop releases built from the repository's public source snapshots."""

from dataclasses import dataclass
import base64
from functools import lru_cache
import hashlib
import io
import json
import os
from urllib.parse import urlencode, urlsplit
import zipfile

import atlas_recipes
import creem_billing


@dataclass(frozen=True)
class Listing:
    slug: str
    title: str
    category: str
    publisher: str
    summary: str
    source_key: str
    version: str
    license: str
    coverage: str
    sandbox_price: int

    @property
    def external_id(self):
        return f"derive.shop.{self.slug}.{self.version}"

    @property
    def filename(self):
        return f"{self.slug}-{self.version}.zip"


LISTINGS = {
    item.slug: item
    for item in (
        Listing("rovaniemi-rail-arrivals", "Rovaniemi rail arrivals", "Transport", "Fintraffic Digitraffic",
                "Scheduled and actual arrivals for train 265, with station identifiers and delay in seconds.",
                "rail", "v1", "CC BY 4.0", "Dec 2025 service dates", 300),
        Listing("battery-water-levels", "New York Harbor water levels", "Environment", "NOAA CO-OPS",
                "Six-minute observed and predicted water levels at The Battery, joined by UTC timestamp.",
                "coast", "v1", "U.S. public domain", "1 June 2022 UTC", 400),
    )
}


def public_storefront():
    address = os.environ.get("CREEM_STOREFRONT_URL", "").strip()
    if not address:
        return None
    try:
        url = urlsplit(address)
    except ValueError:
        return None
    if url.scheme == "https" and url.netloc in {"creem.io", "www.creem.io"} and url.path.startswith("/store/"):
        return address
    return None


def source_fields(key, record):
    if key == "rail":
        return {"service_date": record["id"], "station": record["anchor"],
                **{name: record[name] for name in (
                    "train_number", "station_code", "station_uic", "scheduled_utc", "actual_utc", "delay_seconds",
                )}}
    return {
        "timestamp_utc": record["id"].replace(" ", "T") + ":00Z",
        "station_id": "8518750",
        "observed_m_mllw": float(record["anchor"]),
        "predicted_m_mllw": float(record["value"]),
        "residual_m": record["residual"],
        "quality": record["quality"],
    }


def aggregate_profile(rows, field):
    values = [row["data"][field] for row in rows]
    buckets = [values[len(values) * i // 10:len(values) * (i + 1) // 10] for i in range(10)]
    averages = [sum(bucket) / len(bucket) for bucket in buckets if bucket]
    low, high = min(averages), max(averages)
    if low == high:
        return [50 for _ in averages]
    return [round(100 * (average - low) / (high - low)) for average in averages]


@lru_cache(maxsize=len(LISTINGS))
def release(slug):
    listing = LISTINGS[slug]
    catalog = json.loads(atlas_recipes.CATALOG.read_text(encoding="utf-8"))
    rows = [{"data": source_fields(listing.source_key, row), "reference": {"url": row["source"], "title": listing.publisher}}
            for row in catalog["records"][listing.source_key]]
    data = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows).encode()
    manifest = {
        "slug": slug, "title": listing.title, "version": listing.version, "coverage": listing.coverage,
        "rows": len(rows), "fields": list(rows[0]["data"]), "publisher": listing.publisher,
        "license": listing.license, "sources": catalog["sources"][listing.source_key],
        "transformation": listing.summary, "data_sha256": hashlib.sha256(data).hexdigest(),
    }
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        for name, content in (("dataset.jsonl", data), ("manifest.json", json.dumps(manifest, indent=2) + "\n")):
            archive.writestr(zipfile.ZipInfo(name), content, compress_type=zipfile.ZIP_DEFLATED)
    content = output.getvalue()
    metric = "delay_seconds" if listing.source_key == "rail" else "observed_m_mllw"
    return {"manifest": manifest, "preview": rows[:3], "content": content, "profile": aggregate_profile(rows, metric),
            "sha256": hashlib.sha256(content).hexdigest()}


def creem_product(listing):
    query = urlencode({"external_id": listing.external_id})
    result = creem_billing._request_json("GET", f"/products/search?{query}")
    return next((product for product in result.get("items", []) if product.get("external_id") == listing.external_id), None)


def valid_product(listing, product):
    digest = release(listing.slug)["sha256"]
    stored_hash = base64.b64encode(bytes.fromhex(digest)).decode()
    return bool(product and product.get("status") == "active" and product.get("billing_type") == "onetime"
                and product.get("currency") == "USD" and type(product.get("price")) is int and product["price"] >= 100
                and (product.get("metadata") or {}).get("derive_sha256") == digest
                and any(file.get("sha256") == stored_hash for feature in product.get("features") or []
                        if feature.get("type") == "file" for file in (feature.get("file") or {}).get("files", [])))


def shop_info():
    items = []
    for listing in LISTINGS.values():
        data = release(listing.slug)
        try:
            product = creem_product(listing) if creem_billing.api_key() else None
        except creem_billing.CreemError:
            product = None
        price = {"amount": product["price"], "currency": product["currency"]} if valid_product(listing, product) else None
        items.append({**data["manifest"], "description": listing.summary, "category": listing.category,
                      "filename": listing.filename, "preview": data["preview"], "price": price,
                      "profile": data["profile"], "bytes": len(data["content"])})
    return {"items": items, "storefront": public_storefront(),
            "mode": "test" if "test-api" in creem_billing.api_base() else "live"}


def checkout(slug, base_url):
    listing = LISTINGS[slug]
    product = creem_product(listing)
    if not valid_product(listing, product):
        raise creem_billing.CreemError("This release is unavailable for checkout.")
    return creem_billing.create_shop_checkout(base_url=base_url, slug=slug, product=product)
