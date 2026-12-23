from __future__ import annotations

import datetime
import gzip
import importlib.resources
import json
import os
import time
from decimal import (
    Decimal,
    ROUND_CEILING,
    ROUND_FLOOR,
    ROUND_HALF_EVEN,
    ROUND_HALF_UP,
)
from pathlib import Path
from typing import Any, Callable

from shadojus_fx_macro.ecb_xml import fetch_ecb_daily, fetch_ecb_hist_90d, parse_ecb_xml

ROUNDING_MODES: dict[str, str] = {
    "half-even": ROUND_HALF_EVEN,
    "half_even": ROUND_HALF_EVEN,
    "round_half_even": ROUND_HALF_EVEN,
    "half-up": ROUND_HALF_UP,
    "half_up": ROUND_HALF_UP,
    "round_half_up": ROUND_HALF_UP,
    "floor": ROUND_FLOOR,
    "round_floor": ROUND_FLOOR,
    "ceil": ROUND_CEILING,
    "ceiling": ROUND_CEILING,
    "round_ceiling": ROUND_CEILING,
}

STATUTORY_ANCHOR_PEGS: dict[str, tuple[str, Decimal]] = {
    "XPF": ("EUR", Decimal("119.33174")),
    "FKP": ("GBP", Decimal("1")),
    "GIP": ("GBP", Decimal("1")),
    "SHP": ("GBP", Decimal("1")),
    "GGP": ("GBP", Decimal("1")),
    "JEP": ("GBP", Decimal("1")),
    "IMP": ("GBP", Decimal("1")),
    "FOK": ("DKK", Decimal("1")),
    "KID": ("AUD", Decimal("1")),
    "TVD": ("AUD", Decimal("1")),
    "BTN": ("INR", Decimal("1")),
    "MOP": ("HKD", Decimal("1.03")),
    "AWG": ("USD", Decimal("1.79")),
    "CNH": ("CNY", Decimal("1")),
}


def _resolve_rate_from_map_with_pegs(
    rate_map: dict[str, Any], code: str, base_currency: str = "EUR"
) -> Decimal | None:
    if code == base_currency:
        return Decimal("1")
    if rate_map and code in rate_map and rate_map[code] is not None:
        return Decimal(str(rate_map[code]))
    if code == "XCG" and rate_map and rate_map.get("ANG") is not None:
        return Decimal(str(rate_map["ANG"]))
    if code == "ANG" and rate_map and rate_map.get("XCG") is not None:
        return Decimal(str(rate_map["XCG"]))
    peg = STATUTORY_ANCHOR_PEGS.get(code)
    if peg is not None:
        anchor, mult = peg
        anchor_val = Decimal("1") if anchor == base_currency else (
            Decimal(str(rate_map[anchor])) if rate_map and rate_map.get(anchor) is not None else None
        )
        if anchor_val is not None:
            return anchor_val * mult
    return None


def round_decimal(value: Any, decimals: int = 4, rounding_mode: str = "half-even") -> float:
    """Divide or round a numeric value to `decimals` using exact Decimal arithmetic."""
    if not isinstance(decimals, int) or decimals < 0 or decimals > 12:
        raise ValueError(f"decimals must be an integer between 0 and 12 (got {decimals})")
    mode_key = str(rounding_mode).lower().replace("_", "-")
    if mode_key not in ROUNDING_MODES:
        raise ValueError(f"Unsupported rounding_mode: {rounding_mode}")
    mode = ROUNDING_MODES[mode_key]
    val_dec = Decimal(str(value))
    if not val_dec.is_finite():
        raise ValueError("value must be a finite number")
    q = Decimal("1") if decimals == 0 else Decimal(10) ** -decimals
    rounded = val_dec.quantize(q, rounding=mode)
    return float(rounded)


class ResolvedRate(dict):
    """Result of resolving an FX exchange rate."""

    def __init__(
        self,
        from_ccy: str,
        to_ccy: str,
        rate: float,
        rate_decimal: Decimal,
        inverse_rate: float,
        inverse_rate_decimal: Decimal,
        requested_date: str,
        effective_rate_date: str,
        fallback_days: int,
        source: str,
        triangulated_via: str | None = None,
        is_live: bool = False,
        fallback: bool = False,
    ) -> None:
        super().__init__(
            from_ccy=from_ccy,
            to_ccy=to_ccy,
            rate=rate,
            rate_decimal=rate_decimal,
            inverse_rate=inverse_rate,
            inverse_rate_decimal=inverse_rate_decimal,
            requested_date=requested_date,
            requestedDate=requested_date,
            effective_rate_date=effective_rate_date,
            effectiveRateDate=effective_rate_date,
            fallback_days=fallback_days,
            fallbackDays=fallback_days,
            source=source,
            triangulated_via=triangulated_via,
            triangulatedVia=triangulated_via,
            is_live=is_live,
            isLive=is_live,
            fallback=fallback,
        )
        self["from"] = from_ccy
        self["to"] = to_ccy

    @property
    def rate(self) -> float:
        return self["rate"]

    @property
    def rate_decimal(self) -> Decimal:
        return self["rate_decimal"]

    @property
    def inverse_rate(self) -> float:
        return self["inverse_rate"]

    @property
    def inverse_rate_decimal(self) -> Decimal:
        return self["inverse_rate_decimal"]

    @property
    def requested_date(self) -> str:
        return self["requested_date"]

    @property
    def effective_rate_date(self) -> str:
        return self["effective_rate_date"]

    @property
    def fallback_days(self) -> int:
        return self["fallback_days"]

    @property
    def source(self) -> str:
        return self["source"]

    @property
    def triangulated_via(self) -> str | None:
        return self["triangulated_via"]

    @property
    def from_ccy(self) -> str:
        return self["from_ccy"]

    @property
    def to_ccy(self) -> str:
        return self["to_ccy"]


class ConversionResult(dict):
    """Result of a currency conversion calculation."""

    def __init__(
        self,
        amount: float,
        amount_decimal: Decimal,
        from_ccy: str,
        to_ccy: str,
        converted: float,
        converted_decimal: Decimal,
        rate: float,
        rate_decimal: Decimal,
        requested_date: str,
        effective_rate_date: str,
        fallback_days: int,
        source: str,
        triangulated_via: str | None = None,
        decimals: int = 4,
        rounding_mode: str = "half-even",
        is_live: bool = False,
        fallback: bool = False,
    ) -> None:
        super().__init__(
            amount=amount,
            amount_decimal=amount_decimal,
            from_ccy=from_ccy,
            to_ccy=to_ccy,
            converted=converted,
            converted_decimal=converted_decimal,
            rate=rate,
            rate_decimal=rate_decimal,
            requested_date=requested_date,
            requestedDate=requested_date,
            effective_rate_date=effective_rate_date,
            effectiveRateDate=effective_rate_date,
            fallback_days=fallback_days,
            fallbackDays=fallback_days,
            source=source,
            triangulated_via=triangulated_via,
            triangulatedVia=triangulated_via,
            decimals=decimals,
            rounding_mode=rounding_mode,
            roundingMode=rounding_mode,
            is_live=is_live,
            isLive=is_live,
            fallback=fallback,
        )
        self["from"] = from_ccy
        self["to"] = to_ccy

    @property
    def amount(self) -> float:
        return self["amount"]

    @property
    def amount_decimal(self) -> Decimal:
        return self["amount_decimal"]

    @property
    def converted(self) -> float:
        return self["converted"]

    @property
    def converted_decimal(self) -> Decimal:
        return self["converted_decimal"]

    @property
    def rate(self) -> float:
        return self["rate"]

    @property
    def rate_decimal(self) -> Decimal:
        return self["rate_decimal"]

    @property
    def requested_date(self) -> str:
        return self["requested_date"]

    @property
    def effective_rate_date(self) -> str:
        return self["effective_rate_date"]

    @property
    def fallback_days(self) -> int:
        return self["fallback_days"]

    @property
    def source(self) -> str:
        return self["source"]

    @property
    def triangulated_via(self) -> str | None:
        return self["triangulated_via"]

    @property
    def from_ccy(self) -> str:
        return self["from_ccy"]

    @property
    def to_ccy(self) -> str:
        return self["to_ccy"]

    @property
    def decimals(self) -> int:
        return self["decimals"]

    @property
    def rounding_mode(self) -> str:
        return self["rounding_mode"]


class RateSeriesResult(dict):
    """Result of a historical FX rate time-series query."""

    def __init__(
        self,
        from_ccy: str,
        to_ccy: str,
        start_date: str,
        end_date: str,
        count: int,
        min: float | None,
        max: float | None,
        mean: float | None,
        first: float | None,
        last: float | None,
        change_pct: float | None,
        source: str,
        points: list[dict[str, Any]],
        is_live: bool = False,
        fallback: bool = False,
    ) -> None:
        super().__init__(
            from_ccy=from_ccy,
            to_ccy=to_ccy,
            start_date=start_date,
            startDate=start_date,
            end_date=end_date,
            endDate=end_date,
            count=count,
            min=min,
            max=max,
            mean=mean,
            first=first,
            last=last,
            change_pct=change_pct,
            changePct=change_pct,
            source=source,
            points=points,
            is_live=is_live,
            isLive=is_live,
            fallback=fallback,
        )
        self["from"] = from_ccy
        self["to"] = to_ccy

    @property
    def start_date(self) -> str:
        return self["start_date"]

    @property
    def end_date(self) -> str:
        return self["end_date"]

    @property
    def from_ccy(self) -> str:
        return self["from_ccy"]

    @property
    def to_ccy(self) -> str:
        return self["to_ccy"]

    @property
    def source(self) -> str:
        return self["source"]

    @property
    def points(self) -> list[dict[str, Any]]:
        return self["points"]

    @property
    def count(self) -> int:
        return self["count"]

    @property
    def min(self) -> float | None:
        return self["min"]

    @property
    def max(self) -> float | None:
        return self["max"]

    @property
    def mean(self) -> float | None:
        return self["mean"]

    @property
    def first(self) -> float | None:
        return self["first"]

    @property
    def last(self) -> float | None:
        return self["last"]

    @property
    def change_pct(self) -> float | None:
        return self["change_pct"]


class MacroSnapshot(dict):
    """Sovereign macroeconomic indicators snapshot."""

    def __init__(self, data: dict[str, Any]) -> None:
        super().__init__(data)
        latest_year = data.get("latestYear") or data.get("latest_year")
        cpi_map = data.get("cpiInflationAnnual") or data.get("cpi_inflation_annual") or {}
        latest_cpi_pct = cpi_map.get(str(latest_year)) if latest_year is not None else None
        self["latest_cpi_pct"] = latest_cpi_pct
        self["latestCpiPct"] = latest_cpi_pct
        self["latest_year"] = latest_year
        self["gdp_usd"] = data.get("gdpUsd")
        self["gdp_per_capita_usd"] = data.get("gdpPerCapitaUsd")

    @property
    def iso2(self) -> str:
        return self["iso2"]

    @property
    def iso3(self) -> str:
        return self["iso3"]

    @property
    def name(self) -> str:
        return self["name"]

    @property
    def region(self) -> str:
        return self["region"]

    @property
    def currency(self) -> str:
        return self["currency"]

    @property
    def latest_year(self) -> int:
        return self["latest_year"]

    @property
    def gdp_usd(self) -> int:
        return self["gdp_usd"]

    @property
    def gdp_per_capita_usd(self) -> int:
        return self["gdp_per_capita_usd"]

    @property
    def population(self) -> int:
        return self["population"]

    @property
    def cpi_inflation_annual(self) -> dict[str, float]:
        return self.get("cpiInflationAnnual") or self.get("cpi_inflation_annual") or {}

    @property
    def latest_cpi_pct(self) -> float | None:
        return self["latest_cpi_pct"]


class InflationAdjustResult(dict):
    """Result of a historical CPI inflation adjustment calculation."""

    def __init__(
        self,
        amount: float,
        country: str,
        country_iso3: str,
        country_name: str,
        currency: str,
        from_year: int,
        to_year: int,
        adjusted_amount: float,
        cumulative_inflation_pct: float,
        multiplier: float,
        annual_rates: dict[str, float],
        source: str,
        license: str,
    ) -> None:
        super().__init__(
            amount=amount,
            country=country,
            country_iso3=country_iso3,
            countryIso3=country_iso3,
            country_name=country_name,
            countryName=country_name,
            currency=currency,
            from_year=from_year,
            fromYear=from_year,
            to_year=to_year,
            toYear=to_year,
            adjusted_amount=adjusted_amount,
            adjustedAmount=adjusted_amount,
            cumulative_inflation_pct=cumulative_inflation_pct,
            cumulativeInflationPct=cumulative_inflation_pct,
            multiplier=multiplier,
            annual_rates=annual_rates,
            annualRates=annual_rates,
            source=source,
            license=license,
        )

    @property
    def amount(self) -> float:
        return self["amount"]

    @property
    def country(self) -> str:
        return self["country"]

    @property
    def from_year(self) -> int:
        return self["from_year"]

    @property
    def to_year(self) -> int:
        return self["to_year"]

    @property
    def adjusted_amount(self) -> float:
        return self["adjusted_amount"]

    @property
    def cumulative_inflation_pct(self) -> float:
        return self["cumulative_inflation_pct"]

    @property
    def multiplier(self) -> float:
        return self["multiplier"]

    @property
    def annual_rates(self) -> dict[str, float]:
        return self["annual_rates"]


def find_seed_path(seed_path: str | Path | None = None) -> Path:
    """Locate bundled fx-world.json.gz or seed.json from package data first, then repo tree."""
    if seed_path is not None:
        p = Path(seed_path)
        if p.is_file():
            return p.resolve()
        raise FileNotFoundError(f"Provided seed_path does not exist: {seed_path}")

    env_path = os.environ.get("OPEN_FX_SEED_PATH") or os.environ.get("SHADOJUS_FX_SEED_PATH")
    if env_path:
        p = Path(env_path)
        if p.is_file():
            return p.resolve()

    current_file = Path(__file__).resolve()
    candidates: list[Path] = [
        current_file.parent / "data" / "fx-world.json.gz",
        current_file.parent / "data" / "seed.json",
        current_file.parent / "seed.json",
        current_file.parents[3] / "data" / "fx-world.json.gz",
        current_file.parents[3] / "data" / "seed.json",
        current_file.parents[2] / "data" / "seed.json",
        current_file.parents[1] / "data" / "seed.json",
        Path.cwd() / "data" / "fx-world.json.gz",
        Path.cwd() / "data" / "seed.json",
        Path.cwd() / ".." / "data" / "seed.json",
    ]
    for cand in candidates:
        if cand.is_file():
            return cand.resolve()

    for pkg_rel in ("data/fx-world.json.gz", "data/seed.json"):
        try:
            res_file = importlib.resources.files("shadojus_fx_macro").joinpath(pkg_rel)
            res_path = Path(str(res_file))
            if res_path.is_file():
                return res_path.resolve()
        except Exception:
            pass

    raise FileNotFoundError(
        "Could not automatically locate 'data/fx-world.json.gz' or 'data/seed.json'. "
        "Please provide 'seed_path' or set environment variable 'OPEN_FX_SEED_PATH'."
    )


def find_sources_path(sources_path: str | Path | None = None) -> Path:
    """Locate bundled data/SOURCES.json from package data first, then repo tree."""
    if sources_path is not None:
        p = Path(sources_path)
        if p.is_file():
            return p.resolve()
        raise FileNotFoundError(f"Provided sources_path does not exist: {sources_path}")

    current_file = Path(__file__).resolve()
    candidates: list[Path] = [
        current_file.parent / "data" / "SOURCES.json",
        current_file.parent / "SOURCES.json",
        current_file.parents[3] / "data" / "SOURCES.json",
        current_file.parents[2] / "data" / "SOURCES.json",
        current_file.parents[1] / "data" / "SOURCES.json",
        Path.cwd() / "data" / "SOURCES.json",
    ]
    for cand in candidates:
        if cand.is_file():
            return cand.resolve()

    raise FileNotFoundError("Could not automatically locate 'data/SOURCES.json'.")


def load_seed_dataset(seed_path: str | Path | None = None) -> dict[str, Any]:
    """Load and parse the JSON dataset from bundled fx-world.json.gz or seed.json."""
    path = find_seed_path(seed_path)
    if path.suffix == ".gz":
        with gzip.open(path, "rt", encoding="utf-8") as f:
            return json.load(f)
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def load_sources_manifest(sources_path: str | Path | None = None) -> dict[str, Any]:
    """Load and parse the JSON manifest from bundled SOURCES.json."""
    path = find_sources_path(sources_path)
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


class FxEngine:
    """Core Foreign Exchange & Sovereign Macroeconomic engine."""

    def __init__(
        self,
        dataset: dict[str, Any] | None = None,
        seed_path: str | Path | None = None,
    ) -> None:
        self.dataset = dataset if dataset is not None else load_seed_dataset(seed_path)
        self.base_currency: str = str(self.dataset.get("baseCurrency", "EUR")).upper()
        self.rates_by_date: dict[str, dict[str, float]] = self.dataset.get("rates", {})
        self.sorted_dates: list[str] = sorted(self.rates_by_date.keys())
        if not self.sorted_dates:
            raise ValueError("Dataset contains no FX rate dates")

        self.earliest_date: str = self.sorted_dates[0]
        self.latest_date: str = self.sorted_dates[-1]

        self.spot_rates: dict[str, float] = self.dataset.get("spotRates") or {}
        self.spot_date: str = str(self.dataset.get("spotDate") or self.latest_date)
        self.treasury_quarterly: dict[str, dict[str, float]] = (
            self.dataset.get("treasuryQuarterlyRates") or {}
        )
        self.sorted_quarters: list[str] = sorted(self.treasury_quarterly.keys())
        self.earliest_quarter: str = self.sorted_quarters[0] if self.sorted_quarters else self.earliest_date
        self.latest_quarter: str = self.sorted_quarters[-1] if self.sorted_quarters else ""

        self.currency_map: dict[str, dict[str, Any]] = {}
        for c in self.dataset.get("currencies", []):
            code = str(c.get("code", "")).upper()
            if code:
                self.currency_map[code] = dict(c, code=code)

        self.macro_by_iso2: dict[str, dict[str, Any]] = {}
        self.macro_by_iso3: dict[str, dict[str, Any]] = {}
        self.macro_by_name: dict[str, dict[str, Any]] = {}

        for m in self.dataset.get("macro", []):
            iso2 = str(m.get("iso2", "")).upper()
            iso3 = str(m.get("iso3", "")).upper()
            name = str(m.get("name", "")).lower()
            name_de = str(m.get("nameDe", "")).lower()
            if iso2:
                self.macro_by_iso2[iso2] = m
            if iso3:
                self.macro_by_iso3[iso3] = m
            if name:
                self.macro_by_name[name] = m
            if name_de:
                self.macro_by_name[name_de] = m

    def normalize_currency(self, code: str) -> str:
        """Validate and normalize a currency code."""
        if not isinstance(code, str) or not code.strip():
            raise ValueError("Currency code must be a non-empty string")
        norm = code.strip().upper()
        if norm not in self.currency_map and norm != self.base_currency:
            raise ValueError(f"Unsupported currency code: {norm}")
        return norm

    def _is_daily_currency(self, code: str) -> bool:
        if code == self.base_currency:
            return True
        sample = self.rates_by_date.get(self.latest_date, {})
        if code in sample:
            return True
        meta = self.currency_map.get(code)
        return bool(meta and meta.get("ecbReference"))

    def resolve_effective_date(
        self,
        requested_date: str | None = None,
        max_fallback_days: int = 10,
    ) -> tuple[str, str, int]:
        """Resolve effective rate date by stepping backward for weekends/holidays."""
        req_date = str(requested_date).strip() if requested_date else self.latest_date
        try:
            target_d = datetime.date.fromisoformat(req_date)
        except ValueError as err:
            raise ValueError(f"Invalid ISO date (expected YYYY-MM-DD): {req_date}") from err

        earliest_d = datetime.date.fromisoformat(self.earliest_date)
        if target_d < earliest_d:
            raise ValueError(
                f"Requested date {req_date} precedes earliest available rate date {self.earliest_date}"
            )

        for offset in range(max_fallback_days + 1):
            cand_d = target_d - datetime.timedelta(days=offset)
            cand_iso = cand_d.isoformat()
            if cand_iso in self.rates_by_date:
                return req_date, cand_iso, offset
            if cand_d < earliest_d:
                break

        raise ValueError(
            f"No FX reference rate found for {req_date} within {max_fallback_days} fallback days"
        )

    def _resolve_pair_context(
        self,
        from_norm: str,
        to_norm: str,
        date: str | None = None,
        max_fallback_days: int = 10,
    ) -> tuple[str, str, int, Decimal, Decimal, str]:
        both_daily = self._is_daily_currency(from_norm) and self._is_daily_currency(to_norm)
        if both_daily:
            req_date, eff_date, fallback_days = self.resolve_effective_date(date, max_fallback_days)
            day_rates = self.rates_by_date[eff_date]
            r_from = Decimal("1") if from_norm == self.base_currency else Decimal(str(day_rates[from_norm]))
            r_to = Decimal("1") if to_norm == self.base_currency else Decimal(str(day_rates[to_norm]))
            to_meta = self.currency_map.get(to_norm)
            from_meta = self.currency_map.get(from_norm)
            source = (
                (to_norm != self.base_currency and to_meta and to_meta.get("source"))
                or (from_norm != self.base_currency and from_meta and from_meta.get("source"))
                or self.dataset.get("source")
                or "ecb-eurofxref-hist-90d"
            )
            return req_date, eff_date, fallback_days, r_from, r_to, str(source)

        explicit_date = str(date).strip() if date else ""
        if explicit_date:
            try:
                req_d = datetime.date.fromisoformat(explicit_date)
            except ValueError as err:
                raise ValueError(f"Invalid ISO date (expected YYYY-MM-DD): {explicit_date}") from err
        else:
            req_d = None

        if explicit_date and self.latest_quarter and explicit_date <= self.latest_quarter:
            if explicit_date < self.earliest_quarter:
                raise ValueError(
                    f"Requested date {explicit_date} precedes earliest available rate date {self.earliest_quarter}"
                )
            chosen_q = None
            for q_str in reversed(self.sorted_quarters):
                if q_str <= explicit_date:
                    chosen_q = q_str
                    break
            if not chosen_q:
                raise ValueError(f"No US Treasury reference rate found for {explicit_date}")
            q_map = {
                **(self.rates_by_date.get(chosen_q) or {}),
                **(self.treasury_quarterly.get(chosen_q) or {}),
            }
            r_from_q = _resolve_rate_from_map_with_pegs(q_map, from_norm, self.base_currency)
            r_to_q = _resolve_rate_from_map_with_pegs(q_map, to_norm, self.base_currency)
            if r_from_q is None or r_to_q is None:
                raise ValueError(f"Missing {self.base_currency} rate for {from_norm}->{to_norm} on {chosen_q}")
            q_d = datetime.date.fromisoformat(chosen_q)
            fb_days = (req_d - q_d).days if req_d is not None else 0
            return explicit_date, chosen_q, fb_days, r_from_q, r_to_q, "us-treasury-fiscaldata"

        req_date, eff_date, fallback_days = self.resolve_effective_date(
            explicit_date or None, max_fallback_days
        )
        day_rates = self.rates_by_date.get(eff_date) or {}
        latest_q_map = self.treasury_quarterly.get(self.latest_quarter) or {} if self.latest_quarter else {}
        combined_spot = {**latest_q_map, **day_rates, **self.spot_rates}
        r_from_s = _resolve_rate_from_map_with_pegs(combined_spot, from_norm, self.base_currency)
        r_to_s = _resolve_rate_from_map_with_pegs(combined_spot, to_norm, self.base_currency)
        if r_from_s is None or r_to_s is None:
            raise ValueError(f"Missing {self.base_currency} rate for {from_norm}->{to_norm}")
        used_open_er = (
            (from_norm != self.base_currency and from_norm in self.spot_rates and not self._is_daily_currency(from_norm))
            or (to_norm != self.base_currency and to_norm in self.spot_rates and not self._is_daily_currency(to_norm))
        )
        return (
            req_date,
            eff_date,
            fallback_days,
            r_from_s,
            r_to_s,
            "open.er-api.com" if used_open_er else "us-treasury-fiscaldata",
        )

    def resolve_rate(
        self,
        from_ccy: str,
        to_ccy: str,
        date: str | None = None,
        max_fallback_days: int = 10,
        rate_decimals: int = 6,
        rounding_mode: str = "half-even",
    ) -> ResolvedRate:
        """Resolve the exchange rate from `from_ccy` to `to_ccy` on `date`."""
        from_norm = self.normalize_currency(from_ccy)
        to_norm = self.normalize_currency(to_ccy)

        mode_key = str(rounding_mode).lower().replace("_", "-")
        if mode_key not in ROUNDING_MODES:
            raise ValueError(f"Unsupported rounding_mode: {rounding_mode}")
        mode = ROUNDING_MODES[mode_key]

        req_date, eff_date, fallback_days, r_from, r_to, source = self._resolve_pair_context(
            from_norm, to_norm, date=date, max_fallback_days=max_fallback_days
        )

        triangulated_via: str | None = None
        if from_norm == to_norm:
            rate_dec = Decimal("1")
            inv_rate_dec = Decimal("1")
        else:
            rate_dec = r_to / r_from
            inv_rate_dec = r_from / r_to
            if from_norm != self.base_currency and to_norm != self.base_currency:
                triangulated_via = self.base_currency

        q = Decimal("1") if rate_decimals == 0 else Decimal(10) ** -rate_decimals
        rounded_rate_dec = rate_dec.quantize(q, rounding=mode)
        rounded_inv_dec = inv_rate_dec.quantize(q, rounding=mode)

        return ResolvedRate(
            from_ccy=from_norm,
            to_ccy=to_norm,
            rate=float(rounded_rate_dec),
            rate_decimal=rounded_rate_dec,
            inverse_rate=float(rounded_inv_dec),
            inverse_rate_decimal=rounded_inv_dec,
            requested_date=req_date,
            effective_rate_date=eff_date,
            fallback_days=fallback_days,
            source=source,
            triangulated_via=triangulated_via,
            is_live=bool(self.dataset.get("_is_live", False)),
            fallback=bool(self.dataset.get("_fallback", False)),
        )

    def convert(
        self,
        amount: Any,
        from_ccy: str,
        to_ccy: str,
        date: str | None = None,
        decimals: int = 4,
        rounding_mode: str = "half-even",
        max_fallback_days: int = 10,
    ) -> ConversionResult:
        """Convert a monetary amount from `from_ccy` to `to_ccy` with exact Decimal precision."""
        try:
            amt_dec = Decimal(str(amount))
        except Exception as err:
            raise TypeError(f"amount must be a valid numeric value (got {amount})") from err

        from_norm = self.normalize_currency(from_ccy)
        to_norm = self.normalize_currency(to_ccy)

        mode_key = str(rounding_mode).lower().replace("_", "-")
        if mode_key not in ROUNDING_MODES:
            raise ValueError(f"Unsupported rounding_mode: {rounding_mode}")
        mode = ROUNDING_MODES[mode_key]

        _, _, _, r_from, r_to, _ = self._resolve_pair_context(
            from_norm, to_norm, date=date, max_fallback_days=max_fallback_days
        )
        resolved = self.resolve_rate(
            from_norm,
            to_norm,
            date=date,
            max_fallback_days=max_fallback_days,
            rounding_mode=rounding_mode,
        )

        q = Decimal("1") if decimals == 0 else Decimal(10) ** -decimals
        if from_norm == to_norm:
            converted_dec = amt_dec.quantize(q, rounding=mode)
        else:
            converted_dec = (amt_dec * r_to / r_from).quantize(q, rounding=mode)

        return ConversionResult(
            amount=float(amt_dec),
            amount_decimal=amt_dec,
            from_ccy=from_norm,
            to_ccy=to_norm,
            converted=float(converted_dec),
            converted_decimal=converted_dec,
            rate=resolved.rate,
            rate_decimal=resolved.rate_decimal,
            requested_date=resolved.requested_date,
            effective_rate_date=resolved.effective_rate_date,
            fallback_days=resolved.fallback_days,
            source=resolved.source,
            triangulated_via=resolved.triangulated_via,
            decimals=decimals,
            rounding_mode=rounding_mode,
            is_live=bool(self.dataset.get("_is_live", False)),
            fallback=bool(self.dataset.get("_fallback", False)),
        )

    def rate_series(
        self,
        from_ccy: str,
        to_ccy: str,
        start_date: str | None = None,
        end_date: str | None = None,
    ) -> RateSeriesResult:
        """Compute cross-currency rates and statistics across a date range."""
        from_norm = self.normalize_currency(from_ccy)
        to_norm = self.normalize_currency(to_ccy)
        both_daily = self._is_daily_currency(from_norm) and self._is_daily_currency(to_norm)

        default_start = self.earliest_date if both_daily else self.earliest_quarter
        default_end = (
            self.latest_date
            if both_daily
            else (self.spot_date if self.spot_date > self.latest_date else self.latest_date)
        )

        start_iso = str(start_date).strip() if start_date else default_start
        end_iso = str(end_date).strip() if end_date else default_end

        try:
            start_d = datetime.date.fromisoformat(start_iso)
            end_d = datetime.date.fromisoformat(end_iso)
        except ValueError as err:
            raise ValueError(f"Invalid ISO date in range: {err}") from err

        if start_d > end_d:
            raise ValueError(f"start_date ({start_iso}) must be <= end_date ({end_iso})")

        points: list[dict[str, Any]] = []
        series_source = str(self.dataset.get("source", "ecb-eurofxref-hist-90d"))

        if both_daily:
            for d_str in self.sorted_dates:
                if d_str < start_iso or d_str > end_iso:
                    continue
                res = self.resolve_rate(from_norm, to_norm, date=d_str, max_fallback_days=0)
                points.append({"date": d_str, "rate": res.rate})
        else:
            used_tr = False
            used_spot = False
            q6 = Decimal("0.000001")
            for q_str in self.sorted_quarters:
                if q_str < start_iso or q_str > end_iso:
                    continue
                q_map = {
                    **(self.rates_by_date.get(q_str) or {}),
                    **(self.treasury_quarterly.get(q_str) or {}),
                }
                rf = _resolve_rate_from_map_with_pegs(q_map, from_norm, self.base_currency)
                rt = _resolve_rate_from_map_with_pegs(q_map, to_norm, self.base_currency)
                if rf is None or rt is None:
                    continue
                r_val = 1.0 if from_norm == to_norm else float((rt / rf).quantize(q6, rounding=ROUND_HALF_EVEN))
                points.append({"date": q_str, "rate": r_val})
                used_tr = True

            spot_pt_date = self.spot_date if self.spot_date > self.latest_date else self.latest_date
            last_pt = points[-1]["date"] if points else ""
            if start_iso <= spot_pt_date <= end_iso and (not last_pt or spot_pt_date > last_pt):
                combined_spot = {
                    **(self.treasury_quarterly.get(self.latest_quarter) or {}),
                    **(self.rates_by_date.get(self.latest_date) or {}),
                    **self.spot_rates,
                }
                rf = _resolve_rate_from_map_with_pegs(combined_spot, from_norm, self.base_currency)
                rt = _resolve_rate_from_map_with_pegs(combined_spot, to_norm, self.base_currency)
                if rf is not None and rt is not None:
                    r_val = 1.0 if from_norm == to_norm else float((rt / rf).quantize(q6, rounding=ROUND_HALF_EVEN))
                    points.append({"date": spot_pt_date, "rate": r_val})
                    used_spot = True

            if used_tr and used_spot:
                series_source = "us-treasury-fiscaldata + open.er-api"
            elif used_tr:
                series_source = "us-treasury-fiscaldata"
            else:
                series_source = "open.er-api.com"

        if not points:
            return RateSeriesResult(
                from_ccy=from_norm,
                to_ccy=to_norm,
                start_date=start_iso,
                end_date=end_iso,
                count=0,
                min=None,
                max=None,
                mean=None,
                first=None,
                last=None,
                change_pct=None,
                source=series_source,
                points=[],
                is_live=bool(self.dataset.get("_is_live", False)),
                fallback=bool(self.dataset.get("_fallback", False)),
            )

        rates = [p["rate"] for p in points]
        min_rate = min(rates)
        max_rate = max(rates)
        first_rate = rates[0]
        last_rate = rates[-1]

        sum_dec = sum(Decimal(str(r)) for r in rates)
        mean_dec = (sum_dec / Decimal(len(rates))).quantize(Decimal("0.000001"), rounding=ROUND_HALF_EVEN)
        first_dec = Decimal(str(first_rate))
        last_dec = Decimal(str(last_rate))
        change_pct_dec = (((last_dec - first_dec) / first_dec) * Decimal("100")).quantize(
            Decimal("0.0001"), rounding=ROUND_HALF_EVEN
        )

        return RateSeriesResult(
            from_ccy=from_norm,
            to_ccy=to_norm,
            start_date=points[0]["date"],
            end_date=points[-1]["date"],
            count=len(points),
            min=min_rate,
            max=max_rate,
            mean=float(mean_dec),
            first=first_rate,
            last=last_rate,
            change_pct=float(change_pct_dec),
            source=series_source,
            points=points,
            is_live=bool(self.dataset.get("_is_live", False)),
            fallback=bool(self.dataset.get("_fallback", False)),
        )

    def macro_snapshot(self, country: str) -> MacroSnapshot:
        """Lookup macroeconomic indicators by ISO2, ISO3, or country name."""
        if not isinstance(country, str) or not country.strip():
            raise ValueError("country must be a non-empty ISO2, ISO3, or country name")

        q = country.strip()
        upper = q.upper()
        lower = q.lower()

        raw = (
            self.macro_by_iso2.get(upper)
            or self.macro_by_iso3.get(upper)
            or self.macro_by_name.get(lower)
        )
        if not raw:
            raise ValueError(f"Country not found in macro dataset: {country}")

        return MacroSnapshot(raw)

    def inflation_adjust(
        self,
        amount: Any,
        country: str,
        from_year: int,
        to_year: int,
        decimals: int = 2,
        rounding_mode: str = "half-even",
    ) -> InflationAdjustResult:
        """Adjust a monetary amount for compound CPI inflation forward or backward."""
        try:
            amt_dec = Decimal(str(amount))
        except Exception as err:
            raise TypeError(f"amount must be a valid numeric value (got {amount})") from err

        from_y = int(from_year)
        to_y = int(to_year)

        mode_key = str(rounding_mode).lower().replace("_", "-")
        if mode_key not in ROUNDING_MODES:
            raise ValueError(f"Unsupported rounding_mode: {rounding_mode}")
        mode = ROUNDING_MODES[mode_key]

        snap = self.macro_snapshot(country)
        cpi = snap.cpi_inflation_annual
        available_years = sorted(int(y) for y in cpi.keys())
        if not available_years:
            raise ValueError(f"No CPI inflation data available for {snap.iso2}")

        min_year = available_years[0]
        max_year = available_years[-1]

        if from_y < min_year or from_y > max_year or to_y < min_year or to_y > max_year:
            raise ValueError(
                f"Years must be within [{min_year}, {max_year}] for {snap.iso2} (got {from_y} -> {to_y})"
            )

        multiplier = Decimal("1")
        annual_rates: dict[str, float] = {}

        if from_y < to_y:
            for y in range(from_y + 1, to_y + 1):
                rate = cpi.get(str(y))
                if rate is None:
                    raise ValueError(f"Missing CPI rate for {snap.iso2} in year {y}")
                annual_rates[str(y)] = float(rate)
                multiplier *= Decimal("1") + Decimal(str(rate)) / Decimal("100")
        elif from_y > to_y:
            for y in range(to_y + 1, from_y + 1):
                rate = cpi.get(str(y))
                if rate is None:
                    raise ValueError(f"Missing CPI rate for {snap.iso2} in year {y}")
                annual_rates[str(y)] = float(rate)
                multiplier /= Decimal("1") + Decimal(str(rate)) / Decimal("100")

        q = Decimal("1") if decimals == 0 else Decimal(10) ** -decimals
        adjusted_amount_dec = (amt_dec * multiplier).quantize(q, rounding=mode)
        cumulative_pct_dec = ((multiplier - Decimal("1")) * Decimal("100")).quantize(
            Decimal("0.0001"), rounding=mode
        )
        multiplier_rounded = multiplier.quantize(Decimal("0.000001"), rounding=mode)

        return InflationAdjustResult(
            amount=float(amt_dec),
            country=snap.iso2,
            country_iso3=snap.iso3,
            country_name=snap.name,
            currency=snap.currency,
            from_year=from_y,
            to_year=to_y,
            adjusted_amount=float(adjusted_amount_dec),
            cumulative_inflation_pct=float(cumulative_pct_dec),
            multiplier=float(multiplier_rounded),
            annual_rates=annual_rates,
            source=snap.get("source", "worldbank-indicators-v2"),
            license=snap.get("license", "CC BY 4.0"),
        )

    def get_rates(
        self,
        base: str | None = None,
        date: str | None = None,
        symbols: list[str] | str | None = None,
        max_fallback_days: int = 10,
    ) -> dict[str, Any]:
        """Get exchange rates for multiple target currencies relative to base."""
        base_ccy = self.normalize_currency(base or self.base_currency)
        req_date, eff_date, fallback_days = self.resolve_effective_date(date, max_fallback_days)
        day_rates = self.rates_by_date.get(eff_date, {})
        has_global_spot = date is None and bool(self.spot_rates)

        if symbols is None:
            target_codes = [
                c
                for c in sorted(self.currency_map.keys())
                if c != base_ccy
                and (c == self.base_currency or c in day_rates or (has_global_spot and c in self.spot_rates))
            ]
        elif isinstance(symbols, str):
            target_codes = [
                self.normalize_currency(s.strip()) for s in symbols.split(",") if s.strip()
            ]
        else:
            target_codes = [self.normalize_currency(s) for s in symbols]

        rates_out: dict[str, float] = {}
        for code in target_codes:
            res = self.resolve_rate(
                base_ccy,
                code,
                date=eff_date if date is not None else None,
                max_fallback_days=max_fallback_days,
            )
            rates_out[code] = res.rate

        is_live = bool(self.dataset.get("_is_live", False))
        fallback = bool(self.dataset.get("_fallback", False))
        return {
            "base": base_ccy,
            "requested_date": req_date,
            "requestedDate": req_date,
            "effective_rate_date": eff_date,
            "effectiveRateDate": eff_date,
            "fallback_days": fallback_days,
            "fallbackDays": fallback_days,
            "source": self.dataset.get("source", "ecb-eurofxref-hist-90d"),
            "count": len(rates_out),
            "rates": rates_out,
            "is_live": is_live,
            "isLive": is_live,
            "fallback": fallback,
        }

    def list_currencies(self) -> list[dict[str, Any]]:
        """List all supported currencies with metadata."""
        return list(self.currency_map.values())

    def list_countries(self) -> list[dict[str, Any]]:
        """List all countries available in sovereign macro indicators."""
        return [
            {
                "iso2": m["iso2"],
                "iso3": m["iso3"],
                "name": m["name"],
                "name_de": m.get("nameDe") or m["name"],
                "region": m.get("region"),
                "currency": m.get("currency"),
                "latest_year": m.get("latestYear") or m.get("latest_year"),
                "gdp_usd": m.get("gdpUsd"),
                "gdp_per_capita_usd": m.get("gdpPerCapitaUsd"),
                "population": m.get("population"),
            }
            for m in self.dataset.get("macro", [])
        ]


_default_engine: FxEngine | None = None
LIVE_CACHE_TTL_SEC = 600.0
_live_engine_cache: dict[str, Any] = {"engine": None, "timestamp": 0.0}


def clear_live_cache() -> None:
    """Clear the 10-minute in-memory live ECB engine cache."""
    _live_engine_cache["engine"] = None
    _live_engine_cache["timestamp"] = 0.0


def get_default_engine() -> FxEngine:
    """Retrieve or lazily initialize the default singleton FxEngine."""
    global _default_engine
    if _default_engine is None:
        _default_engine = FxEngine()
    return _default_engine


def resolve_live_engine(
    timeout: float = 15.0,
    fetch_fn: Callable[[], str] | None = None,
) -> FxEngine:
    """Resolve an FxEngine backed by live ECB rates (10-min cache, 15s timeout, offline fallback)."""
    now = time.time()
    cached_eng = _live_engine_cache.get("engine")
    cached_ts = float(_live_engine_cache.get("timestamp") or 0.0)
    if fetch_fn is None and cached_eng is not None and (now - cached_ts) < LIVE_CACHE_TTL_SEC:
        return cached_eng

    base_seed = get_default_engine().dataset
    try:
        if fetch_fn is not None:
            ecb = parse_ecb_xml(fetch_fn())
        else:
            try:
                ecb = fetch_ecb_hist_90d(timeout=timeout)
            except Exception:
                ecb = fetch_ecb_daily(timeout=timeout)

        merged_rates = dict(base_seed.get("rates", {}))
        for d_str, day_rates in ecb.rates.items():
            existing = dict(merged_rates.get(d_str, {}))
            merged_day = {
                **existing,
                **day_rates,
                "BGN": day_rates.get("BGN") or existing.get("BGN") or 1.9558,
            }
            merged_rates[d_str] = merged_day

        live_ds = {
            **base_seed,
            "source": ecb.source or "ecb-eurofxref-hist-90d",
            "rates": merged_rates,
            "_is_live": True,
            "_fallback": False,
        }
        eng = FxEngine(dataset=live_ds)
        if fetch_fn is None:
            _live_engine_cache["engine"] = eng
            _live_engine_cache["timestamp"] = now
        return eng
    except Exception:
        fallback_ds = {
            **base_seed,
            "_is_live": False,
            "_fallback": True,
        }
        return FxEngine(dataset=fallback_ds)


def create_fx_engine(
    dataset: dict[str, Any] | None = None,
    seed_path: str | Path | None = None,
) -> FxEngine:
    """Factory creating an isolated FxEngine instance."""
    return FxEngine(dataset=dataset, seed_path=seed_path)


def resolve_rate(
    from_ccy: str,
    to_ccy: str,
    date: str | None = None,
    max_fallback_days: int = 10,
    rate_decimals: int = 6,
    rounding_mode: str = "half-even",
    live: bool = False,
) -> ResolvedRate:
    """Resolve exchange rate using default seed dataset (or live ECB feed when live=True)."""
    eng = resolve_live_engine() if live else get_default_engine()
    return eng.resolve_rate(
        from_ccy,
        to_ccy,
        date=date,
        max_fallback_days=max_fallback_days,
        rate_decimals=rate_decimals,
        rounding_mode=rounding_mode,
    )


def convert(
    amount: Any,
    from_ccy: str,
    to_ccy: str,
    date: str | None = None,
    decimals: int = 4,
    rounding_mode: str = "half-even",
    max_fallback_days: int = 10,
    live: bool = False,
) -> ConversionResult:
    """Convert monetary amount using default seed dataset (or live ECB feed when live=True)."""
    eng = resolve_live_engine() if live else get_default_engine()
    return eng.convert(
        amount,
        from_ccy,
        to_ccy,
        date=date,
        decimals=decimals,
        rounding_mode=rounding_mode,
        max_fallback_days=max_fallback_days,
    )


def rate_series(
    from_ccy: str,
    to_ccy: str,
    start_date: str | None = None,
    end_date: str | None = None,
    live: bool = False,
) -> RateSeriesResult:
    """Query FX rate series across date range using default seed dataset (or live ECB feed when live=True)."""
    eng = resolve_live_engine() if live else get_default_engine()
    return eng.rate_series(
        from_ccy,
        to_ccy,
        start_date=start_date,
        end_date=end_date,
    )


def macro_snapshot(country: str) -> MacroSnapshot:
    """Query macroeconomic snapshot using default seed dataset."""
    return get_default_engine().macro_snapshot(country)


def inflation_adjust(
    amount: Any,
    country: str,
    from_year: int,
    to_year: int,
    decimals: int = 2,
    rounding_mode: str = "half-even",
) -> InflationAdjustResult:
    """Adjust amount for inflation using default seed dataset."""
    return get_default_engine().inflation_adjust(
        amount,
        country,
        from_year,
        to_year,
        decimals=decimals,
        rounding_mode=rounding_mode,
    )


def get_rates(
    base: str | None = None,
    date: str | None = None,
    symbols: list[str] | str | None = None,
    max_fallback_days: int = 10,
    live: bool = False,
) -> dict[str, Any]:
    """Get multi-currency rate table using default seed dataset (or live ECB feed when live=True)."""
    eng = resolve_live_engine() if live else get_default_engine()
    return eng.get_rates(
        base=base,
        date=date,
        symbols=symbols,
        max_fallback_days=max_fallback_days,
    )


def list_currencies() -> list[dict[str, Any]]:
    """List supported currencies using default seed dataset."""
    return get_default_engine().list_currencies()


def list_countries() -> list[dict[str, Any]]:
    """List supported countries using default seed dataset."""
    return get_default_engine().list_countries()
