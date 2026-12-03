"""Offline regression tests for the two model paths and usage estimates."""

import json
import unittest
from unittest.mock import patch

from server import CHAT_MODELS, parse_brief, usage_receipt


class ChatContract(unittest.TestCase):
    def test_receipt_uses_reported_model_and_units(self):
        for model, rates in CHAT_MODELS.items():
            with self.subTest(model=model):
                response = {
                    "model": model,
                    "usage": {"input_tokens": 1500, "output_tokens": 200},
                }
                expected = (1500 * rates[0] + 200 * rates[1]) / 1_000_000
                self.assertAlmostEqual(
                    usage_receipt(response)["estimated_usd"], expected
                )

    def test_unpriced_usage_stays_unknown(self):
        ordinary = {"input_tokens": 1000, "output_tokens": 50}
        for model, usage in [
            ("unknown", ordinary),
            ("claude-haiku-5-5", {"input_tokens": 5}),
            ("claude-opus-5-5", {**ordinary, "cache_read_input_tokens": 50}),
            ("claude-opus-5-5", {**ordinary, "service_tier": "priority"}),
        ]:
            with self.subTest(model=model, usage=usage):
                self.assertIsNone(
                    usage_receipt({"model": model, "usage": usage})["estimated_usd"]
                )

    def test_context_and_structured_output_for_both_models(self):
        context = {"current_collection": "rail", "requirements": {"month": "2025-12"}}
        fields = {
            "topics": ["rail"],
            "reply": "I kept late arrivals.",
            "over_15_minutes": True,
        }
        for model in CHAT_MODELS:
            response = {
                "model": model,
                "stop_reason": "end_turn",
                "usage": {"input_tokens": 500, "output_tokens": 35},
                "content": [{"type": "text", "text": json.dumps(fields)}],
            }
            with (
                self.subTest(model=model),
                patch("server.credential", return_value="fixture"),
                patch("server.request_json", return_value=response) as request,
            ):
                result = parse_brief("Only the late arrivals", model, context)
                body = request.call_args.args[2]
                self.assertEqual(body["model"], model)
                self.assertEqual(body["output_config"]["format"]["type"], "json_schema")
                self.assertNotIn("tool_choice", body)
                self.assertEqual(
                    json.loads(body["messages"][0]["content"])["workspace"], context
                )
                self.assertEqual(result["topics"], ["rail"])
                self.assertEqual(result["usage"]["output_tokens"], 35)
