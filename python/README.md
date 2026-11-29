# shadojus-fx-macro

Zero-dependency Python 3.9+ library for audit-grade global foreign exchange reference rates (167 ISO-4217 currencies: ECB `eurofxref`, Open Exchange Rates spot, and U.S. Treasury FiscalData multi-quarter history), triangular cross-currency conversion through `EUR`, backward date resolution for weekends/holidays, and World Bank macroeconomic & CPI inflation indicators (241 economies, `1995–2025`).

## Features

- **Zero Third-Party Dependencies**: Pure Python standard library (`decimal`, `urllib`, `xml.etree.ElementTree`).
- **Audit-Grade Triangular Conversion**: Exact `Decimal` arithmetic through `EUR` avoiding floating-point drift.
- **Weekend & Holiday Fallback**: Resolves non-business days backward up to configurable fallback window.
- **ECB XML Parser**: Parses daily and 90-day historical `eurofxref` XML cubes with XML namespace handling.
- **SSRF-Protected Fetching**: Strict HTTPS allowlist validation for central bank and sovereign endpoints.
- **Sovereign Macro Indicators**: World Bank CPI inflation adjustment (forward compound inflation & backward deflation).

## Quickstart

```python
from shadojus_fx_macro import convert, resolve_rate, inflation_adjust, rate_series

# Cross-rate conversion
res = convert(1000, "USD", "JPY", date="2026-03-31", decimals=2)
print(res.converted)

# Rate resolution with weekend/holiday fallback
rate_info = resolve_rate("GBP", "EUR", date="2026-01-01")
print(rate_info.effective_rate_date, rate_info.rate)

# Sovereign inflation adjustment
adj = inflation_adjust(100.0, "USA", from_year=2015, to_year=2024)
print(adj.adjusted_amount, adj.cumulative_inflation_pct)
```

## License

MIT
