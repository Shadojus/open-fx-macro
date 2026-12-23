# `@shadojus/open-fx-macro`

Zero-dependency Official Central-Bank Reference FX Rates, audit-grade triangular converter with automatic weekend/holiday backward resolution, and Sovereign Macro Indicators (GDP, CPI inflation, population).

**Live Tool:** <https://open-fx-macro.shadojus.com> (part of [shadojus.com/open](https://shadojus.com/open)).

## Features

- **Zero External Dependencies** — Pure Node.js ESM (`>= 22.5`, built-in `node:sqlite`, `node:http`, `node:crypto`) and pure Python 3.9+ stdlib (`python/`).
- **167 World Currencies & 241 Economies (`1995–2025`)** — Combines ECB `eurofxref` daily/90-day reference rates (31 ECB currencies, 129 business days), Open Exchange Rates global EUR spot rates (166 currencies), U.S. Treasury FiscalData multi-quarter historical rates (151 currencies across 15 quarters), and 241 World Bank CPI & sovereign macro snapshots (`1995–2025`, `CC BY 4.0`).
- **Audit-Grade Triangular FX Engine** — Exact `BigInt`-scaled rational decimal arithmetic through `EUR`, supporting `half-even` (banker's), `half-up`, `floor`, and `ceil` rounding modes.
- **Automatic Weekend & Holiday Backward Resolution** — `resolveRate(from, to, { date })` automatically resolves TARGET2 weekends and holidays backward to the last published ECB business day, returning `{ rate, requestedDate, effectiveRateDate, fallbackDays, source, triangulatedVia }`.
- **Official Central-Bank Parsers & Allowlisted HTTPS Fetchers** — Built-in zero-dep parsers for ECB `eurofxref` daily/90d XML, Frankfurter JSON, Deutsche Bundesbank SDMX (JSON/XML), Swiss National Bank (SNB) CSV, and World Bank Open Indicators v2 JSON, guarded by a strict HTTPS host allowlist.
- **Multi-Surface Delivery** — JavaScript/TypeScript library (`src/index.mjs`, `src/index.d.ts`), HTTP REST API with OpenAPI 3.1.0 + ETag `304` + IPv6 `/64` rate limiting (`src/server.mjs`), CLI (`src/cli.mjs`), MCP `2024-11-05` stdio server (`src/mcp.mjs`), SQLite builder (`tools/build-data.mjs`), Python package (`python/`), and Dark-Instrument Web Terminal (`docs/`).

## Installation

Install from this repository. The package is currently **not published** on npm or PyPI; packages with a similar name there do not come from this project.

```bash
git clone https://github.com/Shadojus/open-fx-macro.git
```

## Quick Start

### Node.js ESM

```js
import {
  resolveRate,
  convert,
  rateSeries,
  macroSnapshot,
  inflationAdjust
} from '@shadojus/open-fx-macro';

// Weekend/holiday backward resolution (2026-01-01 New Year -> 2025-12-31)
const rate = resolveRate('USD', 'JPY', { date: '2026-01-01' });
// => { from: 'USD', to: 'JPY', rate: ..., requestedDate: '2026-01-01', effectiveRateDate: '2025-12-31', fallbackDays: 1, triangulatedVia: 'EUR', source: 'ecb-eurofxref-hist-90d' }

// Exact decimal conversion
const conv = convert(1000, 'USD', 'CHF', { date: '2026-03-29', decimals: 2, roundingMode: 'half-even' });

// 90-day historical series
const series = rateSeries('EUR', 'USD', { startDate: '2026-01-02', endDate: '2026-03-31' });

// Sovereign macro snapshot & CPI purchasing power adjustment
const us = macroSnapshot('US');
const adj = inflationAdjust(1000, 'US', 2018, 2024);
```

### CLI

```bash
node src/cli.mjs convert 1000 USD JPY --date 2026-03-29
node src/cli.mjs rates --base EUR --symbols USD,GBP,CHF --json
node src/cli.mjs series EUR USD --start 2026-01-02 --end 2026-03-31
node src/cli.mjs macro DE
node src/cli.mjs inflation 1000 US 2018 2024
```

### HTTP REST API

```bash
PORT=3080 npm start
```

| Endpoint | Description |
| --- | --- |
| `GET /health` | Service health & dataset metadata |
| `GET /openapi.json` | OpenAPI 3.1.0 specification |
| `GET /v1/rates?base=EUR&date=2026-03-31&symbols=USD,GBP` | Reference FX rates table |
| `GET /v1/convert?amount=1000&from=USD&to=JPY&date=2026-03-29` | Audit-grade FX conversion |
| `GET /v1/series?from=EUR&to=USD&startDate=2026-01-02&endDate=2026-03-31` | Historical rate series & statistics |
| `GET /v1/macro/:country` | Sovereign macro snapshot (ISO2 / ISO3 / name) |
| `GET /v1/macro/:country/inflation?amount=1000&fromYear=2018&toYear=2024` | CPI inflation adjustment |
| `GET /v1/currencies` | Supported currencies & central-bank provenance |
| `GET /v1/sources` | Official data sources, licenses & HTTPS allowlist |

The server binds to `127.0.0.1` by default. Behind a reverse proxy, pass `createServer({ trustProxy: 1 })` with the number of trusted proxies, so that rate limiting uses the address reported by the proxy and not one chosen by the client.

### MCP (`2024-11-05`) stdio Server

```bash
npm run mcp
```

Exposes tools `resolve_fx_rate`, `convert_currency`, `get_fx_rates`, `get_fx_series`, `get_macro_snapshot`, `adjust_for_inflation`, `list_currencies`, `list_sources`, and resources `fxmacro://sources`, `fxmacro://meta`.

### SQLite Data Builder (`node:sqlite`)

```bash
npm run build:data
# Optional live refresh from ECB 90-day XML:
node tools/build-data.mjs --live
```

### Python (`shadojus-fx-macro`, stdlib-only)

```bash
PYTHONPATH=python/src python -m unittest discover -s python/tests -v
```

## Security

The MCP server is a local stdio process: it opens no network port, runs no shell commands and writes no files. Outbound requests happen only with `live` and only to the HTTPS hosts listed in `data/SOURCES.json`, including after redirects. To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Official Data Sources & Attribution

See [data/SOURCES.json](data/SOURCES.json) for full provenance and allowlisted hosts:

- **European Central Bank (ECB)** — Euro Foreign Exchange Reference Rates (`eurofxref-daily.xml`, `eurofxref-hist-90d.xml`)
- **Frankfurter / Deutsche Bundesbank SDMX (`BBEX3`) / Swiss National Bank (SNB)** — Compatible official central-bank normalizers
- **The World Bank Group** — Open Indicators API v2 (`FP.CPI.TOTL.ZG`, `NY.GDP.MKTP.CD`, `SP.POP.TOTL`), licensed under `CC BY 4.0`

## License

MIT — see [LICENSE](LICENSE).
