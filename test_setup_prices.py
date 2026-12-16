"""Offline setup checks. Every price and response here is fictional."""

import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import UTC, datetime, timedelta
from email.message import Message
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import setup_prices as setup

REGION = "eastus"
SIZE = "Standard_D2s_v5"
NONCOMMERCIAL = ("usgovvirginia", "usgovtexas", "usdodeast", "usdodcentral",
                 "chinaeast2", "chinanorth3", "USGovArizona", "USDoDEast", "ChinaNorth")
QUOTE_MESSAGE = r"Commercial Cloud.*authorized quote.*planner"
NOW = datetime(2025, 6, 1, tzinfo=UTC)
VM = {
    "serviceName": "Virtual Machines", "serviceFamily": "Compute",
    "armRegionName": REGION, "armSkuName": SIZE, "type": "Consumption",
    "productName": "Virtual Machines Dsv5 Series", "meterName": "D2s v5", "skuName": SIZE,
    "currencyCode": "USD", "unitOfMeasure": "1 Hour", "isPrimaryMeterRegion": True,
    "retailPrice": 7.654321, "unitPrice": 7.654321, "tierMinimumUnits": 0,
    "effectiveStartDate": "2025-01-01T00:00:00Z",
}


def page(*items):
    return {
        "BillingCurrency": "USD", "CustomerEntityId": "Default", "CustomerEntityType": "Retail",
        "Items": list(items), "Count": len(items), "NextPageLink": None,
    }


def select(data):
    payload = setup.decode(json.dumps(data).encode())
    return setup.select_rate(payload, REGION, SIZE, NOW)


class SelectionTests(unittest.TestCase):
    def test_noncommercial_region_cannot_use_even_an_exact_primary_meter(self):
        for region in NONCOMMERCIAL:
            data = setup.decode(json.dumps(page(dict(VM, armRegionName=region))).encode())
            with self.subTest(region=region), self.assertRaisesRegex(ValueError, QUOTE_MESSAGE):
                setup.select_rate(data, region, SIZE, NOW)

    def test_only_base_meter_and_retail_rate(self):
        windows = dict(VM, productName=VM["productName"] + " Windows")
        spot = dict(VM, meterName="D2s v5 Spot", skuName=SIZE + " Spot")
        low = dict(VM, meterName="D2s v5 Low Priority", skuName=SIZE + " Low Priority")
        base = dict(VM, savingsPlan=[{"retailPrice": 3.765432}])
        self.assertEqual(select(page(windows, spot, base, low)), VM["retailPrice"])
        self.assertEqual(select(page(dict(base, skuName="D2s v5"))), VM["retailPrice"])

    def test_no_guessing_or_deduplication(self):
        for data in (page(), page(VM, VM), page(VM, dict(VM, unitPrice=11, retailPrice=11))):
            with self.subTest(data=data), self.assertRaises(ValueError):
                select(data)

    def test_selected_offer_must_cover_the_whole_cache_window(self):
        short = dict(VM, effectiveEndDate="2025-06-01T23:59:59.999999Z")
        with self.assertRaisesRegex(ValueError, "24-hour cache"):
            select(page(short))
        windows = dict(short, productName=VM["productName"] + " Windows")
        for end in ("2025-06-02T00:00:00Z", "2025-06-02T00:00:00.000001Z"):
            with self.subTest(end=end):
                self.assertEqual(select(page(windows, dict(VM, effectiveEndDate=end))), VM["retailPrice"])

    def test_mismatched_or_incomplete_envelope(self):
        for key, value in {
            "BillingCurrency": "EUR", "CustomerEntityId": "custom", "CustomerEntityType": "private",
            "Count": True, "NextPageLink": "https://invalid.example/", "Items": {},
        }.items():
            with self.subTest(key=key), self.assertRaises(ValueError):
                select({**page(VM), key: value})
            with self.subTest(missing=key), self.assertRaises(ValueError):
                select({k: v for k, v in page(VM).items() if k != key})
        for data in ([], page(None), {**page(VM), "Count": 2}):
            with self.subTest(data=data), self.assertRaises(ValueError):
                select(data)

    def test_incomplete_meter(self):
        for key in VM:
            with self.subTest(missing=key), self.assertRaises(ValueError):
                select(page({k: v for k, v in VM.items() if k != key}))

    def test_wrong_meter_or_date(self):
        invalid = {
            "serviceName": ["Dedicated Host"], "serviceFamily": ["Storage"],
            "armSkuName": ["Standard_D4s_v5"], "armRegionName": ["westus"],
            "type": ["DevTestConsumption", "Reservation"], "reservationTerm": ["1 Year"],
            "productName": ["Virtual Machines Dsv5 Series Windows", "Virtual Machines DSv3 Series",
                            "Dedicated Host", "Virtual Machines Dsv5 Series Red Hat"],
            "meterName": ["D2s v5 Spot", "D2s v5 Low Priority"], "skuName": [SIZE + " Spot"],
            "currencyCode": ["EUR"], "unitOfMeasure": ["1 Month"],
            "isPrimaryMeterRegion": [1, False], "tierMinimumUnits": [False, 1],
            "unitPrice": [7.654322], "effectiveEndDate": ["2025-06-01T00:00:00Z", "invalid"],
            "effectiveStartDate": ["2025-06-01T00:00:01Z", "2025-02-29T00:00:00Z", "2025-01-01", 1],
        }
        for key, values in invalid.items():
            for value in values:
                with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                    select(page({**VM, key: value}))

    def test_no_price_coercion_or_rounding(self):
        for amount in (None, "1", True, 0, -1, 1001, 7.6543219, float("nan"), float("inf")):
            with self.subTest(amount=amount), self.assertRaises(ValueError):
                select(page(dict(VM, retailPrice=amount, unitPrice=amount)))
        with self.assertRaises(ValueError):
            setup.rate(setup.decode(b"7.65432100000000000001"))

    def test_duplicate_json_keys(self):
        with self.assertRaises(ValueError):
            setup.decode(b'{"compute": 1, "compute": 2}')


class SetupTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(directory).resolve() / ".price-cache" / "compute.json"
        self.enterContext(patch.object(setup, "CACHE", self.path))
        self.enterContext(redirect_stdout(io.StringIO()))
        self.enterContext(redirect_stderr(io.StringIO()))
        self.connection = self.enterContext(patch.object(setup, "HTTPSConnection"))
        self.client = self.connection.return_value
        self.response = self.client.getresponse.return_value.__enter__.return_value
        self.response.status = 200
        self.response.headers = Message()
        self.response.headers["Content-Type"] = "application/json; charset=utf-8"
        self.response.length = 0
        self.response.read.return_value = json.dumps(page(VM)).encode()

    def test_exact_query_and_minimal_local_file(self):
        self.assertEqual(setup.main(["--region", REGION, "--sku", SIZE]), 0)
        self.connection.assert_called_once_with("prices.azure.com", timeout=20)
        method, url = self.client.request.call_args.args
        self.assertEqual(method, "GET")
        self.assertEqual(urlsplit(url).path, "/api/retail/prices")
        query = parse_qs(urlsplit(url).query)
        self.assertEqual(query["meterRegion"], ["'primary'"])
        self.assertEqual(query["currencyCode"], ["'USD'"])
        self.assertEqual(query["$filter"], [
            ("serviceName eq 'Virtual Machines' and armRegionName eq 'eastus' "
             "and priceType eq 'Consumption' and armSkuName eq 'Standard_D2s_v5'")
        ])
        result = json.loads(self.path.read_text())
        self.assertLessEqual(setup.timestamp(result.pop("fetchedAt")), datetime.now(UTC))
        self.assertEqual(result, {"schema": 1, "currency": "USD", "region": REGION, "sku": SIZE,
                                  "compute": VM["retailPrice"]})

    def test_bad_inputs_never_reach_api(self):
        for args in (["--sku", SIZE + "' or 1 eq 1"], ["--region", "eastus&$skip=2"],
                     ["--region", "eastus\n"], ["--sku", "../../cache"]):
            with self.subTest(args=args), self.assertRaises(SystemExit):
                setup.main(args)
        self.connection.assert_not_called()

    def test_direct_fetch_rejects_noncommercial_regions_before_connecting(self):
        for region in NONCOMMERCIAL:
            with self.subTest(region=region), self.assertRaisesRegex(ValueError, QUOTE_MESSAGE):
                setup.fetch(region, SIZE)
        self.connection.assert_not_called()

    def test_unsupported_cloud_never_reuses_or_replaces_a_matching_cache(self):
        self.path.parent.mkdir()
        now = datetime.now(UTC)
        for region in NONCOMMERCIAL:
            saved = json.dumps({"schema": 1, "currency": "USD", "region": region, "sku": SIZE,
                                "compute": VM["retailPrice"], "fetchedAt": now.strftime("%Y-%m-%dT%H:%M:%SZ")})
            self.path.write_text(saved)
            with self.subTest(region=region):
                self.assertFalse(setup.fresh(region, SIZE, now))
            for flags in ([], ["--refresh"]):
                with self.subTest(region=region, flags=flags), redirect_stderr(io.StringIO()) as error:
                    with patch.object(setup, "fresh") as cached, self.assertRaises(SystemExit) as stopped:
                        setup.main(["--region", region, *flags])
                    self.assertEqual(stopped.exception.code, 2)
                    self.assertRegex(error.getvalue(), QUOTE_MESSAGE)
                    cached.assert_not_called()
                    self.assertEqual(self.path.read_text(), saved)
        self.connection.assert_not_called()

    def test_cache_path_cannot_point_outside_project(self):
        with patch.object(Path, "resolve", return_value=self.path.parent.parent / "other.json"):
            self.assertEqual(setup.main(["--refresh"]), 1)
        self.connection.assert_not_called()
        self.assertFalse(self.path.exists())

    def test_non_json_content_type(self):
        self.response.headers.replace_header("Content-Type", "text/html")
        self.assertEqual(setup.main([]), 1)
        self.response.read.assert_not_called()
        self.assertFalse(self.path.exists())

    def test_cache_hit_and_refresh(self):
        self.assertEqual(setup.main([]), 0)
        self.assertEqual(setup.main([]), 0)
        self.assertEqual(self.connection.call_count, 1)
        self.assertEqual(setup.main(["--refresh"]), 0)
        self.assertEqual(self.connection.call_count, 2)

    def test_short_offer_never_creates_or_replaces_a_cache_file(self):
        short = dict(VM, effectiveEndDate="2025-06-01T12:00:00Z")
        boundary = dict(VM, effectiveEndDate="2025-06-02T00:00:00Z")
        with patch.object(setup, "datetime", wraps=datetime) as clock:
            clock.now.return_value = NOW.replace(microsecond=750000)
            self.response.read.return_value = json.dumps(page(short)).encode()
            with redirect_stderr(io.StringIO()) as error:
                self.assertEqual(setup.main([]), 1)
            self.assertIn("direct price response into the planner or refresh later", error.getvalue())
            self.assertFalse(self.path.exists())

            self.response.read.return_value = json.dumps(page(boundary)).encode()
            self.assertEqual(setup.main([]), 0)
            saved = self.path.read_bytes()
            self.assertEqual(json.loads(saved)["fetchedAt"], "2025-06-01T00:00:00Z")
            self.response.read.return_value = json.dumps(page(short)).encode()
            self.assertEqual(setup.main(["--refresh"]), 1)
            self.assertEqual(self.path.read_bytes(), saved)

    def test_only_valid_same_query_under_one_day_is_fresh(self):
        entry = {"schema": 1, "currency": "USD", "region": REGION, "sku": SIZE,
                 "compute": VM["retailPrice"], "fetchedAt": "2025-06-01T00:00:00Z"}
        self.path.parent.mkdir()
        self.path.write_text(json.dumps(entry))
        self.assertTrue(setup.fresh(REGION, SIZE, NOW + timedelta(seconds=86399)))
        self.assertFalse(setup.fresh(REGION, SIZE, NOW + timedelta(days=1)))
        self.assertFalse(setup.fresh(REGION, SIZE, NOW - timedelta(seconds=1)))
        self.assertFalse(setup.fresh("westus", SIZE, NOW))
        self.assertFalse(setup.fresh(REGION, "Standard_D4s_v5", NOW))
        for override in ({"schema": True}, {"currency": "EUR"}, {"raw": {}}, {"compute": True},
                         {"compute": -1}, {"compute": 7.6543215}, {"fetchedAt": "bad"}):
            with self.subTest(override=override):
                self.path.write_text(json.dumps({**entry, **override}))
                self.assertFalse(setup.fresh(REGION, SIZE, NOW))
        self.path.write_text("broken")
        self.assertEqual(setup.main([]), 0)
        self.connection.assert_called_once()

    def test_incomplete_or_bad_responses_do_not_replace_cache(self):
        self.assertEqual(setup.main([]), 0)
        saved = self.path.read_bytes()
        self.client.request.reset_mock()
        for body in (b"", b"\xff", b'{"Items":[],"Items":[]}', b"x" * (setup.MAX_BYTES + 1),
                     json.dumps({**page(VM), "NextPageLink": "https://invalid.example/"}).encode()):
            self.response.read.return_value = body
            self.assertEqual(setup.main(["--refresh"]), 1)
            self.assertEqual(self.path.read_bytes(), saved)
        self.assertEqual(self.client.request.call_count, 5)

    def test_redirect_download_failure_and_atomic_write_failure(self):
        self.response.status = 302
        self.response.headers["Location"] = "https://invalid.example/"
        self.assertEqual(setup.main([]), 1)
        self.client.request.assert_called_once()
        self.response.status = 200
        self.response.length = 2
        self.assertEqual(setup.main([]), 1)
        self.response.length = 0
        self.response.read.side_effect = TimeoutError()
        self.assertEqual(setup.main([]), 1)
        self.assertFalse(self.path.exists())
        self.response.read.side_effect = None
        self.path.parent.mkdir(exist_ok=True)
        self.path.write_text("prior file")
        with patch.object(Path, "replace", side_effect=PermissionError()):
            self.assertEqual(setup.main(["--refresh"]), 1)
        self.assertEqual(self.path.read_text(), "prior file")
        self.assertEqual(list(self.path.parent.iterdir()), [self.path])


if __name__ == "__main__":
    unittest.main()
