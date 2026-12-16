"""Offline tests for the first-charge audit. Only synthetic prices are used."""

import io
import json
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import call, patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

import check_guide_prices as audit


def offer(meter="Example", region="eastus", *, usage=1, quantity=1, **rule):
    return {
        "row": {
            "service": "Fictional",
            "name": "Private example",
            "region": region,
            "usage": usage,
            "quantity": quantity,
        },
        "vm": False,
        "rule": {"meter": meter, **rule},
    }


def tier(start, rate):
    return {"tierMinimumUnits": start, "retailPrice": rate}


PAGE = {"Count": 1, "Items": [tier(0, 0.25)], "NextPageLink": None}
URL = "https://prices.azure.com/api/retail/prices"


class GuidePriceTests(unittest.TestCase):
    def test_primary_region_vm_and_pair_filters_keep_all_examples(self):
        source = offer("A's & B")
        vm = {**source, "vm": True}
        inputs = [
            source,
            offer("A's & B", usage=4),
            vm,
            {**vm, "row": {**vm["row"], "service": "Batch"}},
            offer("Regional", regionalPair=True),
            offer(region="Nonregional"),
            offer(region="Global"),
        ]
        batches = list(audit.groups(inputs))
        self.assertEqual(
            [cases for cases, _ in batches],
            [inputs[:4], inputs[4:5], inputs[5:6], inputs[6:]],
        )
        for (_, url), location in zip(
            batches, ["eastus", "pair", "", "Global"], strict=True
        ):
            parts = urlsplit(url)
            self.assertEqual(parts.scheme + "://" + parts.netloc + parts.path, URL)
            params = parse_qs(parts.query, strict_parsing=True)
            self.assertEqual(params["currencyCode"], ["'USD'"])
            self.assertEqual(params["api-version"], ["2023-01-01-preview"])
            (predicate,) = params["$filter"]
            self.assertIn("priceType eq 'Consumption'", predicate)
            self.assertNotIn("Private example", predicate)
            if location == "pair":
                self.assertNotIn("meterRegion", params)
                self.assertIn(
                    "(armRegionName eq 'Global' or armRegionName eq 'eastus')",
                    predicate,
                )
            else:
                self.assertEqual(params["meterRegion"], ["'primary'"])
                self.assertIn("armRegionName eq '" + location + "'", predicate)
            if location == "eastus":
                self.assertEqual(predicate.count("meterName eq 'A''s & B'"), 1)
                self.assertEqual(predicate.count("armSkuName eq 'Standard_D2s_v5'"), 1)

    def test_batch_limit_counts_distinct_filters_not_rows(self):
        cases = [offer(str(i)) for i in range(16)] + [offer("0", usage=3)]
        first, last = audit.groups(cases)
        self.assertEqual(first[0], [cases[0], cases[-1], *cases[1:15]])
        self.assertEqual(last[0], [cases[15]])
        self.assertEqual(
            parse_qs(urlsplit(first[1]).query)["$filter"][0].count("meterName eq"), 15
        )

    def test_unexpected_pack_or_grant_cannot_self_validate(self):
        case = offer(apiUnit="1 Hour", priceUnits=3600)
        case["row"]["service"] = "Container Instances"
        audit.validate_conversion(case)
        case["rule"]["priceUnits"] = 60
        with self.assertRaisesRegex(ValueError, "conversion"):
            audit.validate_conversion(case)
        grant = offer(publishedGrant=True, thresholds=[4000])
        grant["row"]["service"] = "Logic Apps"
        audit.validate_conversion(grant)
        grant["rule"]["thresholds"] = [4100]
        with self.assertRaisesRegex(ValueError, "grant"):
            audit.validate_conversion(grant)

    def test_price_units_and_multipliers_round_only_the_extended_cost(self):
        # Two 900-second replicas at $2.01/hour give exactly 100.5 cents.
        self.assertEqual(
            audit.monthly(
                offer(usage=900, quantity=2, priceUnits=3600), [tier(0, 2.01)]
            ),
            101,
        )
        self.assertEqual(
            audit.monthly(offer(usage=7, quantity=2, priceUnits=31), [tier(0, 31)]),
            1400,
        )
        self.assertEqual(
            audit.monthly(
                offer(usage=0.25, quantity=4, multiplier=730), [tier(0, 0.01)]
            ),
            730,
        )
        self.assertEqual(
            audit.monthly(offer(usage=0.1, quantity=3), [tier(0, 0.15)]), 5
        )

    def test_bands_are_in_native_api_units_and_rounded_once(self):
        # A tenth of a million operations is one 100K pack. The next
        # two packs cost 0.4 cents each and subsequent packs 0.1 cents.
        prices = [tier(0, 0), tier(1, 0.004), tier(3, 0.001)]
        for usage, cents in [(0.1, 0), (0.2, 0), (0.3, 1), (0.9, 1), (1, 2)]:
            with self.subTest(usage=usage):
                self.assertEqual(
                    audit.monthly(offer(usage=usage, multiplier=10), prices), cents
                )

    def test_published_grant_applies_once_before_tier_conversion(self):
        case = offer(usage=2500, quantity=2, publishedGrant=True, thresholds=[4000])
        self.assertEqual(audit.monthly(case, [tier(0, 0.01)]), 1000)
        free = offer(usage=3000, publishedGrant=True, thresholds=[4000])
        self.assertEqual(audit.monthly(free, [tier(0, 0.01)]), 0)
        # An actual zero API tier already grants those 4000 actions.
        ordinary = offer(usage=5000, freeFirst=True, thresholds=[4000])
        self.assertEqual(audit.monthly(ordinary, [tier(0, 0), tier(4000, 0.01)]), 1000)
        # 0.5 million total minus a 0.1 million grant leaves four
        # 100K packs. Only the final pack reaches the second price.
        converted = offer(
            usage=0.25,
            quantity=2,
            publishedGrant=True,
            thresholds=[0.1, 0.4],
            multiplier=10,
        )
        self.assertEqual(audit.monthly(converted, [tier(0, 0.25), tier(3, 0.15)]), 90)


class LiveSafetyTests(unittest.TestCase):
    def setUp(self):
        self.load = self.enterContext(
            patch.object(audit, "load", return_value=json.dumps(PAGE))
        )
        self.sleep = self.enterContext(patch.object(audit.time, "sleep"))
        self.planner = self.enterContext(patch.object(audit, "planner"))
        self.output = self.enterContext(redirect_stdout(io.StringIO()))
        self.enterContext(redirect_stderr(io.StringIO()))

    @staticmethod
    def run_cli(*args):
        with patch("sys.argv", ["check_guide_prices.py", *args]):
            audit.main()

    def test_no_live_request_without_opt_in_or_outside_batch_range(self):
        self.planner.return_value = [offer()]
        for args in [[], ["--live", "--batch", "0"], ["--live", "--batch", "2"]]:
            with self.subTest(args=args), self.assertRaises(SystemExit) as error:
                self.run_cli(*args)
            self.assertEqual(error.exception.code, 2)
        self.load.assert_not_called()
        self.sleep.assert_not_called()

    def test_quote_discovery_does_not_print_prices_or_consume_inventory(self):
        record = dict(
            PAGE["Items"][0],
            serviceName="Microsoft Entra",
            productName="Microsoft Entra External ID",
            meterName="Different offer",
            unitOfMeasure="1/Month",
            retailPrice=9.123456,
        )
        self.load.return_value = json.dumps({**PAGE, "Items": [record]})
        self.run_cli("--live", "--candidates")
        self.planner.assert_not_called()
        self.assertIn("Different offer", self.output.getvalue())
        self.assertNotIn("9.123456", self.output.getvalue())
        url = self.load.call_args.args[0]
        predicate = parse_qs(urlsplit(url).query)["$filter"][0]
        self.assertIn("serviceName eq 'Microsoft Entra'", predicate)
        self.assertIn("productName eq 'Power BI Pro'", predicate)

    def test_selected_batch_fetches_only_its_catalog_filter(self):
        one, two = offer(), offer(region="Global")
        self.planner.side_effect = [
            [one, two],
            [{"service": "Fictional", "schedule": PAGE["Items"], "cents": 25}],
        ]
        self.run_cli("--live", "--batch", "2")
        self.load.assert_called_once_with(
            next(audit.groups([two]))[1], "application/json"
        )
        self.planner.assert_called_with("check", {"page": PAGE, "cases": [two]})
        self.sleep.assert_not_called()

    def test_later_success_cannot_hide_an_incomplete_batch(self):
        self.planner.side_effect = [
            [offer(), offer(region="Global")],
            [{"service": "Fictional", "schedule": PAGE["Items"], "cents": 25}],
        ]
        self.load.side_effect = [json.dumps({**PAGE, "Count": 2}), json.dumps(PAGE)]
        with self.assertRaises(SystemExit) as error:
            self.run_cli("--live")
        self.assertEqual(error.exception.code, 1)
        self.assertEqual(self.load.call_count, 2)
        self.sleep.assert_called_once_with(35)
        self.assertIn("1/2 checked successfully", self.output.getvalue())

    def test_no_success_on_service_cost_or_result_count_mismatch(self):
        valid = {"service": "Fictional", "schedule": PAGE["Items"], "cents": 25}
        for bad in [
            [{**valid, "service": "Other"}],
            [{**valid, "cents": 24}],
            [{"error": "Ambiguous"}],
            [],
            [valid, valid],
        ]:
            self.planner.side_effect = [[offer()], bad]
            with self.subTest(result=bad), self.assertRaises(SystemExit) as error:
                self.run_cli("--live")
            self.assertEqual(error.exception.code, 1)

    def test_refuses_incomplete_response_without_following_links(self):
        for change in [{"Count": 2}, {"NextPageLink": "https://example.invalid/next"}]:
            self.load.return_value = json.dumps({**PAGE, **change})
            with (
                self.subTest(change=change),
                self.assertRaisesRegex(ValueError, "Incomplete"),
            ):
                audit.read_page(URL)
            self.load.assert_called_once_with(URL, "application/json")
            self.load.reset_mock()
        self.sleep.assert_not_called()

    def test_item_list_and_integer_count_must_be_genuine(self):
        # These all pass a simple Count == len(Items) check in Python.
        for change in [
            {"Count": True},
            {"Count": 1.0},
            {"Items": {"fake": 1}},
            {"Items": "x"},
        ]:
            self.load.return_value = json.dumps({**PAGE, **change})
            with self.subTest(change=change), self.assertRaises(ValueError):
                audit.read_page(URL)
        self.sleep.assert_not_called()

    def test_one_throttle_retry_respects_server_delay_and_minimum(self):
        for headers, delay in [
            ({}, 90),
            ({"Retry-After": "1"}, 90),
            ({"Retry-After": "120"}, 120),
        ]:
            with self.subTest(headers=headers):
                self.load.side_effect = [
                    HTTPError(URL, 429, "Busy", headers, None),
                    json.dumps(PAGE),
                ]
                self.assertEqual(audit.read_page(URL), PAGE)
                self.assertEqual(
                    self.load.call_args_list, [call(URL, "application/json")] * 2
                )
                self.sleep.assert_called_once_with(delay)
                self.load.reset_mock()
                self.sleep.reset_mock()

    def test_stops_after_second_throttle_or_any_other_http_error(self):
        for code, attempts in [(429, 2), (403, 1), (503, 1)]:
            self.load.side_effect = HTTPError(URL, code, "Unavailable", {}, None)
            with self.subTest(code=code), self.assertRaises(HTTPError):
                audit.read_page(URL)
            self.assertEqual(self.load.call_count, attempts)
            self.assertEqual(self.sleep.call_count, attempts - 1)
            self.load.reset_mock()
            self.sleep.reset_mock()


if __name__ == "__main__":
    unittest.main()
