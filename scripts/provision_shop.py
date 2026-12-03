"""Publish the curated Derive releases to the Creem sandbox catalog."""

import base64
from pathlib import Path
import secrets
import sys
from urllib import request
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import creem_billing
import dataset_shop


def upload_release(listing, release):
    checksum = base64.b64encode(bytes.fromhex(release["sha256"])).decode()
    upload = creem_billing._request_json("POST", "/files", payload={
        "purpose": "product_file", "filename": listing.filename, "content_type": "application/zip",
        "sha256": checksum, "size": len(release["content"]),
    })
    address = urlsplit(upload["upload_url"])
    if address.scheme != "https" or not (address.hostname or "").endswith(".amazonaws.com"):
        raise creem_billing.CreemError("Creem supplied an unexpected private upload host.")

    boundary = "derive-" + secrets.token_hex(18)
    chunks = [f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
              for name, value in upload["upload_fields"].items()]
    chunks.extend([
        (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{listing.filename}"\r\n'
         'Content-Type: application/zip\r\n\r\n').encode(),
        release["content"], f'\r\n--{boundary}--\r\n'.encode(),
    ])
    post = request.Request(upload["upload_url"], b"".join(chunks),
                           {"Content-Type": f"multipart/form-data; boundary={boundary}"})
    try:
        with request.urlopen(post, timeout=30) as response:
            if not 200 <= response.status < 300:
                raise creem_billing.CreemError("Creem's private upload did not complete.")
    except OSError as error:
        raise creem_billing.CreemError("Creem's private upload did not complete.") from error
    file = creem_billing._request_json("POST", f"/files/{upload['id']}/confirm")
    if file.get("sha256") != checksum:
        raise creem_billing.CreemError("Creem returned an unexpected file checksum.")
    return file["id"]


def provision(listing):
    existing = dataset_shop.creem_product(listing)
    if existing:
        if not dataset_shop.valid_product(listing, existing):
            raise creem_billing.CreemError(f"{listing.title} does not match the Creem product. Keep the existing release and use a new version.")
        return existing
    release = dataset_shop.release(listing.slug)
    file_id = upload_release(listing, release)
    creem_billing._request_json("POST", "/products", payload={
        "external_id": listing.external_id, "name": listing.title, "description": listing.summary,
        "price": listing.sandbox_price, "currency": "USD", "billing_type": "onetime",
        "tax_mode": "exclusive", "tax_category": "digital-goods-service",
        "metadata": {"derive_slug": listing.slug, "derive_sha256": release["sha256"]},
        "features": [{"type": "file", "description": "Dataset JSONL and source manifest ZIP",
                      "external_id": "derive-dataset-zip", "file": {"files": [{"id": file_id}]}}],
    })
    product = dataset_shop.creem_product(listing)
    if not dataset_shop.valid_product(listing, product):
        raise creem_billing.CreemError(f"Creem did not confirm the linked file for {listing.title}.")
    return product


def main():
    creem_billing.load_dotenv()
    if creem_billing.api_base() != "https://test-api.creem.io/v1" or not creem_billing.api_key().startswith("creem_test_"):
        raise SystemExit("Provisioning requires a Creem sandbox API key.")
    try:
        for listing in dataset_shop.LISTINGS.values():
            product = provision(listing)
            print(f"{listing.title}: {product['id']} verified with Creem-hosted file.", flush=True)
    except creem_billing.CreemError as error:
        raise SystemExit(str(error)) from None


if __name__ == "__main__":
    main()
