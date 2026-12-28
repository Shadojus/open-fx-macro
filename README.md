# `@shadojus/open-fx-macro`

Zero-dependency reference FX rates, an exact converter with backward resolution over weekends and holidays, and macro indicators (GDP, population, CPI inflation). The same engine and the same data on six surfaces: Node library, REST server, CLI, MCP server, Python client and web terminal.

**Live Tool:** <https://open-fx-macro.shadojus.com> (part of [shadojus.com/open](https://shadojus.com/open)).

## Features

- **No external dependencies**: pure Node.js ESM (`>= 22.5`, built-in `node:sqlite`, `node:http`, `node:crypto`) and pure Python 3.9+ standard library (`python/`).
- **164 currencies in two layers**:
  - *Daily*: the ECB euro foreign exchange reference rates, 29 currencies plus EUR, every TARGET business day from 2023-03-31.
  - *Quarter end*: the U.S. Treasury Reporting Rates of Exchange for all other currencies, 15 quarters from 2023-03-31.
  - *Statutory pegs* (for example BGN, XPF, FKP, MOP) are derived exactly from their anchor currency and marked in `pegged`.
- **Dates are never mixed**: a pair is daily only if both currencies are daily. Otherwise both legs come from the same quarter end, and a quarter-end rate is used for at most 120 days. Where no reference rate exists, the engine reports an error instead of a guess.
- **Exact arithmetic**: `BigInt`-scaled decimals through `EUR` (Python: `Decimal`), rounding modes `half-even`, `half-up`, `floor` and `ceil`. Node and Python return identical results.
- **Backward resolution**: `resolveRate(from, to, { date })` resolves weekends and TARGET closing days to the last ECB business day and returns `{ rate, inverseRate, requestedDate, effectiveRateDate, fallbackDays, source, triangulatedVia, pegged }`.
- **Macro data**: World Bank GDP, GDP per capita, population (each with its year) and annual CPI inflation `1995–2025` for 193 countries and 48 regional and income aggregates (`CC BY 4.0`). Missing values are `null`, never `0`.
- **Parsers and allowlisted HTTPS fetchers** for ECB XML, U.S. Treasury FiscalData JSON, World Bank Indicators JSON, Frankfurter JSON, Deutsche Bundesbank SDMX and Swiss National Bank CSV.
- **Six surfaces**: JavaScript/TypeScript library (`src/index.mjs`, `src/index.d.ts`), REST API with OpenAPI 3.1.0, ETag `304` and rate limiting (`src/server.mjs`), CLI (`src/cli.mjs`), MCP stdio server (`src/mcp.mjs`), Python package (`python/`) and web terminal (`docs/`).

These are reference rates for information. They are not transaction rates.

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
// => { from: 'USD', to: 'JPY', rate: ..., requestedDate: '2026-01-01', effectiveRateDate: '2025-12-31', fallbackDays: 1, triangulatedVia: 'EUR', source: 'ecb-eurofxref', pegged: [] }

// Exact decimal conversion
const conv = convert(1000, 'USD', 'CHF', { date: '2026-03-29', decimals: 2, roundingMode: 'half-even' });

// Daily series for ECB currencies, quarter ends for all others
const series = rateSeries('EUR', 'USD', { startDate: '2026-01-02', endDate: '2026-03-31' });
const quarterly = rateSeries('EUR', 'NGN'); // interval: 'quarter-end', source: 'us-treasury-fiscaldata'

// Macro snapshot and CPI purchasing power adjustment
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
node src/cli.mjs countries --json
node src/cli.mjs meta
```

`--live` on `rates`, `resolve`, `convert` and `series` fetches the current ECB rates instead of using the bundled dataset.

### HTTP REST API

```bash
PORT=3080 npm start
```

| Endpoint | Description |
| --- | --- |
| `GET /health` | Service health and dataset metadata |
| `GET /openapi.json` | OpenAPI 3.1.0 specification |
| `GET /v1/rates?base=EUR&date=2026-03-31&symbols=USD,GBP` | Reference FX rates table |
| `GET /v1/convert?amount=1000&from=USD&to=JPY&date=2026-03-29` | Exact FX conversion |
| `GET /v1/series?from=EUR&to=USD&startDate=2026-01-02&endDate=2026-03-31` | Historical rate series & statistics |
| `GET /v1/macro/:country` | Macro snapshot (ISO2 / ISO3 / name) |
| `GET /v1/macro/:country/inflation?amount=1000&fromYear=2018&toYear=2024` | CPI inflation adjustment |
| `GET /v1/currencies` | Supported currencies and where each rate comes from |
| `GET /v1/sources` | Data sources, licenses and HTTPS allowlist |

The server binds to `127.0.0.1` by default. Behind a reverse proxy, pass `createServer({ trustProxy: 1 })` with the number of trusted proxies, so that rate limiting uses the address reported by the proxy and not one chosen by the client.

### MCP stdio Server

```bash
npm run mcp
```

Exposes tools `resolve_fx_rate`, `convert_currency`, `get_fx_rates`, `get_fx_series`, `get_macro_snapshot`, `adjust_for_inflation`, `list_currencies`, `list_countries`, `list_sources`, and resources `fxmacro://sources`, `fxmacro://meta`.

### Data Builder

`data/seed.json` is the single readable original. Everything else is derived from it: the gzip copies for Node, Python and the web terminal, the copies of `data/SOURCES.json`, the browser build of the engine (`docs/engine.js`) and an optional SQLite database (`node:sqlite`).

```bash
npm run build:data
# Rebuild data/seed.json from the sources first (ECB history, U.S. Treasury quarters, World Bank):
node tools/build-data.mjs --live
```

### Python (`shadojus-fx-macro`, stdlib-only)

```bash
PYTHONPATH=python/src python -m unittest discover -s python/tests -v
```

## Security

The MCP server is a local stdio process: it opens no network port, runs no shell commands and writes no files. Outbound requests happen only with `live` and only to the HTTPS hosts listed in `data/SOURCES.json`, including after redirects. To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Data Sources and Attribution

See [data/SOURCES.json](data/SOURCES.json) for provenance, licenses and the allowlisted hosts.

| Source | Used for | Terms |
| --- | --- | --- |
| **European Central Bank**: Euro foreign exchange reference rates (`eurofxref`) | Daily rates, bundled and live | Free reuse with attribution (ECB copyright notice) |
| **U.S. Department of the Treasury, Bureau of the Fiscal Service**: Treasury Reporting Rates of Exchange (FiscalData) | Quarter-end rates, bundled | U.S. government work, public domain |
| **The World Bank**: World Development Indicators (`FP.CPI.TOTL.ZG`, `NY.GDP.MKTP.CD`, `NY.GDP.PCAP.CD`, `SP.POP.TOTL`) | Macro data, bundled | `CC BY 4.0` |
| **Frankfurter** (ECB reference data), **Deutsche Bundesbank** (SDMX `BBEX3`) | Parsers and optional live access only, no bundled data | Free reuse, name the source |
| **Swiss National Bank** (`devkum`) | Parser and optional live access only, no bundled data | Non-commercial use only (SNB copyright notice) |

Version 3.0.0 removed ExchangeRate-API (`open.er-api.com`): its terms do not allow redistribution. With it went the two currencies that only this source covered (CLF and XDR) and the offshore code CNH.

## License

MIT — see [LICENSE](LICENSE).
