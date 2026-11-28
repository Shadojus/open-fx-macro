from __future__ import annotations

"""shadojus-fx-macro

Zero-dependency Python engine for ECB foreign exchange reference rates,
exact Decimal triangular cross-currency conversion through EUR,
weekend/holiday backward date resolution, and sovereign macroeconomic indicators.
"""

from shadojus_fx_macro.converter import (
    ConversionResult,
    FxEngine,
    InflationAdjustResult,
    MacroSnapshot,
    RateSeriesResult,
    ResolvedRate,
    clear_live_cache,
    convert,
    create_fx_engine,
    find_seed_path,
    find_sources_path,
    get_default_engine,
    get_rates,
    inflation_adjust,
    list_countries,
    list_currencies,
    load_seed_dataset,
    load_sources_manifest,
    macro_snapshot,
    rate_series,
    resolve_live_engine,
    resolve_rate,
    round_decimal,
)
from shadojus_fx_macro.ecb_xml import (
    ALLOWLISTED_HOSTS,
    OFFICIAL_URLS,
    AllowedUrlResult,
    ParsedFxFeed,
    fetch_allowed_text,
    fetch_ecb_daily,
    fetch_ecb_hist_90d,
    is_allowed_source_url,
    parse_ecb_xml,
)

__version__ = "1.0.0"

__all__ = [
    "__version__",
    # Converter API
    "FxEngine",
    "create_fx_engine",
    "get_default_engine",
    "resolve_rate",
    "convert",
    "rate_series",
    "macro_snapshot",
    "inflation_adjust",
    "get_rates",
    "list_currencies",
    "list_countries",
    "round_decimal",
    "load_seed_dataset",
    "load_sources_manifest",
    "find_seed_path",
    "find_sources_path",
    "resolve_live_engine",
    "clear_live_cache",
    "ResolvedRate",
    "ConversionResult",
    "RateSeriesResult",
    "MacroSnapshot",
    "InflationAdjustResult",
    # ECB XML & Allowlist API
    "ALLOWLISTED_HOSTS",
    "OFFICIAL_URLS",
    "AllowedUrlResult",
    "ParsedFxFeed",
    "is_allowed_source_url",
    "parse_ecb_xml",
    "fetch_allowed_text",
    "fetch_ecb_daily",
    "fetch_ecb_hist_90d",
]
