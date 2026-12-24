#!/usr/bin/env node
/**
 * Derive everything that is generated from data/seed.json and data/SOURCES.json:
 * the gzip copies for Node, Python and the web terminal, docs/engine.js, and a normalized
 * SQLite database (built-in node:sqlite).
 *
 * Usage:
 *   node tools/build-data.mjs [--out data/fx-macro.sqlite] [--live] [--memory]
 *
 * --live    rebuild data/seed.json from the sources first: ECB reference rates since the first
 *           Treasury quarter, the U.S. Treasury quarters and the World Bank macro indicators
 * --memory  build the database in memory only and write no files
 */

import fs, { readFileSync, writeFileSync, unlinkSync, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import zlib from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  fetchEcbHist,
  fetchUsTreasuryRates,
  fetchWorldBankSeries,
  fetchWorldBankEconomies
} from '../src/sources.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_SEED_PATH = resolve(ROOT, 'data/seed.json');
const DEFAULT_SOURCES_PATH = resolve(ROOT, 'data/SOURCES.json');
const DEFAULT_DB_PATH = resolve(ROOT, 'data/fx-macro.sqlite');
const ENGINE_PATH = resolve(ROOT, 'src/engine.mjs');
// data/seed.json is the readable original; everything below is derived from it.
const SYNC_GZ_TARGETS = [
  resolve(ROOT, 'data/fx-world.json.gz'),
  resolve(ROOT, 'docs/data/fx-world.json.gz'),
  resolve(ROOT, 'python/src/shadojus_fx_macro/data/fx-world.json.gz')
];
const SYNC_SOURCES_TARGETS = [
  resolve(ROOT, 'docs/data/SOURCES.json'),
  resolve(ROOT, 'python/src/shadojus_fx_macro/data/SOURCES.json')
];
const BROWSER_ENGINE_PATH = resolve(ROOT, 'docs/engine.js');

/**
 * The engine as a classic script for the web terminal. A classic script also runs from file://,
 * where browsers refuse to load ES modules. The engine has no imports, so dropping the `export`
 * keywords and publishing the public names on one global is the whole transformation.
 */
export function browserEngineSource(moduleSource) {
  const names = [];
  const body = moduleSource
    .replace(/\r\n/g, '\n')
    .replace(/^export (const|function) ([A-Za-z_$][\w$]*)/gm, (_, kind, name) => {
      names.push(name);
      return `${kind} ${name}`;
    });
  if (/^\s*(import|export)\b/m.test(body)) {
    throw new Error('src/engine.mjs must only use `export const` and `export function` and no imports');
  }
  return [
    '// Generated from src/engine.mjs by tools/build-data.mjs. Do not edit; run `npm run build:data`.',
    '(() => {',
    "'use strict';",
    body.trimEnd(),
    `globalThis.OpenFxMacroEngine = Object.freeze({ ${names.join(', ')} });`,
    '})();',
    ''
  ].join('\n');
}

/** Readable but compact: one line per rate date, quarter, currency and economy. */
export function stringifySeed(seed) {
  const rows = (value) =>
    Array.isArray(value)
      ? `[\n${value.map((v) => `    ${JSON.stringify(v)}`).join(',\n')}\n  ]`
      : `{\n${Object.entries(value)
          .map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`)
          .join(',\n')}\n  }`;
  const rowKeys = new Set(['currencies', 'rates', 'treasuryQuarterlyRates', 'macro']);
  const parts = Object.entries(seed).map(
    ([k, v]) => `  ${JSON.stringify(k)}: ${rowKeys.has(k) && v && typeof v === 'object' ? rows(v) : JSON.stringify(v)}`
  );
  return `{\n${parts.join(',\n')}\n}\n`;
}

function sortedByKey(obj) {
  return Object.fromEntries(Object.keys(obj).sort().map((k) => [k, obj[k]]));
}

/** Rebuild both FX layers from their sources. Changes `seed` in place. */
export async function refreshSeed(seed, { fetchImpl } = {}) {
  const quarters = Object.keys(seed.treasuryQuarterlyRates || {}).sort();
  const startDate = [quarters[0], Object.keys(seed.rates || {}).sort()[0]].filter(Boolean).sort()[0];
  const ecb = await fetchEcbHist({ fetchImpl, timeoutMs: 60000 });
  const rates = {};
  for (const date of ecb.dates) {
    if (!startDate || date >= startDate) rates[date] = ecb.rates[date];
  }
  seed.rates = rates;

  const eurUsdByDate = {};
  for (const [d, m] of Object.entries(rates)) {
    if (m.USD > 0) eurUsdByDate[d] = m.USD;
  }
  const treasury = await fetchUsTreasuryRates({ fetchImpl, eurUsdByDate, since: startDate, timeoutMs: 60000 });
  seed.treasuryQuarterlyRates = sortedByKey(treasury.rates);

  const allDates = Object.keys(rates);
  const allQuarters = Object.keys(seed.treasuryQuarterlyRates);
  seed.dateRange = {
    startDate: allDates[0],
    endDate: allDates[allDates.length - 1],
    businessDays: allDates.length
  };
  seed.treasuryQuarterRange = {
    startDate: allQuarters[0],
    endDate: allQuarters[allQuarters.length - 1],
    quarters: allQuarters.length
  };
  seed.generatedAt = new Date().toISOString();
  return seed;
}

const MACRO_START_YEAR = 1995;

/**
 * Rebuild the macro layer from the World Bank. An economy is listed if it has at least one CPI
 * value. German names and the currency of an economy are maintained by hand in data/seed.json
 * and carried over; a new economy gets its English name and no currency until someone adds them.
 */
export async function refreshMacro(seed, { fetchImpl } = {}) {
  const opts = { fetchImpl, timeoutMs: 60000, startYear: MACRO_START_YEAR };
  const [economies, cpi, gdp, gdpPc, pop] = await Promise.all([
    fetchWorldBankEconomies({ fetchImpl, timeoutMs: 60000 }),
    fetchWorldBankSeries('FP.CPI.TOTL.ZG', opts),
    fetchWorldBankSeries('NY.GDP.MKTP.CD', opts),
    fetchWorldBankSeries('NY.GDP.PCAP.CD', opts),
    fetchWorldBankSeries('SP.POP.TOTL', opts)
  ]);
  const known = new Map((seed.macro || []).map((m) => [m.iso2, m]));
  const latest = (series) => {
    const years = Object.keys(series || {}).sort();
    const year = years[years.length - 1];
    return year ? { year: Number(year), value: series[year] } : { year: null, value: null };
  };
  const macro = [];
  for (const e of economies) {
    const cpiSeries = cpi[e.iso2];
    if (!e.iso2 || !cpiSeries || Object.keys(cpiSeries).length === 0) continue;
    const old = known.get(e.iso2);
    const g = latest(gdp[e.iso2]);
    const pc = gdpPc[e.iso2]?.[String(g.year)] ?? null;
    const p = latest(pop[e.iso2]);
    macro.push({
      iso2: e.iso2,
      iso3: e.iso3,
      name: old?.name || e.name,
      nameDe: old?.nameDe || old?.name || e.name,
      region: e.region,
      aggregate: e.aggregate,
      currency: old?.currency ?? null,
      latestYear: latest(cpiSeries).year,
      gdpUsd: g.value === null ? null : Math.round(g.value),
      gdpPerCapitaUsd: pc === null ? null : Math.round(pc),
      gdpYear: g.year,
      population: p.value === null ? null : Math.round(p.value),
      populationYear: p.year,
      cpiInflationAnnual: Object.fromEntries(
        Object.keys(cpiSeries)
          .sort()
          .map((y) => [y, Number(cpiSeries[y].toFixed(2))])
      ),
      source: 'worldbank-indicators-v2',
      license: 'CC BY 4.0'
    });
  }
  // Countries first in the previous order, new ones and aggregates after them.
  const order = new Map((seed.macro || []).map((m, i) => [m.iso2, i]));
  macro.sort(
    (a, b) =>
      (order.get(a.iso2) ?? 1e6) - (order.get(b.iso2) ?? 1e6) || a.name.localeCompare(b.name, 'en')
  );
  seed.macro = macro;
  return seed;
}

export async function buildDatabase({
  seedPath = DEFAULT_SEED_PATH,
  sourcesPath = DEFAULT_SOURCES_PATH,
  outPath = DEFAULT_DB_PATH,
  live = false,
  inMemory = false
} = {}) {
  const seed = JSON.parse(readFileSync(seedPath, 'utf8'));
  const sources = JSON.parse(readFileSync(sourcesPath, 'utf8'));

  if (live) {
    await refreshSeed(seed);
    await refreshMacro(seed);
    writeFileSync(seedPath, stringifySeed(seed), 'utf8');
  }

  if (!inMemory) {
    const gzBuf = zlib.gzipSync(Buffer.from(JSON.stringify(seed), 'utf8'), { level: 9 });
    for (const target of SYNC_GZ_TARGETS) {
      mkdirSync(dirname(target), { recursive: true });
      if (!existsSync(target) || !readFileSync(target).equals(gzBuf)) writeFileSync(target, gzBuf);
    }
    for (const target of SYNC_SOURCES_TARGETS) {
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(sourcesPath, target);
    }
    fs.writeFileSync(BROWSER_ENGINE_PATH, browserEngineSource(fs.readFileSync(ENGINE_PATH, 'utf8')));
  }

  if (!inMemory && existsSync(outPath)) {
    unlinkSync(outPath);
  }

  const db = new DatabaseSync(inMemory ? ':memory:' : outPath);
  try {
    db.exec(`
      PRAGMA journal_mode = OFF;
      PRAGMA synchronous = OFF;

      CREATE TABLE metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE sources (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        institution TEXT NOT NULL,
        url TEXT NOT NULL,
        format TEXT NOT NULL,
        cadence TEXT NOT NULL,
        license TEXT NOT NULL,
        category TEXT NOT NULL
      );

      CREATE TABLE currencies (
        code TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        name_de TEXT NOT NULL,
        symbol TEXT NOT NULL,
        minor_unit INTEGER NOT NULL,
        ecb_reference INTEGER NOT NULL,
        source TEXT NOT NULL
      );

      CREATE TABLE fx_rates (
        rate_date TEXT NOT NULL,
        currency TEXT NOT NULL,
        eur_rate REAL NOT NULL,
        PRIMARY KEY (rate_date, currency),
        FOREIGN KEY (currency) REFERENCES currencies(code)
      );

      CREATE INDEX idx_fx_rates_currency_date ON fx_rates (currency, rate_date);

      CREATE TABLE treasury_quarterly_rates (
        quarter_date TEXT NOT NULL,
        currency TEXT NOT NULL,
        eur_rate REAL NOT NULL,
        PRIMARY KEY (quarter_date, currency),
        FOREIGN KEY (currency) REFERENCES currencies(code)
      );

      CREATE TABLE macro_countries (
        iso2 TEXT PRIMARY KEY,
        iso3 TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        name_de TEXT NOT NULL,
        region TEXT NOT NULL,
        is_aggregate INTEGER NOT NULL,
        currency TEXT,
        latest_year INTEGER NOT NULL,
        gdp_usd INTEGER,
        gdp_per_capita_usd INTEGER,
        gdp_year INTEGER,
        population INTEGER,
        population_year INTEGER,
        source TEXT NOT NULL,
        license TEXT NOT NULL
      );

      CREATE TABLE macro_cpi (
        iso2 TEXT NOT NULL,
        year INTEGER NOT NULL,
        cpi_pct REAL NOT NULL,
        PRIMARY KEY (iso2, year),
        FOREIGN KEY (iso2) REFERENCES macro_countries(iso2)
      );
    `);

    const insertMeta = db.prepare('INSERT INTO metadata (key, value) VALUES (?, ?)');
    insertMeta.run('schemaVersion', String(seed.schemaVersion || '2.0.0'));
    insertMeta.run('generatedAt', String(seed.generatedAt || ''));
    insertMeta.run('baseCurrency', String(seed.baseCurrency || 'EUR'));
    insertMeta.run('source', String(seed.source || 'ecb-eurofxref'));
    insertMeta.run('macroSource', String(seed.macroSource || 'worldbank-indicators-v2'));

    const insertSource = db.prepare(
      'INSERT INTO sources (id, name, institution, url, format, cadence, license, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (const s of sources.sources || []) {
      insertSource.run(s.id, s.name, s.institution, s.url, s.format, s.cadence, s.license, s.category);
    }

    const validCcys = new Set();
    const insertCurrency = db.prepare(
      'INSERT INTO currencies (code, name, name_de, symbol, minor_unit, ecb_reference, source) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const c of seed.currencies || []) {
      validCcys.add(c.code);
      insertCurrency.run(
        c.code,
        c.name,
        c.nameDe || c.name,
        c.symbol,
        c.minorUnit,
        c.ecbReference ? 1 : 0,
        c.source
      );
    }

    const insertRate = db.prepare(
      'INSERT INTO fx_rates (rate_date, currency, eur_rate) VALUES (?, ?, ?)'
    );
    let rateRows = 0;
    db.exec('BEGIN');
    for (const [date, dayRates] of Object.entries(seed.rates || {})) {
      for (const [ccy, val] of Object.entries(dayRates)) {
        if (!validCcys.has(ccy)) continue;
        insertRate.run(date, ccy, val);
        rateRows += 1;
      }
    }
    db.exec('COMMIT');

    const insertTreasury = db.prepare(
      'INSERT INTO treasury_quarterly_rates (quarter_date, currency, eur_rate) VALUES (?, ?, ?)'
    );
    let treasuryRows = 0;
    db.exec('BEGIN');
    for (const [qDate, qRates] of Object.entries(seed.treasuryQuarterlyRates || {})) {
      for (const [ccy, val] of Object.entries(qRates)) {
        if (!validCcys.has(ccy)) continue;
        insertTreasury.run(qDate, ccy, val);
        treasuryRows += 1;
      }
    }
    db.exec('COMMIT');

    const insertCountry = db.prepare(
      'INSERT INTO macro_countries (iso2, iso3, name, name_de, region, is_aggregate, currency, latest_year, gdp_usd, gdp_per_capita_usd, gdp_year, population, population_year, source, license) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const insertCpi = db.prepare(
      'INSERT INTO macro_cpi (iso2, year, cpi_pct) VALUES (?, ?, ?)'
    );
    let cpiRows = 0;
    db.exec('BEGIN');
    for (const m of seed.macro || []) {
      insertCountry.run(
        m.iso2,
        m.iso3,
        m.name,
        m.nameDe || m.name,
        m.region,
        m.aggregate ? 1 : 0,
        m.currency,
        m.latestYear,
        m.gdpUsd ?? null,
        m.gdpPerCapitaUsd ?? null,
        m.gdpYear ?? null,
        m.population ?? null,
        m.populationYear ?? null,
        m.source,
        m.license
      );
      for (const [yr, pct] of Object.entries(m.cpiInflationAnnual || {})) {
        insertCpi.run(m.iso2, Number(yr), pct);
        cpiRows += 1;
      }
    }
    db.exec('COMMIT');

    const stats = {
      outPath: inMemory ? ':memory:' : outPath,
      sources: db.prepare('SELECT COUNT(*) AS n FROM sources').get().n,
      currencies: db.prepare('SELECT COUNT(*) AS n FROM currencies').get().n,
      fxRates: rateRows,
      treasuryQuarterlyRows: treasuryRows,
      businessDays: db.prepare('SELECT COUNT(DISTINCT rate_date) AS n FROM fx_rates').get().n,
      countries: db.prepare('SELECT COUNT(*) AS n FROM macro_countries').get().n,
      cpiRows
    };
    return stats;
  } finally {
    db.close();
  }
}

function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    const entryReal = fs.realpathSync(process.argv[1]);
    const selfReal = fs.realpathSync(fileURLToPath(metaUrl));
    return pathToFileURL(entryReal).href === pathToFileURL(selfReal).href;
  } catch {
    try {
      return pathToFileURL(process.argv[1]).href === metaUrl;
    } catch {
      return false;
    }
  }
}

if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2);
  const live = args.includes('--live');
  const inMemory = args.includes('--memory');
  const outIdx = args.indexOf('--out');
  const outPath = outIdx >= 0 && args[outIdx + 1] ? resolve(args[outIdx + 1]) : DEFAULT_DB_PATH;

  buildDatabase({ outPath, live, inMemory })
    .then((stats) => {
      console.log(JSON.stringify({ ok: true, ...stats }, null, 2));
    })
    .catch((err) => {
      console.error(`build-data failed: ${err.message}`);
      process.exitCode = 1;
    });
}
