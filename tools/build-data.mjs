#!/usr/bin/env node
/**
 * Build normalized SQLite database from data/seed.json & data/SOURCES.json using built-in node:sqlite.
 * Usage:
 *   node tools/build-data.mjs [--out data/fx-macro.sqlite] [--live] [--memory]
 */

import fs, { readFileSync, writeFileSync, unlinkSync, existsSync, mkdirSync } from 'node:fs';
import zlib from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { fetchEcbHist90d, fetchOpenErLatest, fetchUsTreasuryRates } from '../src/sources.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_SEED_PATH = resolve(ROOT, 'data/seed.json');
const DEFAULT_GZ_PATH = resolve(ROOT, 'data/fx-world.json.gz');
const DEFAULT_SOURCES_PATH = resolve(ROOT, 'data/SOURCES.json');
const DEFAULT_DB_PATH = resolve(ROOT, 'data/fx-macro.sqlite');
const SYNC_SEED_TARGETS = [
  resolve(ROOT, 'docs/data/seed.json'),
  resolve(ROOT, 'python/src/shadojus_fx_macro/data/seed.json')
];
const SYNC_GZ_TARGETS = [
  DEFAULT_GZ_PATH,
  resolve(ROOT, 'python/src/shadojus_fx_macro/data/fx-world.json.gz')
];
const SYNC_SOURCES_TARGETS = [
  resolve(ROOT, 'docs/data/SOURCES.json'),
  resolve(ROOT, 'python/src/shadojus_fx_macro/data/SOURCES.json')
];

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
    const ecb = await fetchEcbHist90d();
    for (const [date, dayRates] of Object.entries(ecb.rates)) {
      const existing = seed.rates[date] || {};
      seed.rates[date] = {
        ...existing,
        ...dayRates,
        BGN: dayRates.BGN ?? existing.BGN ?? 1.9558
      };
    }
    try {
      const er = await fetchOpenErLatest();
      const d0 = er.dates[0];
      if (d0 && er.rates[d0]) {
        seed.spotRates = { ...(seed.spotRates || {}), ...er.rates[d0] };
        seed.spotDate = d0;
      }
    } catch { /* keep bundled spotRates */ }
    try {
      const eurUsdByDate = {};
      for (const [d, m] of Object.entries(seed.rates)) {
        if (m.USD > 0) eurUsdByDate[d] = m.USD;
      }
      const tr = await fetchUsTreasuryRates({ eurUsdByDate });
      seed.treasuryQuarterlyRates = seed.treasuryQuarterlyRates || {};
      for (const [q, qm] of Object.entries(tr.rates)) {
        seed.treasuryQuarterlyRates[q] = { ...(seed.treasuryQuarterlyRates[q] || {}), ...qm };
      }
    } catch { /* keep bundled treasuryQuarterlyRates */ }

    const allDates = Object.keys(seed.rates).sort();
    const orderedRates = {};
    for (const d of allDates) orderedRates[d] = seed.rates[d];
    seed.rates = orderedRates;
    seed.dateRange = {
      startDate: allDates[0],
      endDate: allDates[allDates.length - 1],
      businessDays: allDates.length
    };
    seed.generatedAt = new Date().toISOString();
    writeFileSync(seedPath, JSON.stringify(seed, null, 2) + '\n', 'utf8');
  }

  if (!inMemory) {
    const seedText = JSON.stringify(seed, null, 2) + '\n';
    const gzBuf = zlib.gzipSync(Buffer.from(JSON.stringify(seed), 'utf8'), { level: 9 });
    const sourcesText = JSON.stringify(sources, null, 2) + '\n';
    for (const target of SYNC_SEED_TARGETS) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, seedText, 'utf8');
    }
    for (const target of SYNC_GZ_TARGETS) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, gzBuf);
    }
    for (const target of SYNC_SOURCES_TARGETS) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, sourcesText, 'utf8');
    }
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

      CREATE TABLE spot_rates (
        currency TEXT PRIMARY KEY,
        eur_rate REAL NOT NULL,
        spot_date TEXT NOT NULL,
        FOREIGN KEY (currency) REFERENCES currencies(code)
      );

      CREATE TABLE macro_countries (
        iso2 TEXT PRIMARY KEY,
        iso3 TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        name_de TEXT NOT NULL,
        region TEXT NOT NULL,
        currency TEXT NOT NULL,
        latest_year INTEGER NOT NULL,
        gdp_usd INTEGER NOT NULL,
        gdp_per_capita_usd INTEGER NOT NULL,
        population INTEGER NOT NULL,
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
    insertMeta.run('source', String(seed.source || 'ecb-eurofxref-hist-90d'));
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

    const insertSpot = db.prepare(
      'INSERT INTO spot_rates (currency, eur_rate, spot_date) VALUES (?, ?, ?)'
    );
    const spotDate = String(seed.spotDate || '');
    let spotRows = 0;
    db.exec('BEGIN');
    for (const [ccy, val] of Object.entries(seed.spotRates || {})) {
      if (!validCcys.has(ccy)) continue;
      insertSpot.run(ccy, val, spotDate);
      spotRows += 1;
    }
    db.exec('COMMIT');

    const insertCountry = db.prepare(
      'INSERT INTO macro_countries (iso2, iso3, name, name_de, region, currency, latest_year, gdp_usd, gdp_per_capita_usd, population, source, license) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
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
        m.currency,
        m.latestYear,
        m.gdpUsd,
        m.gdpPerCapitaUsd,
        m.population,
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
      spotRows,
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
