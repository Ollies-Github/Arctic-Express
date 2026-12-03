import io
import json
from unittest import TestCase
from unittest.mock import patch
import zipfile

import creem_billing
import dataset_shop


class DatasetShopTests(TestCase):
    def test_curated_release_contains_the_full_snapshot_and_manifest(self):
        for slug, count in (("rovaniemi-rail-arrivals", 31), ("battery-water-levels", 240)):
            release = dataset_shop.release(slug)
            self.assertEqual(len(release["preview"]), 3)
            with zipfile.ZipFile(io.BytesIO(release["content"])) as archive:
                manifest = json.loads(archive.read("manifest.json"))
                self.assertEqual(manifest["rows"], count)
                self.assertEqual(len(archive.read("dataset.jsonl").splitlines()), count)
                self.assertTrue(manifest["sources"])
                self.assertTrue(manifest["license"])

    def test_shop_uses_the_fixed_creem_product_success_url_and_no_dynamic_price(self):
        product = {"id": "prod_shop", "price": 300, "currency": "USD"}
        with patch.object(creem_billing, "_request_json", return_value={
            "id": "ch_shop", "status": "pending", "checkout_url": "https://www.creem.io/test/checkout/shop",
        }) as provider, patch.object(creem_billing, "_read_orders", return_value={}), patch.object(creem_billing, "_write_orders") as save:
            made = creem_billing.create_shop_checkout(base_url="http://127.0.0.1:8765", slug="rail", product=product)

        payload = provider.call_args.kwargs["payload"]
        self.assertNotIn("custom_price", payload)
        self.assertIn("shop_item=rail", payload["success_url"])
        self.assertEqual(payload["metadata"]["shop_item"], "rail")
        self.assertEqual(made["quote"], {"amount": 300, "currency": "USD"})
        record = save.call_args.args[0][made["token"]]
        checkout = {"id": "ch_shop", "status": "completed", "order": {
            "id": "ord_shop", "status": "paid", "product": "prod_shop", "currency": "USD",
            "amount": 300, "amount_paid": 376, "amount_due": 376,
        }}
        self.assertTrue(creem_billing._apply_checkout_payload(record, checkout))
        self.assertEqual(record["amount"], 376)
        self.assertIsNone(record["build_id"])

    def test_shop_item_cannot_be_bought_from_an_unverified_product(self):
        with patch.object(dataset_shop, "creem_product", return_value={"price": 1}), patch.object(
            creem_billing, "create_shop_checkout"
        ) as checkout:
            with self.assertRaisesRegex(creem_billing.CreemError, "unavailable"):
                dataset_shop.checkout("rovaniemi-rail-arrivals", "http://localhost:8765")
        checkout.assert_not_called()
