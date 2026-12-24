# shadojus-fx-macro

Zero-dependency Python 3.9+ client of [open-fx-macro](https://github.com/Shadojus/open-fx-macro): reference FX rates for 164 ISO 4217 currencies, exact conversion through `EUR`, backward date resolution over weekends and holidays, and World Bank macro and CPI indicators (193 countries and 48 aggregates, `1995–2025`). It uses the same data as the Node library and returns the same results.

## Features

- **No third-party dependencies**: Python standard library only (`decimal`, `urllib`, `xml.etree.ElementTree`).
- **Two rate layers**: ECB reference rates per business day; U.S. Treasury quarter-end rates for all other currencies. Both legs of a pair always come from the same date, and a quarter-end rate is used for at most 120 days.
- **Statutory pegs** (for example BGN, XPF, FKP) are derived exactly from the anchor currency and listed in `pegged`.
- **Exact conversion**: `Decimal` arithmetic through `EUR`, four rounding modes.
- **ECB XML parser** for the daily and historical `eurofxref` files.
- **HTTPS allowlist** for every outbound request.
- **Macro indicators**: GDP, population and CPI inflation adjustment in both directions. Missing values are `None`.

## Quickstart

```python
from shadojus_fx_macro import convert, resolve_rate, inflation_adjust, rate_series

# Cross-rate conversion
res = convert(1000, "USD", "JPY", date="2026-03-31", decimals=2)
print(res.converted)

# Rate resolution with weekend/holiday fallback
rate_info = resolve_rate("GBP", "EUR", date="2026-01-01")
print(rate_info.effective_rate_date, rate_info.rate)

# Quarter-end rate for a currency outside the ECB reference set
ngn = resolve_rate("EUR", "NGN")
print(ngn.effective_rate_date, ngn.source)

# Inflation adjustment
adj = inflation_adjust(100.0, "USA", from_year=2015, to_year=2024)
print(adj.adjusted_amount, adj.cumulative_inflation_pct)
```

## License

MIT
