"""Offline safety and consistency checks for the regional audit."""

import io
import json
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

import check_guide_regions as audit
from render_guide_regions import records, report, website


class RegionalAuditTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = audit.node("catalog")
        cls.cases = cls.catalog["definitions"]
        cls.codes = cls.catalog["codes"]
        cls.by_name = {c["row"]["service"]: c for c in cls.cases}

    def test_fixed_and_regional_filters_do_not_mix_or_send_user_data(self):
        self.assertEqual(len(self.codes), 60)
        self.assertEqual(len(self.cases), 131)
        self.assertEqual(len(self.catalog["quotes"]), 4)
        self.assertEqual(sum(not c["fixed"] for c in self.cases), 81)
        seen = []
        for group in audit.batches(self.cases):
            params = parse_qs(urlsplit(audit.url_for(group)).query)
            predicate = params["$filter"][0]
            self.assertIn("priceType eq 'Consumption'", predicate)
            self.assertLessEqual(predicate.count(" eq "), 16)
            self.assertNotIn("Example scope", predicate)
            for case in group:
                self.assertIn(audit.clause(case), predicate)
                self.assertEqual(
                    bool(case.get("rule", {}).get("regionalPair")),
                    "meterRegion" not in params,
                )
                self.assertEqual(case["fixed"], "armRegionName eq" in predicate)
                seen.append(case["row"]["service"])
        self.assertCountEqual(seen, self.by_name.keys())
        self.assertIn(
            "armRegionName eq ''",
            parse_qs(urlsplit(audit.url_for([self.by_name["DNS"]])).query)["$filter"][
                0
            ],
        )

    def test_skip_fixed_offer_outside_of_billing_region(self):
        cases = [self.by_name["Communication Services"], self.by_name["Managed Disks"]]
        page = {
            "NextPageLink": None,
            "Count": 0,
            "Items": [],
            "BillingCurrency": "USD",
            "CustomerEntityType": "Retail",
            "CustomerEntityId": "Default",
        }
        results = audit.evaluate(cases, page, self.codes)
        self.assertEqual(len(results), 61)
        self.assertEqual(results[("Communication Services", "eastus")], "missing")
        self.assertNotIn(("Communication Services", "eastus2"), results)
        self.assertEqual(results[("Managed Disks", "westus")], "missing")
        with self.assertRaises(ValueError):
            audit.evaluate(cases, {**page, "NextPageLink": "unread"}, self.codes)

    def test_split_paged_requests_before_evaluation(self):
        cases = [self.by_name["Managed Disks"], self.by_name["App Service"]]
        with (
            patch.object(
                audit, "read_page", side_effect=[ValueError("Check pagination"), {}, {}]
            ) as read,
            patch.object(
                audit, "evaluate", side_effect=[{"a": 1}, {"b": 1}]
            ) as evaluate,
            redirect_stdout(io.StringIO()),
        ):
            self.assertEqual(
                audit.fetch(cases, self.codes, lambda: None), {"a": 1, "b": 1}
            )
            self.assertEqual(read.call_count, 3)
            self.assertEqual(evaluate.call_count, 2)

    def test_cost_and_status_integrity(self):
        case = self.by_name["Communication Services"]
        example = {
            "status": "verified",
            "service": "Communication Services",
            "region": "eastus",
            "schedule": [{"tierMinimumUnits": 0, "retailPrice": 0.42}],
            "cents": 1,
        }
        for values in (
            [],
            [example],
            [{**example, "region": "other", "status": "held"}],
            [{**example, "status": "missing"}] * 2,
        ):
            with (
                self.subTest(values=values),
                patch.object(audit, "node", return_value=values),
                self.assertRaises(ValueError),
            ):
                audit.evaluate([case], {}, self.codes)

    def test_one_overflow_or_failed_subquery_leaves_prior_match_intact(self):
        cases = [self.by_name["Managed Disks"], self.by_name["App Service"]]
        with (
            patch.object(
                audit,
                "read_page",
                side_effect=[ValueError("pagination"), {}, ValueError("pagination")],
            ),
            patch.object(
                audit,
                "evaluate",
                return_value={("Managed Disks", "eastus"): "verified"},
            ) as check,
            redirect_stdout(io.StringIO()),
        ):
            result = audit.fetch(cases, ["eastus"], lambda: None)
        self.assertEqual(check.call_count, 1)
        self.assertEqual(
            result,
            {
                ("Managed Disks", "eastus"): "verified",
                ("App Service", "eastus"): "unchecked",
            },
        )

    def test_partial_snapshot_labels_remaining_locations_unchecked(self):
        fixed = self.by_name["Communication Services"]
        catalog = {
            "codes": self.codes,
            "definitions": [fixed, self.by_name["Functions"]],
        }
        snapshots = []
        with (
            patch.object(
                audit,
                "fetch",
                side_effect=[
                    {("Communication Services", "eastus"): "verified"},
                    {("Functions", "Global"): "held"},
                ],
            ),
            redirect_stdout(io.StringIO()),
        ):
            audit.audit(
                catalog, checkpoint=lambda evidence: snapshots.append(evidence.copy())
            )
        self.assertEqual(len(snapshots), 2)
        self.assertEqual(snapshots[0][("Functions", "Global")], "unchecked")
        self.assertEqual(snapshots[1][("Functions", "Global")], "held")
        self.assertEqual(snapshots[1][("Communication Services", "eastus")], "verified")

    def test_retry_reduces_filter_size_and_keeps_verified_regions(self):
        fixed = [c for c in self.cases if c["row"]["region"] == "Global"][:10]
        self.assertEqual(len(list(audit.batches(fixed, retry=True))), 2)
        vm = self.by_name["Virtual Machines"]
        catalog = {"codes": ["eastus", "westus"], "definitions": [vm]}
        prior = {
            "date": "2026-01-01",
            "rows": [
                ["Virtual Machines", "eastus", "verified"],
                ["Virtual Machines", "westus", "unchecked"],
            ],
        }
        with (
            patch.object(audit, "node", return_value=prior),
            patch.object(audit, "read_page", side_effect=TimeoutError()),
            redirect_stdout(io.StringIO()),
        ):
            statuses = audit.audit(catalog, retry_date=prior["date"])
        self.assertEqual(statuses[("Virtual Machines", "eastus")], "verified")
        self.assertEqual(statuses[("Virtual Machines", "westus")], "unchecked")

    def test_only_explicit_opt_in_may_query(self):
        for args in [[], ["--write"], ["--live", "--batch", "1", "--write"]]:
            with (
                self.subTest(args=args),
                patch("sys.argv", ["check_guide_regions.py", *args]),
                patch.object(audit, "read_page") as fetch,
                redirect_stderr(io.StringIO()),
                self.assertRaises(SystemExit),
            ):
                audit.main()
            fetch.assert_not_called()

    def test_failed_request_marks_unknown_and_retry_preserves_successes(self):
        fixed = self.by_name["Communication Services"]
        catalog = {
            "codes": self.codes,
            "definitions": [fixed, self.by_name["Functions"]],
        }
        prior = {
            "date": "2026-01-01",
            "rows": [
                ["Communication Services", "eastus", "unchecked"],
                ["Functions", "Global", "verified"],
            ],
        }
        error = HTTPError("https://prices.azure.com/", 429, "rate-limited", {}, None)
        with (
            patch.object(audit, "node", return_value=prior),
            patch.object(audit, "read_page", side_effect=error) as fetch,
            redirect_stdout(io.StringIO()),
        ):
            with self.assertRaises(ValueError):
                audit.resume(catalog, "2026-01-02")
            result = audit.audit(catalog, retry_date=prior["date"])
            self.assertEqual(fetch.call_count, 1)
            self.assertEqual(fetch.call_args.args[0], audit.url_for([fixed]))
            self.assertEqual(result[("Communication Services", "eastus")], "unchecked")
            self.assertEqual(result[("Functions", "Global")], "verified")

    def test_render_only_pinned_dimensions_and_statuses(self):
        catalog = {
            "codes": ["eastus", "westus"],
            "definitions": [self.by_name["Managed Disks"], self.by_name["Functions"]],
            "quotes": self.catalog["quotes"],
        }
        states = {
            ("Managed Disks", "eastus"): "verified",
            ("Managed Disks", "westus"): "held",
            ("Functions", "Global"): "missing",
        }
        for broken in ({}, {**states, ("Unknown", "Global"): "held"}):
            with self.assertRaises((KeyError, ValueError)):
                records(catalog, broken)
        items = records(catalog, states)
        data = website(catalog, items, "2026-01-01")
        self.assertIn(json.dumps("VH"), data)
        self.assertNotIn("retailPrice", data)
        self.assertNotIn("meterName", data)
        self.assertIn(
            "| westus | 0 | 0 | 1 | 0 |", report(catalog, items, "2026-01-01")
        )

    def test_committed_report_matches_public_examples(self):
        snapshot = audit.node("existing")
        statuses = {
            (service, region): status for service, region, status in snapshot["rows"]
        }
        self.assertEqual(len(statuses), 4910)
        items = records(self.catalog, statuses)
        self.assertRegex(snapshot["date"], r"^\d{4}-\d{2}-\d{2}$")
        for path, render in (
            ("docs/guide-regions.js", website),
            ("REGIONAL-COVERAGE.md", report),
        ):
            self.assertEqual(
                (audit.ROOT / path).read_text(encoding="utf-8"),
                render(self.catalog, items, snapshot["date"]),
                path,
            )
