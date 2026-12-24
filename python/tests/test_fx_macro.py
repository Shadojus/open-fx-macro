from __future__ import annotations

import sys
import unittest
import urllib.request
from decimal import Decimal
from pathlib import Path
from unittest import mock

_SRC = str(Path(__file__).resolve().parents[1] / "src")
if _SRC not in sys.path:
    sys.path.insert(0, _SRC)

from shadojus_fx_macro import ecb_xml
from shadojus_fx_macro import (
    ALLOWLISTED_HOSTS,
    OFFICIAL_URLS,
    AllowedUrlResult,
    ParsedFxFeed,
    convert,
    create_fx_engine,
    fetch_allowed_text,
    get_rates,
    inflation_adjust,
    is_allowed_source_url,
    get_dataset_meta,
    list_countries,
    list_currencies,
    macro_snapshot,
    parse_ecb_xml,
    rate_series,
    resolve_rate,
    round_decimal,
)


class TestEcbXmlParsing(unittest.TestCase):
    """Test ECB eurofxref XML parsing across single and multi-date cubes with namespaces."""

    def test_parse_ecb_daily_xml(self) -> None:
        xml = """<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-02-23" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
    <gesmes:subject>Reference rates</gesmes:subject>
    <gesmes:Sender>
        <gesmes:name>European Central Bank</gesmes:name>
    </gesmes:Sender>
    <Cube>
        <Cube time="2026-03-31">
            <Cube currency="USD" rate="1.0821"/>
            <Cube currency="JPY" rate="164.71"/>
            <Cube currency="GBP" rate="0.8327"/>
            <Cube currency="CHF" rate="0.9575"/>
        </Cube>
    </Cube>
</gesmes:Envelope>"""
        feed = parse_ecb_xml(xml)
        self.assertIsInstance(feed, ParsedFxFeed)
        self.assertEqual(feed.base_currency, "EUR")
        self.assertEqual(feed.baseCurrency, "EUR")
        self.assertEqual(feed.source, "ecb-eurofxref")
        self.assertEqual(feed.dates, ["2026-03-31"])
        self.assertIn("2026-03-31", feed.rates)
        day_rates = feed.rates["2026-03-31"]
        self.assertEqual(day_rates["USD"], 1.0821)
        self.assertEqual(day_rates["JPY"], 164.71)
        self.assertEqual(day_rates["GBP"], 0.8327)
        self.assertEqual(day_rates["CHF"], 0.9575)

    def test_parse_ecb_hist_90d_xml(self) -> None:
        xml = """<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-02-23" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
    <Cube>
        <Cube time="2026-03-31">
            <Cube currency="USD" rate="1.0821"/>
            <Cube currency="JPY" rate="164.71"/>
        </Cube>
        <Cube time="2026-03-30">
            <Cube currency="USD" rate="1.0798"/>
            <Cube currency="JPY" rate="163.22"/>
        </Cube>
        <Cube time="2026-03-27">
            <Cube currency="USD" rate="1.0826"/>
            <Cube currency="JPY" rate="164.19"/>
        </Cube>
    </Cube>
</gesmes:Envelope>"""
        feed = parse_ecb_xml(xml)
        self.assertEqual(feed.source, "ecb-eurofxref")
        self.assertEqual(feed.dates, ["2026-03-27", "2026-03-30", "2026-03-31"])
        self.assertEqual(len(feed.rates), 3)
        self.assertEqual(feed.rates["2026-03-30"]["USD"], 1.0798)

    def test_missing_cube_elements_error(self) -> None:
        with self.assertRaises(ValueError) as ctx:
            parse_ecb_xml("<xml><nodata>test</nodata></xml>")
        self.assertIn("missing <Cube> elements", str(ctx.exception))

    def test_malformed_xml_syntax(self) -> None:
        with self.assertRaises(ValueError) as ctx:
            parse_ecb_xml("<Cube><unclosed>")
        self.assertIn("Invalid ECB XML", str(ctx.exception))

    def test_no_dated_rates_error(self) -> None:
        with self.assertRaises(ValueError) as ctx:
            parse_ecb_xml("<Cube><Cube></Cube></Cube>")
        self.assertIn("no dated currency rate cubes found", str(ctx.exception))


class TestSsrfAllowlistRejection(unittest.TestCase):
    """Test HTTPS allowlist security checks preventing SSRF, private IPs, and non-HTTPS protocols."""

    def test_allowlisted_urls_accepted(self) -> None:
        urls = [
            "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml",
            "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/rates_of_exchange",
            "https://api.frankfurter.app/latest",
            "https://api.frankfurter.dev/v1/latest",
            "https://api.statistiken.bundesbank.de/rest/data/BBEX3",
            "https://data.snb.ch/api/cube/devkum/data/csv/en",
            "https://api.worldbank.org/v2/country/US/indicator/FP.CPI.TOTL.ZG?format=json",
        ]
        for u in urls:
            res = is_allowed_source_url(u)
            self.assertTrue(res.allowed, f"URL should be allowed: {u}")
            self.assertTrue(bool(res))
            self.assertIsNone(res.reason)
            self.assertIsNotNone(res.host)

    def test_reject_non_https_protocols(self) -> None:
        disallowed = [
            "http://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml",
            "ftp://ftp.ecb.europa.eu/daily.xml",
            "file:///etc/passwd",
            "gopher://www.ecb.europa.eu/",
        ]
        for u in disallowed:
            res = is_allowed_source_url(u)
            self.assertFalse(res.allowed)
            self.assertFalse(bool(res))
            self.assertIn("Disallowed protocol", str(res.reason))

    def test_reject_credentials_in_url(self) -> None:
        res = is_allowed_source_url("https://admin:password@www.ecb.europa.eu/data.xml")
        self.assertFalse(res.allowed)
        self.assertIn("Credentials in URL are not allowed", str(res.reason))

    def test_reject_ssrf_private_ips_and_localhost(self) -> None:
        targets = [
            "https://127.0.0.1/evil",
            "https://localhost/admin",
            "https://169.254.169.254/latest/meta-data",
            "https://10.0.0.1/internal",
            "https://192.168.1.1/secret",
        ]
        for t in targets:
            res = is_allowed_source_url(t)
            self.assertFalse(res.allowed)
            self.assertIn("Host not in allowlist", str(res.reason))

    def test_reject_arbitrary_external_hosts(self) -> None:
        res = is_allowed_source_url("https://evil-hacker.com/eurofxref.xml")
        self.assertFalse(res.allowed)
        self.assertIn("Host not in allowlist", str(res.reason))

    def test_reject_invalid_inputs(self) -> None:
        self.assertFalse(is_allowed_source_url("").allowed)
        self.assertFalse(is_allowed_source_url("   ").allowed)
        self.assertFalse(is_allowed_source_url(None).allowed)

    def test_fetch_allowed_text_blocks_disallowed_url(self) -> None:
        with self.assertRaises(ValueError) as ctx:
            fetch_allowed_text("http://www.ecb.europa.eu/rates.xml")
        self.assertIn("Blocked source URL", str(ctx.exception))

    def test_redirects_stay_inside_allowlist(self) -> None:
        handler = ecb_xml._AllowlistedRedirectHandler()
        req = urllib.request.Request(OFFICIAL_URLS["ecb_daily"])
        for target in ("http://127.0.0.1/", "https://example.org/x", "http://www.ecb.europa.eu/x"):
            with self.assertRaises(ValueError) as ctx:
                handler.redirect_request(req, None, 302, "Found", {}, target)
            self.assertIn("Blocked source URL", str(ctx.exception))
        followed = handler.redirect_request(req, None, 302, "Found", {}, "https://www.ecb.europa.eu/moved.xml")
        self.assertEqual(followed.full_url, "https://www.ecb.europa.eu/moved.xml")

    def test_response_size_is_limited(self) -> None:
        resp = mock.MagicMock(status=200)
        resp.__enter__.return_value = resp
        resp.read.side_effect = lambda n: b"x" * n
        with mock.patch.object(ecb_xml, "_open_allowlisted", return_value=resp):
            with self.assertRaises(ValueError) as ctx:
                fetch_allowed_text(OFFICIAL_URLS["ecb_daily"], max_bytes=10)
        self.assertIn("exceeds 10 bytes", str(ctx.exception))

    def test_xml_with_document_type_is_rejected(self) -> None:
        with self.assertRaises(ValueError):
            parse_ecb_xml('<!DOCTYPE x [<!ENTITY a "b">]><x><Cube time="2026-03-31">&a;</Cube></x>')


class TestTriangularCrossRates(unittest.TestCase):
    """Test Decimal-based audit-grade triangular cross-currency conversions through EUR."""

    def test_direct_eur_to_usd(self) -> None:
        # ECB reference rate of 2026-03-31: 1 EUR = 1.1498 USD
        res = resolve_rate("EUR", "USD", date="2026-03-31")
        self.assertEqual(res.rate, 1.1498)
        self.assertAlmostEqual(res.inverse_rate, round(1 / 1.1498, 6), places=6)
        self.assertIsNone(res.triangulated_via)
        self.assertEqual(res.effective_rate_date, "2026-03-31")

    def test_inverse_usd_to_eur(self) -> None:
        res = resolve_rate("USD", "EUR", date="2026-03-31")
        self.assertAlmostEqual(res.rate, round(1 / 1.1498, 6), places=6)
        self.assertEqual(res.inverse_rate, 1.1498)
        self.assertIsNone(res.triangulated_via)

    def test_cross_rate_usd_to_jpy_triangulated(self) -> None:
        # ECB reference rates of 2026-03-31: 1 EUR = 1.1498 USD, 1 EUR = 183.39 JPY
        res = resolve_rate("USD", "JPY", date="2026-03-31")
        expected_rate = round(183.39 / 1.1498, 6)
        self.assertEqual(res.rate, expected_rate)
        self.assertEqual(res.triangulated_via, "EUR")

    def test_identity_rate_and_conversion(self) -> None:
        res_eur = resolve_rate("EUR", "EUR")
        self.assertEqual(res_eur.rate, 1.0)
        self.assertEqual(res_eur.inverse_rate, 1.0)
        self.assertIsNone(res_eur.triangulated_via)

        res_usd = resolve_rate("USD", "USD")
        self.assertEqual(res_usd.rate, 1.0)
        self.assertEqual(res_usd.inverse_rate, 1.0)

        conv = convert(500.5, "USD", "USD", decimals=2)
        self.assertEqual(conv.converted, 500.5)

    def test_audit_grade_conversion_precision(self) -> None:
        # 10,000 USD to JPY on 2026-03-31
        conv = convert(10000, "USD", "JPY", date="2026-03-31", decimals=2)
        # 10000 * 183.39 / 1.1498 = 1594973.03879... -> 1594973.04
        self.assertEqual(conv.converted, 1594973.04)
        self.assertEqual(conv.decimals, 2)
        self.assertEqual(conv.rounding_mode, "half-even")
        self.assertIsInstance(conv.amount_decimal, Decimal)
        self.assertIsInstance(conv.converted_decimal, Decimal)


class TestWeekendHolidayBackwardResolution(unittest.TestCase):
    """Test resolution of weekends and holidays backward to previous business days."""

    def test_holiday_resolution_2026_01_01(self) -> None:
        # 2026-01-01 (New Year's Day) is a holiday -> resolves to 2025-12-31 (1 day fallback)
        res = resolve_rate("EUR", "USD", date="2026-01-01")
        self.assertEqual(res.requested_date, "2026-01-01")
        self.assertEqual(res.effective_rate_date, "2025-12-31")
        self.assertEqual(res.fallback_days, 1)
        self.assertEqual(res.rate, 1.175)

    def test_weekend_sunday_resolution(self) -> None:
        # 2026-03-29 is Sunday -> resolves to 2026-03-27 Friday (2 days fallback)
        res = resolve_rate("EUR", "USD", date="2026-03-29")
        self.assertEqual(res.requested_date, "2026-03-29")
        self.assertEqual(res.effective_rate_date, "2026-03-27")
        self.assertEqual(res.fallback_days, 2)
        self.assertEqual(res.rate, 1.1517)

    def test_weekend_saturday_resolution(self) -> None:
        # 2026-03-28 is Saturday -> resolves to 2026-03-27 Friday (1 day fallback)
        res = resolve_rate("EUR", "USD", date="2026-03-28")
        self.assertEqual(res.requested_date, "2026-03-28")
        self.assertEqual(res.effective_rate_date, "2026-03-27")
        self.assertEqual(res.fallback_days, 1)

    def test_regular_business_day_no_fallback(self) -> None:
        # 2026-03-31 is Tuesday -> 0 fallback days
        res = resolve_rate("EUR", "USD", date="2026-03-31")
        self.assertEqual(res.effective_rate_date, "2026-03-31")
        self.assertEqual(res.fallback_days, 0)

    def test_date_preceding_earliest_raises_error(self) -> None:
        with self.assertRaises(ValueError) as ctx:
            resolve_rate("EUR", "USD", date="2020-01-02")
        self.assertIn("precedes earliest available rate date", str(ctx.exception))

    def test_exceeding_max_fallback_days_raises_error(self) -> None:
        # 2026-03-29 (Sunday) with max_fallback_days=1 needs 2 days -> error
        with self.assertRaises(ValueError) as ctx:
            resolve_rate("EUR", "USD", date="2026-03-29", max_fallback_days=1)
        self.assertIn("within 1 fallback days", str(ctx.exception))


class TestRoundingModes(unittest.TestCase):
    """Test all supported Decimal rounding modes."""

    def test_round_decimal_half_even(self) -> None:
        self.assertEqual(round_decimal(2.5, 0, "half-even"), 2.0)
        self.assertEqual(round_decimal(3.5, 0, "half-even"), 4.0)

    def test_round_decimal_half_up(self) -> None:
        self.assertEqual(round_decimal(2.5, 0, "half-up"), 3.0)
        self.assertEqual(round_decimal(3.5, 0, "half-up"), 4.0)

    def test_round_decimal_floor(self) -> None:
        self.assertEqual(round_decimal(2.99, 1, "floor"), 2.9)
        self.assertEqual(round_decimal(-2.01, 1, "floor"), -2.1)

    def test_round_decimal_ceil(self) -> None:
        self.assertEqual(round_decimal(2.01, 1, "ceil"), 2.1)
        self.assertEqual(round_decimal(-2.99, 1, "ceil"), -2.9)

    def test_unsupported_rounding_mode(self) -> None:
        with self.assertRaises(ValueError) as ctx:
            round_decimal(1.234, 2, "unsupported_mode")
        self.assertIn("Unsupported rounding_mode", str(ctx.exception))


class TestRateSeries(unittest.TestCase):
    """Test rate series extraction and statistical calculations."""

    def test_rate_series_range(self) -> None:
        series = rate_series("EUR", "USD", start_date="2026-01-02", end_date="2026-01-09")
        self.assertGreater(series.count, 0)
        self.assertEqual(series.count, len(series.points))
        self.assertEqual(series.start_date, "2026-01-02")
        self.assertIsNotNone(series.min)
        self.assertIsNotNone(series.max)
        self.assertIsNotNone(series.mean)
        self.assertLessEqual(series.min, series.mean)  # type: ignore[operator]
        self.assertLessEqual(series.mean, series.max)  # type: ignore[operator]
        self.assertEqual(series.first, series.points[0]["rate"])
        self.assertEqual(series.last, series.points[-1]["rate"])
        self.assertIsNotNone(series.change_pct)

    def test_invalid_date_range_raises_error(self) -> None:
        with self.assertRaises(ValueError) as ctx:
            rate_series("EUR", "USD", start_date="2026-03-31", end_date="2026-01-01")
        self.assertIn("must be <=", str(ctx.exception))


class TestMacroSnapshot(unittest.TestCase):
    """Test sovereign macroeconomic indicators lookup."""

    def test_lookup_by_iso2(self) -> None:
        snap = macro_snapshot("US")
        self.assertEqual(snap.iso2, "US")
        self.assertEqual(snap.iso3, "USA")
        self.assertEqual(snap.currency, "USD")
        self.assertEqual(snap.latest_year, 2024)
        self.assertEqual(snap.latest_cpi_pct, 2.95)
        self.assertGreater(snap.gdp_usd, 0)

    def test_lookup_by_iso3(self) -> None:
        snap = macro_snapshot("DEU")
        self.assertEqual(snap.iso2, "DE")
        self.assertEqual(snap.name, "Germany")
        self.assertEqual(snap.currency, "EUR")

    def test_lookup_by_name_case_insensitive(self) -> None:
        snap = macro_snapshot("japan")
        self.assertEqual(snap.iso2, "JP")
        self.assertEqual(snap.iso3, "JPN")

    def test_country_not_found(self) -> None:
        with self.assertRaises(ValueError) as ctx:
            macro_snapshot("XYZ_NON_EXISTENT")
        self.assertIn("Country not found in macro dataset", str(ctx.exception))


class TestInflationAdjust(unittest.TestCase):
    """Test compound CPI inflation adjustment forward and deflation backward."""

    def test_forward_inflation_adjustment(self) -> None:
        # In US: 2020 to 2024 compounding 2021 (4.7%), 2022 (8.0%), 2023 (4.1%), 2024 (2.9%)
        adj = inflation_adjust(100.0, "USA", from_year=2020, to_year=2024, decimals=2)
        self.assertEqual(adj.country, "US")
        self.assertEqual(adj.from_year, 2020)
        self.assertEqual(adj.to_year, 2024)
        self.assertGreater(adj.adjusted_amount, 100.0)
        self.assertGreater(adj.cumulative_inflation_pct, 0.0)
        self.assertGreater(adj.multiplier, 1.0)
        self.assertIn("2021", adj.annual_rates)
        self.assertIn("2024", adj.annual_rates)

    def test_backward_deflation_adjustment(self) -> None:
        adj = inflation_adjust(100.0, "USA", from_year=2024, to_year=2020, decimals=2)
        self.assertLess(adj.adjusted_amount, 100.0)
        self.assertLess(adj.cumulative_inflation_pct, 0.0)
        self.assertLess(adj.multiplier, 1.0)

    def test_same_year_no_adjustment(self) -> None:
        adj = inflation_adjust(100.0, "DEU", from_year=2022, to_year=2022)
        self.assertEqual(adj.adjusted_amount, 100.0)
        self.assertEqual(adj.multiplier, 1.0)
        self.assertEqual(adj.cumulative_inflation_pct, 0.0)

    def test_out_of_range_year_raises_error(self) -> None:
        with self.assertRaises(ValueError) as ctx:
            inflation_adjust(100.0, "USA", from_year=1990, to_year=2024)
        self.assertIn("Years must be within", str(ctx.exception))


class TestEngineAndLists(unittest.TestCase):
    """Test engine factory and listing utilities."""

    def test_create_isolated_engine(self) -> None:
        engine = create_fx_engine()
        self.assertEqual(engine.base_currency, "EUR")
        res = engine.resolve_rate("EUR", "USD")
        self.assertGreater(res.rate, 0)

    def test_get_rates_table(self) -> None:
        tbl = get_rates(base="EUR", date="2026-03-31", symbols=["USD", "JPY", "GBP"])
        self.assertEqual(tbl["base"], "EUR")
        self.assertEqual(tbl["count"], 3)
        self.assertIn("USD", tbl["rates"])
        self.assertIn("JPY", tbl["rates"])
        self.assertIn("GBP", tbl["rates"])

    def test_list_currencies_and_countries(self) -> None:
        currencies = list_currencies()
        self.assertGreaterEqual(len(currencies), 160)
        codes = {c["code"] for c in currencies}
        self.assertIn("EUR", codes)
        self.assertIn("USD", codes)
        self.assertIn("NGN", codes)
        self.assertIn("EGP", codes)
        self.assertIn("ARS", codes)
        self.assertIn("VND", codes)

        countries = list_countries()
        self.assertGreaterEqual(len(countries), 215)
        iso2_set = {c["iso2"] for c in countries}
        self.assertIn("US", iso2_set)
        self.assertIn("DE", iso2_set)
        self.assertIn("NG", iso2_set)
        self.assertIn("EG", iso2_set)
        self.assertIn("EU", iso2_set)

    def test_global_non_ecb_conversion_and_treasury_series(self) -> None:
        meta = get_dataset_meta()
        latest = convert(100, "EUR", "NGN", decimals=2)
        self.assertGreater(latest.converted, 10000)
        self.assertEqual(latest.source, "us-treasury-fiscaldata")
        self.assertEqual(latest.effective_rate_date, meta["latestQuarter"])

        hist = convert(100, "EUR", "EGP", date="2025-08-10", decimals=2)
        self.assertEqual(hist.effective_rate_date, "2025-06-30")
        self.assertEqual(hist.fallback_days, 41)
        self.assertEqual(hist.source, "us-treasury-fiscaldata")
        self.assertGreater(hist.converted, 1000)

        ser = rate_series("EUR", "AED")
        self.assertGreaterEqual(ser.count, 15)
        self.assertEqual(ser.source, "us-treasury-fiscaldata")
        self.assertEqual(ser["interval"], "quarter-end")

        # A quarterly rate is not stretched over more than 120 days
        with self.assertRaises(ValueError):
            resolve_rate("USD", "NGN", date="2031-01-01")
        with self.assertRaises(ValueError):
            resolve_rate("EUR", "ZWL")

        table = get_rates()
        self.assertGreaterEqual(table["count"], 155)
        self.assertEqual(table["rateDates"]["NGN"], meta["latestQuarter"])
        self.assertNotIn("USD", table["rateDates"])

    def test_statutory_pegs_and_macro_corrections(self) -> None:
        fkp = resolve_rate("FKP", "GBP", date="2026-03-27")
        self.assertEqual(fkp.rate, 1.0)
        self.assertEqual(fkp["pegged"], ["FKP"])
        self.assertEqual(resolve_rate("EUR", "XPF").rate, 119.33174)
        self.assertEqual(resolve_rate("EUR", "BGN").rate, 1.95583)
        self.assertEqual(resolve_rate("HKD", "MOP", date="2026-03-27").rate, 1.03)
        self.assertEqual(resolve_rate("EUR", "USD")["pegged"], [])

        for iso2, currency in {"AR": "ARS", "VN": "VND", "KE": "KES", "BG": "EUR", "EC": "USD"}.items():
            self.assertEqual(macro_snapshot(iso2).currency, currency)
        self.assertTrue(macro_snapshot("World").aggregate)
        self.assertEqual(macro_snapshot("TV").latest_cpi_pct, 0.5)
        for c in list_countries():
            self.assertNotEqual(c["gdpUsd"], 0, c["iso2"])

    def test_version_matches_pyproject(self) -> None:
        import shadojus_fx_macro

        pyproject = (Path(__file__).resolve().parents[1] / "pyproject.toml").read_text(encoding="utf-8")
        self.assertIn(f'version = "{shadojus_fx_macro.__version__}"', pyproject)

        inf_de = inflation_adjust(1000.0, "DE", from_year=1995, to_year=2025, decimals=2)
        self.assertGreater(inf_de.adjusted_amount, 1500.0)
        self.assertEqual(len(inf_de.annual_rates), 30)

    def test_long_inflation_span(self) -> None:
        inf_de = inflation_adjust(1000.0, "DE", from_year=1995, to_year=2025, decimals=2)
        self.assertGreater(inf_de.adjusted_amount, 1500.0)
        self.assertEqual(len(inf_de.annual_rates), 30)

    def test_november_2026_ecb_rates_and_cli(self) -> None:
        from shadojus_fx_macro.cli import main as cli_main
        import io
        from contextlib import redirect_stdout

        res = resolve_rate("USD", "EUR", date="2026-11-28")
        self.assertEqual(res.requested_date, "2026-11-28")
        self.assertEqual(res.effective_rate_date, "2026-11-27")
        self.assertEqual(res.fallback_days, 1)
        self.assertFalse(res["isLive"])
        self.assertFalse(res["fallback"])

        buf = io.StringIO()
        with redirect_stdout(buf):
            code = cli_main(["macro", "--json", "DE"])
        self.assertEqual(code, 0)
        import json
        out = json.loads(buf.getvalue())
        self.assertEqual(out["iso2"], "DE")

    def test_zero_local_path_leaks_in_repo(self) -> None:
        repo_root = Path(__file__).resolve().parents[2]
        forbidden = [
            "Zettl" + "kasten",
            "E:" + "/",
            "E:" + "\\",
            "C:" + "/",
            "C:" + "\\",
        ]
        for path in repo_root.rglob("*"):
            if not path.is_file():
                continue
            parts = set(path.parts)
            if (
                ".git" in parts
                or "__pycache__" in parts
                or "node_modules" in parts
                or path.suffix in {".sqlite", ".gz"}
            ):
                continue
            try:
                content = path.read_text(encoding="utf-8")
            except Exception:
                continue
            for token in forbidden:
                self.assertNotIn(token, content, f"Forbidden token {token!r} found in {path}")


if __name__ == "__main__":
    unittest.main()
