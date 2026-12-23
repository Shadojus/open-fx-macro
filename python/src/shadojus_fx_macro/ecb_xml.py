from __future__ import annotations

import math
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from typing import Any

ALLOWLISTED_HOSTS: frozenset[str] = frozenset({
    "www.ecb.europa.eu",
    "open.er-api.com",
    "api.fiscaldata.treasury.gov",
    "api.frankfurter.app",
    "api.frankfurter.dev",
    "api.statistiken.bundesbank.de",
    "data.snb.ch",
    "api.worldbank.org",
})

OFFICIAL_URLS: dict[str, str] = {
    "ecbDaily": "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml",
    "ecb_daily": "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml",
    "ecbHist90d": "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml",
    "ecb_hist_90d": "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml",
    "openErEur": "https://open.er-api.com/v6/latest/EUR",
    "open_er_eur": "https://open.er-api.com/v6/latest/EUR",
    "usTreasuryRates": "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/rates_of_exchange?page[size]=300&sort=-record_date",
    "us_treasury_rates": "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/rates_of_exchange?page[size]=300&sort=-record_date",
    "frankfurterLatest": "https://api.frankfurter.dev/v1/latest",
    "frankfurter_latest": "https://api.frankfurter.dev/v1/latest",
    "bundesbankBbex3": "https://api.statistiken.bundesbank.de/rest/data/BBEX3",
    "bundesbank_bbex3": "https://api.statistiken.bundesbank.de/rest/data/BBEX3",
    "snbDevkum": "https://data.snb.ch/api/cube/devkum/data/csv/en",
    "snb_devkum": "https://data.snb.ch/api/cube/devkum/data/csv/en",
    "worldBankBase": "https://api.worldbank.org/v2",
    "world_bank_base": "https://api.worldbank.org/v2",
}


class AllowedUrlResult(dict):
    """Result of an HTTPS allowlist security check."""

    def __init__(
        self,
        allowed: bool,
        url: str | None,
        host: str | None = None,
        reason: str | None = None,
    ) -> None:
        super().__init__(allowed=allowed, url=url, host=host, reason=reason)

    @property
    def allowed(self) -> bool:
        return bool(self["allowed"])

    @property
    def url(self) -> str | None:
        return self["url"]

    @property
    def host(self) -> str | None:
        return self["host"]

    @property
    def reason(self) -> str | None:
        return self["reason"]

    def __bool__(self) -> bool:
        return self.allowed


class ParsedFxFeed(dict):
    """Normalized FX reference feed structure."""

    def __init__(
        self,
        base_currency: str,
        source: str,
        dates: list[str],
        rates: dict[str, dict[str, float]],
    ) -> None:
        super().__init__(
            base_currency=base_currency,
            baseCurrency=base_currency,
            source=source,
            dates=dates,
            rates=rates,
        )

    @property
    def base_currency(self) -> str:
        return self["base_currency"]

    @property
    def baseCurrency(self) -> str:
        return self["baseCurrency"]

    @property
    def source(self) -> str:
        return self["source"]

    @property
    def dates(self) -> list[str]:
        return self["dates"]

    @property
    def rates(self) -> dict[str, dict[str, float]]:
        return self["rates"]


def is_allowed_source_url(raw_url: Any) -> AllowedUrlResult:
    """Validate that a URL is strictly HTTPS and points to an allowlisted central-bank host."""
    if not isinstance(raw_url, str) or not raw_url.strip():
        return AllowedUrlResult(allowed=False, url=None, host=None, reason="URL must be a non-empty string")

    clean_url = raw_url.strip()
    try:
        parsed = urllib.parse.urlsplit(clean_url)
    except Exception as exc:
        return AllowedUrlResult(allowed=False, url=None, host=None, reason=f"Malformed URL: {exc}")

    if parsed.scheme.lower() != "https":
        return AllowedUrlResult(
            allowed=False,
            url=None,
            host=parsed.hostname.lower() if parsed.hostname else None,
            reason=f"Disallowed protocol: {parsed.scheme}",
        )

    if parsed.username or parsed.password:
        return AllowedUrlResult(
            allowed=False,
            url=None,
            host=parsed.hostname.lower() if parsed.hostname else None,
            reason="Credentials in URL are not allowed",
        )

    host = (parsed.hostname or "").lower()
    if not host or host not in ALLOWLISTED_HOSTS:
        return AllowedUrlResult(allowed=False, url=None, host=host, reason=f"Host not in allowlist: {host}")

    return AllowedUrlResult(allowed=True, url=parsed.geturl(), host=host, reason=None)


def parse_ecb_xml(xml_text: str) -> ParsedFxFeed:
    """Zero-dependency ECB eurofxref XML parser using stdlib xml.etree.ElementTree."""
    if not isinstance(xml_text, str) or "<Cube" not in xml_text:
        raise ValueError("Invalid ECB XML: missing <Cube> elements")
    if "<!DOCTYPE" in xml_text.upper() or "<!ENTITY" in xml_text.upper():
        raise ValueError("Invalid ECB XML: document type declarations are not accepted")

    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError as err:
        raise ValueError(f"Invalid ECB XML: {err}") from err

    rates: dict[str, dict[str, float]] = {}

    for elem in root.iter():
        tag_name = elem.tag.split("}")[-1]
        if tag_name != "Cube":
            continue

        time_val = elem.attrib.get("time")
        if time_val and re.match(r"^\d{4}-\d{2}-\d{2}$", time_val):
            day_rates: dict[str, float] = {}
            for child in elem:
                child_tag = child.tag.split("}")[-1]
                if child_tag == "Cube":
                    ccy = child.attrib.get("currency")
                    rate_str = child.attrib.get("rate")
                    if ccy and rate_str:
                        try:
                            rate_num = float(rate_str.strip())
                            if rate_num > 0 and math.isfinite(rate_num):
                                day_rates[ccy.strip().upper()] = rate_num
                        except (ValueError, TypeError):
                            pass
            if day_rates:
                rates[time_val] = day_rates

    dates = sorted(rates.keys())
    if not dates:
        raise ValueError("Invalid ECB XML: no dated currency rate cubes found")

    source = "ecb-eurofxref-hist-90d" if len(dates) > 1 else "ecb-eurofxref-daily"
    return ParsedFxFeed(base_currency="EUR", source=source, dates=dates, rates=rates)


MAX_RESPONSE_BYTES = 16 * 1024 * 1024


class _AllowlistedRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Follow redirects only while every hop stays inside the HTTPS allowlist."""

    max_redirections = 3

    def redirect_request(self, req: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> Any:
        check = is_allowed_source_url(newurl)
        if not check.allowed:
            raise ValueError(f"Blocked source URL: {check.reason}")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _open_allowlisted(req: urllib.request.Request, timeout: float) -> Any:
    return urllib.request.build_opener(_AllowlistedRedirectHandler()).open(req, timeout=timeout)


def fetch_allowed_text(
    url: str,
    timeout: float = 15.0,
    retries: int = 1,
    max_bytes: int = MAX_RESPONSE_BYTES,
) -> str:
    """Perform an allowlisted HTTPS GET request returning response text.

    Redirects stay inside the allowlist and the response size is limited.
    """
    check = is_allowed_source_url(url)
    if not check.allowed:
        raise ValueError(f"Blocked source URL: {check.reason}")

    last_err: Exception | None = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(
                check.url,  # type: ignore[arg-type]
                headers={
                    "User-Agent": "open-fx-macro/2.0.0 (+https://github.com/shadojus/open-fx-macro)",
                    "Accept": "application/json, application/xml, text/xml, */*",
                },
            )
            with _open_allowlisted(req, timeout) as resp:
                if resp.status != 200:
                    raise RuntimeError(f"Upstream HTTP {resp.status} from {check.host}")
                content = resp.read(max_bytes + 1)
                if len(content) > max_bytes:
                    raise ValueError(f"Upstream response from {check.host} exceeds {max_bytes} bytes")
                return content.decode("utf-8")
        except Exception as err:
            last_err = err
            msg = str(err)
            is_transient = (
                isinstance(err, (ConnectionResetError, TimeoutError))
                or "ECONNRESET" in msg
                or "Connection reset" in msg
                or "timed out" in msg
            )
            if attempt < retries and is_transient:
                continue
            raise
    if last_err is not None:
        raise last_err
    raise RuntimeError("Failed to fetch allowed text")


def fetch_ecb_daily(url: str = OFFICIAL_URLS["ecb_daily"], timeout: float = 15.0) -> ParsedFxFeed:
    """Fetch and parse latest daily ECB FX reference rates."""
    text = fetch_allowed_text(url, timeout=timeout)
    return parse_ecb_xml(text)


def fetch_ecb_hist_90d(url: str = OFFICIAL_URLS["ecb_hist_90d"], timeout: float = 15.0) -> ParsedFxFeed:
    """Fetch and parse 90-day historical ECB FX reference rates."""
    text = fetch_allowed_text(url, timeout=timeout)
    return parse_ecb_xml(text)
