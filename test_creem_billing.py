"""Unit tests for Creem checkout, order verification, and webhook fulfillment."""

import hashlib
import hmac
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import app
import creem_billing


class CreemBillingTests(unittest.TestCase):
    def test_recurring_sandbox_checkout_does_not_unlock_export(self):
        build_id = "20261203-abcdef123456"
        export_amount = 275
        amount = 69
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(creem_billing, "OUTPUTS", Path(tmp)),
            patch.object(creem_billing, "ORDERS_FILE", Path(tmp) / "orders.json"),
            patch.object(creem_billing, "api_base", return_value=creem_billing.DEFAULT_API_BASE),
            patch.object(creem_billing, "api_key", return_value="fixture"),
            patch.object(creem_billing, "quote_for_build", return_value={"amount": export_amount, "currency": "USD"}),
            patch.object(creem_billing, "_request_json", side_effect=[
                {"id": "prod_plan", "currency": "USD", "price": 100,
                 "billing_type": "recurring", "billing_period": "every-month"},
                {"id": "dis_plan", "code": "MONTHLY", "type": "fixed", "duration": "forever",
                 "currency": "USD", "amount": 31, "applies_to_products": ["prod_plan"]},
                {"id": "ch_plan", "checkout_url": "https://creem.io/test/checkout/prod_plan/ch_plan"},
                {"id": "ch_plan", "discount": {"id": "dis_plan"}},
                {"id": "ch_plan", "status": "completed", "subscription": {"id": "sub_plan"},
                 "discount": {"id": "dis_plan"},
                 "order": {"id": "ord_plan", "status": "paid", "amount": amount,
                           "product": "prod_plan", "currency": "USD"}},
            ]) as provider,
        ):
            (Path(tmp) / build_id).mkdir()
            checkout = creem_billing.create_subscription_checkout(base_url="http://localhost:8765", build_id=build_id)
            self.assertEqual(checkout["quote"]["amount"], amount)
            list_price = provider.call_args_list[0].kwargs["payload"]["price"]
            discount = provider.call_args_list[1].kwargs["payload"]
            self.assertEqual(list_price - discount["amount"], amount)
            self.assertEqual(discount["duration"], "forever")
            self.assertEqual(discount["applies_to_products"], ["prod_plan"])
            payload = provider.call_args_list[2].kwargs["payload"]
            self.assertEqual(payload["discount_code"], "MONTHLY")
            self.assertNotIn("custom_price", payload)
            self.assertIn("kind=subscription", payload["success_url"])
            self.assertIsNone(creem_billing.sync_pending_build_order(build_id))
            verified = creem_billing.verify_order(checkout["token"])
            self.assertEqual(verified["subscription_id"], "sub_plan")
            self.assertTrue(verified["paid"])
            self.assertEqual(creem_billing.get_test_subscription(build_id)["id"], "sub_plan")
            self.assertFalse(creem_billing.is_build_paid(build_id))

    def test_subminimum_monthly_rate_keeps_quoted_price(self):
        with (
            patch.object(creem_billing, "api_base", return_value=creem_billing.DEFAULT_API_BASE),
            patch.object(creem_billing, "api_key", return_value="fixture"),
            patch.object(creem_billing, "quote_for_build", return_value={"amount": 103, "currency": "USD"}),
            patch.object(creem_billing, "_request_json") as provider,
        ):
            quote = creem_billing.subscription_quote(creem_billing.quote_for_build("build"))
            self.assertEqual((quote["amount"], quote["minimum_charge"]), (26, 50))
            with self.assertRaisesRegex(creem_billing.CreemError, "minimum charge"):
                creem_billing.create_subscription_checkout(base_url="http://localhost:8765", build_id="build")
            provider.assert_not_called()

    def test_quarter_price_above_creem_minimum_uses_regular_monthly_product(self):
        with (
            patch.object(creem_billing, "api_base", return_value=creem_billing.DEFAULT_API_BASE),
            patch.object(creem_billing, "api_key", return_value="fixture"),
            patch.object(creem_billing, "quote_for_build", return_value={"amount": 1002, "currency": "USD"}),
            patch.object(creem_billing, "_request_json", return_value={
                "id": "prod_plan", "currency": "USD", "price": 251,
                "billing_type": "recurring", "billing_period": "every-month",
            }) as provider,
            patch.object(creem_billing, "_open_checkout") as checkout,
        ):
            creem_billing.create_subscription_checkout(base_url="http://localhost:8765", build_id="build")
            provider.assert_called_once()
            self.assertEqual(provider.call_args.kwargs["payload"]["price"], 251)
            self.assertEqual(checkout.call_args.args[2]["amount"], 251)
            self.assertIsNone(checkout.call_args.kwargs["discount"])

    def test_missing_discount_prevents_returning_a_full_price_checkout(self):
        with patch.object(creem_billing, "_request_json", side_effect=[
            {"id": "ch_plan", "checkout_url": "https://creem.io/test/checkout/prod_plan/ch_plan"},
            {"id": "ch_plan"},
        ]), self.assertRaisesRegex(creem_billing.CreemError, "quoted monthly price"):
            creem_billing._open_checkout("http://localhost:8765", "prod_plan", {"amount": 25, "currency": "USD"},
                                         subscription=True, discount={"id": "dis_plan", "code": "MONTHLY"})

    def test_checkout_verify_and_receipt(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            build_dir = tmp_path / "20261203-abcdef123456"
            build_dir.mkdir()
            (build_dir / "manifest.json").write_text(json.dumps({
                "id": build_dir.name, "rows": 5, "claude_usage": {"input_tokens": 40_000, "output_tokens": 10_000},
            }), encoding="utf-8")
            (build_dir / "dataset.jsonl").write_bytes(b"x" * (2 * 1024 ** 2))
            amount = 200
            orders_file = tmp_path / ".creem_orders.json"
            with (
                patch.object(creem_billing, "OUTPUTS", tmp_path),
                patch.object(creem_billing, "ORDERS_FILE", orders_file),
                patch.dict(
                    os.environ,
                    {
                        "CREEM_TEST_API_KEY": "creem_test_dummy",
                        "CREEM_TEST_PRODUCT_ID": "prod_dummy",
                    },
                    clear=False,
                ),
                patch.object(
                    creem_billing,
                    "_request_json",
                    side_effect=[
                        {"billing_type": "onetime", "currency": "USD"},
                        {
                            "id": "ch_123",
                            "status": "pending",
                            "checkout_url": "https://www.creem.io/test/checkout/ch_123",
                            "custom_price": amount,
                        },
                        {
                            "id": "ch_123",
                            "status": "completed",
                            "custom_price": amount,
                            "order": {"id": "ord_999", "status": "paid", "amount": amount,
                                      "amount_due": amount + 17, "amount_paid": amount + 17,
                                      "currency": "USD", "product": "prod_dummy"},
                            "customer": {"email": "buyer@example.com"},
                        },
                    ],
                ) as provider,
            ):
                created = creem_billing.create_checkout(
                    base_url="http://127.0.0.1:8765",
                    build_id="20261203-abcdef123456",
                )
                self.assertEqual(created["checkout_id"], "ch_123")
                sent = provider.call_args.kwargs["payload"]
                self.assertEqual((sent["custom_price"], sent["units"]), (amount, 1))
                self.assertEqual(created["quote"]["amount"], amount)
                verified = creem_billing.verify_order(created["token"])
                self.assertTrue(verified["paid"])
                self.assertEqual(verified["order_id"], "ord_999")
                receipt = creem_billing.get_build_receipt("20261203-abcdef123456")
                self.assertIsNotNone(receipt)
                self.assertEqual(receipt["order_id"], "ord_999")
                self.assertEqual(receipt["amount"], amount + 17)
                self.assertEqual(receipt["quote"], created["quote"])

    def test_quote_uses_actual_zip_bytes_and_saved_tokens(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(creem_billing, "OUTPUTS", Path(tmp)):
            build_id = "20261203-a1b2c3d4e5f6"
            build_dir = Path(tmp) / build_id
            build_dir.mkdir()
            manifest = {"id": build_id, "rows": 8, "download_filename": "dataset.zip"}
            (build_dir / "dataset.jsonl").write_bytes(b"x" * 100)
            self.assertIsNone(creem_billing.quote_for_build(build_id, manifest))
            artifact = build_dir / "dataset.zip"
            artifact.write_bytes(b"x" * (1024 ** 2))
            self.assertEqual(creem_billing.quote_for_build(build_id, manifest), {
                "amount": 125, "currency": "USD", "tokens": 0, "bytes": 1024 ** 2,
            })
            manifest["claude_usage"] = {"input_tokens": 10_000, "output_tokens": 500}
            self.assertEqual(creem_billing.quote_for_build(build_id, manifest)["amount"], 136)
            artifact.write_bytes(b"x" * (2 * 1024 ** 2))
            self.assertEqual(creem_billing.quote_for_build(build_id, manifest)["amount"], 161)

    def test_mismatched_dynamic_amount_does_not_unlock(self):
        record = {"checkout_id": "ch_000", "product_id": "prod_000", "paid": False,
                  "quote": {"amount": 200, "currency": "USD"}}
        checkout = {"id": "ch_000", "status": "completed", "custom_price": 200,
                    "order": {"id": "ord_000", "status": "paid", "amount": 150,
                              "currency": "USD", "product": "prod_000"}}
        with patch.object(creem_billing, "_persist_build_receipt") as persist:
            self.assertFalse(creem_billing._apply_checkout_payload(record, checkout))
            self.assertEqual(record["status"], "price_mismatch")
            self.assertFalse(record["paid"])
            persist.assert_not_called()

    def test_webhook_signature_and_idempotency(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            orders_file = tmp_path / ".creem_orders.json"
            secret = "whsec_test_secret"
            orders_file.write_text(
                json.dumps(
                    {
                        "tok_abc12345": {
                            "token": "tok_abc12345",
                            "checkout_id": "ch_555",
                            "product_id": "prod_dummy",
                            "build_id": None,
                            "status": "pending",
                            "paid": False,
                        }
                    }
                ),
                encoding="utf-8",
            )
            payload = json.dumps(
                {
                    "eventType": "checkout.completed",
                    "object": {
                        "id": "ch_555",
                        "request_id": "tok_abc12345",
                        "status": "completed",
                        "order": {"id": "ord_555", "status": "paid", "amount": 500, "currency": "USD"},
                    },
                }
            ).encode("utf-8")
            sig = hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()

            with (
                patch.object(creem_billing, "OUTPUTS", tmp_path),
                patch.object(creem_billing, "ORDERS_FILE", orders_file),
                patch.dict(os.environ, {"CREEM_TEST_WEBHOOK_SECRET": secret}, clear=False),
            ):
                with self.assertRaises(creem_billing.CreemError):
                    creem_billing.handle_webhook(payload, "bad_sig")
                first = creem_billing.handle_webhook(payload, sig)
                self.assertTrue(first["handled"] and first["newly_paid"])
                second = creem_billing.handle_webhook(payload, sig)
                self.assertTrue(second["handled"] and not second["newly_paid"])

    def test_preview_gating_and_402_unlock_flow(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            build_id = "20261203-112233445566"
            build_dir = tmp_path / build_id
            build_dir.mkdir()
            rows = [{"question": f"Q{i}", "answer": f"A{i}", "reference": {"url": "https://example.com"}} for i in range(5)]
            (build_dir / "dataset.jsonl").write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")
            (build_dir / "manifest.json").write_text(json.dumps({"id": build_id, "rows": 5}), encoding="utf-8")
            images = build_dir / "images"
            images.mkdir()
            (images / "row-0001.jpg").write_bytes(b"preview picture")
            (images / "row-0003.jpg").write_bytes(b"locked picture")

            with (
                patch.object(creem_billing, "OUTPUTS", tmp_path),
                patch.object(app, "OUTPUTS", tmp_path),
            ):
                server = ThreadingHTTPServer(("127.0.0.1", 0), app.Workspace)
                base = f"http://127.0.0.1:{server.server_port}"
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    # Before payment: only 2 preview rows, 3 locked, full download returns 402
                    with urllib.request.urlopen(f"{base}/builds/{build_id}") as resp:
                        locked_summary = json.loads(resp.read().decode("utf-8"))
                    self.assertFalse(locked_summary["unlocked"])
                    self.assertEqual(len(locked_summary["preview"]), 2)
                    self.assertEqual(locked_summary["locked_rows"], 3)
                    self.assertEqual(locked_summary["checkout_quote"]["amount"], 101)

                    # The browser can supply a build ID, but only the saved build determines the price.
                    with patch.object(creem_billing, "product_id", return_value="prod_fixture"), patch.object(
                        creem_billing, "_request_json", side_effect=[
                            {"billing_type": "onetime", "currency": "USD"},
                            {"id": "ch_fixture", "checkout_url": "https://www.creem.io/test/checkout/ch_fixture",
                             "custom_price": 101},
                        ],
                    ) as provider, patch.object(creem_billing, "ORDERS_FILE", tmp_path / "orders.json"):
                        req = urllib.request.Request(f"{base}/creem/checkout", headers={"Content-Type": "application/json"},
                                                     data=json.dumps({"build_id": build_id, "units": 22, "amount": 10}).encode())
                        with urllib.request.urlopen(req) as resp:
                            checkout = json.load(resp)
                        self.assertEqual(checkout["quote"], locked_summary["checkout_quote"])
                        self.assertEqual(provider.call_args.kwargs["payload"]["custom_price"], 101)
                        self.assertEqual(provider.call_args.kwargs["payload"]["units"], 1)

                    with urllib.request.urlopen(f"{base}/download/{build_id}/preview.jsonl") as resp:
                        preview_lines = resp.read().decode("utf-8").strip().splitlines()
                    self.assertEqual(len(preview_lines), 2)

                    with self.assertRaises(urllib.error.HTTPError) as err_ctx:
                        urllib.request.urlopen(f"{base}/download/{build_id}/dataset.jsonl")
                    self.assertEqual(err_ctx.exception.code, 402)
                    err_ctx.exception.close()
                    with urllib.request.urlopen(f"{base}/image/{build_id}/row-0001.jpg") as resp:
                        self.assertEqual(resp.read(), b"preview picture")
                    with self.assertRaises(urllib.error.HTTPError) as locked_image:
                        urllib.request.urlopen(f"{base}/image/{build_id}/row-0003.jpg")
                    self.assertEqual(locked_image.exception.code, 402)
                    locked_image.exception.close()

                    # Mark paid via receipt -> full 5 rows unlocked and downloadable
                    (build_dir / "creem_receipt.json").write_text(
                        json.dumps({"paid": True, "order_id": "ord_live_1", "amount": 500, "currency": "USD"}),
                        encoding="utf-8",
                    )
                    with urllib.request.urlopen(f"{base}/builds/{build_id}") as resp:
                        unlocked_summary = json.loads(resp.read().decode("utf-8"))
                    self.assertTrue(unlocked_summary["unlocked"])
                    self.assertEqual(len(unlocked_summary["preview"]), 5)
                    self.assertEqual(unlocked_summary["locked_rows"], 0)

                    with urllib.request.urlopen(f"{base}/download/{build_id}/dataset.jsonl") as resp:
                        full_lines = resp.read().decode("utf-8").strip().splitlines()
                    self.assertEqual(len(full_lines), 5)
                    with urllib.request.urlopen(f"{base}/image/{build_id}/row-0003.jpg") as resp:
                        self.assertEqual(resp.read(), b"locked picture")
                finally:
                    server.shutdown()
                    server.server_close()
                    thread.join()


if __name__ == "__main__":
    unittest.main()
