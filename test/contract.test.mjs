import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  resolveRate,
  convert,
  getRates,
  rateSeries,
  macroSnapshot,
  inflationAdjust,
  listCurrencies,
  listCountries,
  listSources,
  getDatasetMeta,
  roundDecimal,
  isAllowedSourceUrl,
  parseEcbXml,
  parseFrankfurterJson,
  parseUsTreasuryJson,
  parseBundesbankSdmx,
  parseSnbRates,
  parseWorldBankIndicator,
  fetchAllowedText,
  fetchEcbDaily,
  fetchWorldBankIndicator,
  clearLiveCache,
  createFxEngine,
  isQuarterEnd,
  STATUTORY_ANCHOR_PEGS
} from '../src/index.mjs';
import { createServer, clientIpFrom, normalizeClientIp, RateLimiter } from '../src/server.mjs';
import { runCli } from '../src/cli.mjs';
import { handleMcpRequest, MCP_PROTOCOL_VERSION } from '../src/mcp.mjs';
import { buildDatabase, stringifySeed, browserEngineSource } from '../tools/build-data.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

test('dataset metadata and coverage: 160+ currencies, 190+ countries, daily layer as long as the quarterly one', () => {
  const meta = getDatasetMeta();
  assert.equal(meta.baseCurrency, 'EUR');
  assert.ok(meta.currencyCount >= 160, `expected >= 160 currencies, got ${meta.currencyCount}`);
  assert.ok(meta.dailyCurrencyCount >= 40, `expected >= 40 daily currencies, got ${meta.dailyCurrencyCount}`);
  assert.ok(meta.countryCount >= 190, `expected >= 190 countries, got ${meta.countryCount}`);
  assert.equal(meta.economyCount, meta.countryCount + meta.aggregateCount);
  assert.ok(meta.treasuryQuarters >= 12, `expected >= 12 Treasury quarters, got ${meta.treasuryQuarters}`);
  assert.ok(meta.earliestDate <= meta.earliestQuarter, 'ECB days reach back to the first Treasury quarter');
  assert.equal(listCurrencies().length, meta.currencyCount);
  assert.equal(listCountries().length, meta.economyCount);

  // No hole in the daily layer: TARGET closes for at most five days in a row (Easter, Christmas).
  const days = rateSeries('EUR', 'USD').points.map((p) => p.date);
  assert.equal(days.length, meta.businessDays);
  for (let i = 1; i < days.length; i++) {
    const gap = (Date.parse(days[i]) - Date.parse(days[i - 1])) / 86400000;
    assert.ok(gap <= 5, `gap of ${gap} days before ${days[i]}`);
  }

  // Every source named in the data is an entry of the manifest; no bundled or contacted third party beyond it.
  const sourceIds = new Set(listSources().sources.map((s) => s.id));
  for (const c of listCurrencies()) assert.ok(sourceIds.has(c.source), `${c.code}: unknown source ${c.source}`);
  assert.ok(sourceIds.has(meta.source) && sourceIds.has(meta.treasurySource) && sourceIds.has(meta.macroSource));
  assert.doesNotMatch(JSON.stringify(listSources()), /open\.er-api|exchangerate/i);
});

test('macro data: real currencies, flagged aggregates, values dated by year, null instead of 0', () => {
  const countries = listCountries();
  const codes = new Set(listCurrencies().map((c) => c.code));
  for (const c of countries) {
    if (c.aggregate) continue;
    assert.ok(codes.has(c.currency), `${c.iso2}: currency ${c.currency} is not in the catalog`);
    assert.notEqual(c.gdpUsd, 0, `${c.iso2}: missing GDP must be null`);
  }
  const expected = { AR: 'ARS', VN: 'VND', KE: 'KES', NG: 'NGN', EG: 'EGP', BG: 'EUR', EC: 'USD', DE: 'EUR' };
  for (const [iso2, currency] of Object.entries(expected)) assert.equal(macroSnapshot(iso2).currency, currency);
  assert.equal(macroSnapshot('World').aggregate, true);
  for (const c of countries) {
    assert.equal(c.gdpUsd === null, c.gdpYear === null, `${c.iso2}: GDP and its year belong together`);
    assert.equal(c.population === null, c.populationYear === null, c.iso2);
  }
  // The United States publish GDP a year ahead of the World Bank CPI series: both years are reported
  const us = macroSnapshot('US');
  assert.ok(us.gdpYear >= us.latestYear);
  assert.equal(macroSnapshot('TV').latestCpiPct, 0.5);
});

test('resolveRate performs EUR triangular cross-rate and weekend/holiday backward resolution', () => {
  // 2026-01-01 is New Year's Day (TARGET2 holiday) -> resolves back 1 day to 2025-12-31
  const holiday = resolveRate('USD', 'JPY', { date: '2026-01-01' });
  assert.equal(holiday.requestedDate, '2026-01-01');
  assert.equal(holiday.effectiveRateDate, '2025-12-31');
  assert.equal(holiday.fallbackDays, 1);
  assert.equal(holiday.triangulatedVia, 'EUR');
  assert.ok(holiday.rate > 100 && holiday.rate < 200);

  // 2026-03-29 is Sunday -> resolves back 2 days to Friday 2026-03-27
  const sunday = resolveRate('GBP', 'CHF', { date: '2026-03-29' });
  assert.equal(sunday.requestedDate, '2026-03-29');
  assert.equal(sunday.effectiveRateDate, '2026-03-27');
  assert.equal(sunday.fallbackDays, 2);
  assert.equal(sunday.triangulatedVia, 'EUR');

  // Verify exact triangulation consistency: (EUR->CHF) / (EUR->GBP) == GBP->CHF
  const eurChf = resolveRate('EUR', 'CHF', { date: '2026-03-27' });
  const eurGbp = resolveRate('EUR', 'GBP', { date: '2026-03-27' });
  assert.equal(eurChf.triangulatedVia, null);
  assert.ok(Math.abs(sunday.rate - eurChf.rate / eurGbp.rate) < 1e-5);

  // Identity conversion
  const same = resolveRate('EUR', 'EUR', { date: '2026-03-31' });
  assert.equal(same.rate, 1);
  assert.equal(same.fallbackDays, 0);

  // 2026-11-28 is a Saturday -> Friday 2026-11-27
  const novSat = resolveRate('USD', 'EUR', { date: '2026-11-28' });
  assert.equal(novSat.requestedDate, '2026-11-28');
  assert.equal(novSat.effectiveRateDate, '2026-11-27');
  assert.equal(novSat.fallbackDays, 1);
  assert.equal(novSat.source, 'ecb-eurofxref');

  // Without a date the latest business day is used; a date beyond the fallback window is an error, never a guess
  const { latestDate } = getDatasetMeta();
  assert.equal(convert(100, 'USD', 'EUR').effectiveRateDate, latestDate);
  assert.throws(() => resolveRate('USD', 'EUR', { date: '2031-01-01' }), /No FX reference rate found/);
  assert.throws(() => resolveRate('USD', 'EUR', { date: '2026-02-30' }), /Non-existent calendar date/);
  assert.throws(() => resolveRate('USD', 'XXX'), /Unsupported currency code/);

  // A mid-2026 date resolves on its own day (the earlier dataset had a hole from April to August 2026)
  assert.equal(resolveRate('EUR', 'USD', { date: '2026-06-17' }).fallbackDays, 0);
});

test('exact decimal rounding modes (half-even, half-up, floor, ceil) and convert()', () => {
  assert.equal(roundDecimal('2.5', 0, 'half-even'), 2);
  assert.equal(roundDecimal('3.5', 0, 'half-even'), 4);
  assert.equal(roundDecimal('2.5', 0, 'half-up'), 3);
  assert.equal(roundDecimal('2.1', 0, 'ceil'), 3);
  assert.equal(roundDecimal('2.9', 0, 'floor'), 2);
  assert.equal(roundDecimal('-2.1', 0, 'floor'), -3);
  assert.equal(roundDecimal('-2.9', 0, 'ceil'), -2);

  const conv = convert(1000, 'USD', 'EUR', { date: '2026-03-28', decimals: 2, roundingMode: 'half-even' });
  assert.equal(conv.requestedDate, '2026-03-28');
  assert.equal(conv.effectiveRateDate, '2026-03-27');
  assert.equal(conv.fallbackDays, 1);
  assert.equal(conv.decimals, 2);
  assert.ok(conv.converted > 800 && conv.converted < 1100);
});

test('rateSeries returns ordered points and summary stats', () => {
  const s = rateSeries('EUR', 'USD', { startDate: '2026-01-02', endDate: '2026-03-31' });
  assert.equal(s.from, 'EUR');
  assert.equal(s.to, 'USD');
  assert.ok(s.count >= 60);
  assert.ok(s.min <= s.mean && s.mean <= s.max);
  assert.equal(s.first, s.points[0].rate);
  assert.equal(s.last, s.points[s.points.length - 1].rate);
  for (let i = 1; i < s.points.length; i++) {
    assert.ok(s.points[i].date > s.points[i - 1].date);
  }

  // Non-ECB currencies: one point per U.S. Treasury quarter end
  const sGlobal = rateSeries('EUR', 'AED');
  assert.ok(sGlobal.count >= 15, `expected >= 15 points for EUR->AED, got ${sGlobal.count}`);
  assert.equal(sGlobal.source, 'us-treasury-fiscaldata');
  assert.equal(sGlobal.interval, 'quarter-end');
  assert.ok(sGlobal.points.every((p) => isQuarterEnd(p.date)));
  assert.equal(s.interval, 'business-day');
  assert.ok(rateSeries('USD', 'NGN').count >= 15);
});

test('quarterly layer: both legs from the same quarter end, published USD rates survive the EUR route', () => {
  const { latestQuarter } = getDatasetMeta();

  // The dirham is pegged at 3.6725 per dollar and Treasury reports it as 3.673: no drift through EUR
  for (const date of ['2024-08-15', '2025-08-10', undefined]) {
    const { rate } = resolveRate('USD', 'AED', { date, rateDecimals: 8 });
    assert.ok(rate === 3.673 || rate === 3.672, `USD->AED on ${date}: ${rate}`);
  }

  const histEgp = convert(100, 'EUR', 'EGP', { date: '2025-08-10', decimals: 2 });
  assert.equal(histEgp.effectiveRateDate, '2025-06-30');
  assert.equal(histEgp.fallbackDays, 41);
  assert.equal(histEgp.source, 'us-treasury-fiscaldata');
  assert.ok(histEgp.converted > 1000);

  // Without a date: latest quarter; the result names that date instead of pretending to be current
  const now = convert(100, 'EUR', 'NGN', { decimals: 2 });
  assert.equal(now.effectiveRateDate, latestQuarter);
  assert.equal(now.source, 'us-treasury-fiscaldata');
  assert.ok(now.converted > 10000);

  // A quarterly rate is not stretched over more than 120 days, and discontinued currencies have no current rate
  assert.throws(() => resolveRate('USD', 'NGN', { date: '2031-01-01' }), /No quarterly reference rate found/);
  assert.throws(() => resolveRate('EUR', 'ZWL'), /No quarterly reference rate found/);
  assert.ok(resolveRate('EUR', 'ZWL', { date: '2023-12-31' }).rate > 0);
  assert.throws(() => resolveRate('USD', 'NGN', { date: '2020-01-01' }), /precedes earliest/);

  // The rates table without a date holds every current currency and dates the quarterly ones
  const table = getRates();
  assert.ok(table.count >= 155, `expected >= 155 rates, got ${table.count}`);
  assert.equal(table.rateDates.NGN, latestQuarter);
  assert.equal(table.rateDates.USD, undefined);
  assert.equal(table.rates.ZWL, undefined);
  const dated = getRates({ date: '2026-03-29', base: 'USD' });
  assert.equal(dated.effectiveRateDate, '2026-03-27');
  assert.deepEqual(dated.rateDates, {});
  assert.equal(dated.count, 29);
  assert.throws(() => getRates({ symbols: 'ZWL' }), /No quarterly reference rate found/);
});

test('statutory pegs are derived exactly from the anchor and reported as pegged', () => {
  const fkp = resolveRate('FKP', 'GBP', { date: '2026-03-27' });
  assert.equal(fkp.rate, 1);
  assert.deepEqual(fkp.pegged, ['FKP']);
  assert.equal(fkp.source, 'ecb-eurofxref');
  assert.equal(resolveRate('EUR', 'XPF').rate, 119.33174);
  assert.equal(resolveRate('EUR', 'BGN').rate, 1.95583);
  assert.equal(resolveRate('HKD', 'MOP', { date: '2026-03-27' }).rate, 1.03);
  assert.equal(resolveRate('USD', 'AWG', { date: '2026-03-27' }).rate, 1.79);
  assert.deepEqual(resolveRate('EUR', 'USD').pegged, []);
  for (const [code, peg] of Object.entries(STATUTORY_ANCHOR_PEGS)) {
    assert.equal(listCurrencies().find((c) => c.code === code)?.peggedTo, peg.anchor, code);
  }

  // A sparse quarter (an amendment with few currencies) is skipped for pairs it does not cover
  const engine = createFxEngine({
    currencies: [{ code: 'USD', ecbReference: true }, { code: 'AAA' }, { code: 'BBB' }],
    rates: { '2026-06-30': { USD: 1.1 }, '2026-07-31': { USD: 1.2 } },
    treasuryQuarterlyRates: { '2026-06-30': { USD: 1.1, AAA: 2.2, BBB: 4.4 }, '2026-07-31': { USD: 1.2, BBB: 6 } }
  });
  assert.equal(engine.resolveRate('USD', 'AAA', { date: '2026-08-01' }).effectiveRateDate, '2026-06-30');
  assert.equal(engine.resolveRate('USD', 'BBB', { date: '2026-08-01' }).rate, 5);
  assert.equal(engine.resolveRate('USD', 'AAA', { date: '2026-08-01' }).rate, 2);
});

test('macroSnapshot and inflationAdjust forward/backward compounding', () => {
  const us = macroSnapshot('US');
  const usa = macroSnapshot('USA');
  const usByName = macroSnapshot('United States');
  assert.equal(us.iso2, 'US');
  assert.equal(usa.iso2, 'US');
  assert.equal(usByName.iso2, 'US');
  assert.equal(us.license, 'CC BY 4.0');
  assert.ok(us.gdpUsd > 20e12);

  const fwd = inflationAdjust(1000, 'US', 2018, 2024, { decimals: 2 });
  assert.ok(fwd.adjustedAmount > 1200 && fwd.adjustedAmount < 1400);
  assert.ok(fwd.cumulativeInflationPct > 20);
  assert.equal(Object.keys(fwd.annualRates).length, 6);

  // Round-trip backward adjustment
  const back = inflationAdjust(fwd.adjustedAmount, 'US', 2024, 2018, { decimals: 2 });
  assert.ok(Math.abs(back.adjustedAmount - 1000) < 0.05);

  // Zero-span adjustment
  const zero = inflationAdjust(500, 'DE', 2022, 2022);
  assert.equal(zero.adjustedAmount, 500);
  assert.equal(zero.cumulativeInflationPct, 0);

  // Full 1995-2025 global World Bank CPI coverage
  const deLong = inflationAdjust(1000, 'DE', 1995, 2025, { decimals: 2 });
  assert.ok(deLong.adjustedAmount > 1500 && deLong.adjustedAmount < 2200);
  assert.equal(Object.keys(deLong.annualRates).length, 30);

  const ngLong = inflationAdjust(1000, 'NG', 1995, 2025, { decimals: 2 });
  assert.ok(ngLong.adjustedAmount > 10000);
});

test('HTTPS allowlist rejects non-HTTPS, credentials, and unapproved hosts', () => {
  assert.equal(isAllowedSourceUrl('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml').allowed, true);
  assert.equal(isAllowedSourceUrl('https://open.er-api.com/v6/latest/EUR').allowed, false);
  assert.equal(isAllowedSourceUrl('https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/rates_of_exchange').allowed, true);
  assert.equal(isAllowedSourceUrl('https://api.worldbank.org/v2/country/US/indicator/FP.CPI.TOTL.ZG?format=json').allowed, true);
  assert.equal(isAllowedSourceUrl('http://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml').allowed, false);
  assert.equal(isAllowedSourceUrl('https://user:pass@www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml').allowed, false);
  assert.equal(isAllowedSourceUrl('https://169.254.169.254/latest/meta-data/').allowed, false);
  assert.equal(isAllowedSourceUrl('https://evil.example.com/rates.xml').allowed, false);
});

test('central-bank & World Bank parsers normalize ECB XML, Frankfurter, Bundesbank SDMX, SNB CSV, and WB v2', async () => {
  const ecbXml = `<?xml version="1.0" encoding="UTF-8"?>
  <gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
    <Cube>
      <Cube time='2026-03-31'>
        <Cube currency='USD' rate='1.0842'/>
        <Cube currency='JPY' rate='162.45'/>
      </Cube>
      <Cube time='2026-03-30'>
        <Cube currency='USD' rate='1.0810'/>
        <Cube currency='JPY' rate='161.90'/>
      </Cube>
    </Cube>
  </gesmes:Envelope>`;
  const parsedEcb = parseEcbXml(ecbXml);
  assert.deepEqual(parsedEcb.dates, ['2026-03-30', '2026-03-31']);
  assert.equal(parsedEcb.rates['2026-03-31'].USD, 1.0842);

  // Mock fetchEcbDaily
  const fetchedEcb = await fetchEcbDaily({
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => ecbXml })
  });
  assert.equal(fetchedEcb.rates['2026-03-31'].JPY, 162.45);

  const frank = parseFrankfurterJson({ base: 'EUR', date: '2026-03-31', rates: { USD: 1.0842, GBP: 0.8364 } });
  assert.equal(frank.rates['2026-03-31'].GBP, 0.8364);

  const trRows = [
    { record_date: '2026-09-30', country_currency_desc: 'Euro Zone-Euro', exchange_rate: '0.881' },
    { record_date: '2026-09-30', country_currency_desc: 'Egypt-Pound', exchange_rate: '48.50' },
    { record_date: '2026-08-31', country_currency_desc: 'Egypt-Pound', exchange_rate: '99' }
  ];
  const trFeed = parseUsTreasuryJson({ data: trRows }, { eurUsdByDate: { '2026-09-30': 1.135 } });
  assert.equal(trFeed.source, 'us-treasury-fiscaldata');
  assert.equal(trFeed.rates['2026-09-30'].EGP, 55.0475, 'exact product of 1.135 and 48.50');
  assert.deepEqual(trFeed.dates, ['2026-09-30'], 'amendments between quarter ends are ignored');
  // Without an ECB rate the euro rate reported by Treasury is used; without either the quarter is skipped
  assert.equal(parseUsTreasuryJson({ data: trRows }).rates['2026-09-30'].USD, 1.135074);
  assert.throws(() => parseUsTreasuryJson({ data: trRows.slice(1) }), /no mappable exchange rates/);

  const bbkXml = `<Series BBK_STD_CURRENCY="USD"><Obs TIME_PERIOD="2026-03-31" OBS_VALUE="1.0842"/></Series>`;
  const bbk = parseBundesbankSdmx(bbkXml);
  assert.equal(bbk.rates['2026-03-31'].USD, 1.0842);

  const snbCsv = `"Date";"D0";"D1";"Value"\n"2026-03";"M0";"EUR1";"0.9548"\n"2026-03";"M1";"EUR1";"0.9612"\n"2026-03";"M0";"JPY100";"0.5877"`;
  const snb = parseSnbRates(snbCsv);
  assert.equal(snb.baseCurrency, 'CHF');
  assert.equal(snb.rates['2026-03-01'].EUR, 0.9548, 'M0 must not be overwritten by M1');
  assert.equal(snb.seriesByD0.M0['2026-03-01'].EUR, 0.9548);
  assert.equal(snb.seriesByD0.M1['2026-03-01'].EUR, 0.9612);
  assert.ok(Math.abs(snb.rates['2026-03-01'].JPY - 0.005877) < 1e-6);

  // Verify 1-retry on ECONNRESET in fetchAllowedText and live: true metadata
  let attempts = 0;
  const retriedText = await fetchAllowedText('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml', {
    fetchImpl: async () => {
      attempts++;
      if (attempts === 1) {
        const err = new Error('read ECONNRESET');
        err.code = 'ECONNRESET';
        throw err;
      }
      return { ok: true, status: 200, text: async () => ecbXml };
    }
  });
  assert.equal(attempts, 2);
  assert.ok(retriedText.includes('1.0842'));

  clearLiveCache();
  const liveResolved = await resolveRate('EUR', 'USD', {
    date: '2026-03-31',
    live: true,
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => ecbXml })
  });
  assert.equal(liveResolved.isLive, true);
  assert.equal(liveResolved.fallback, false);
  assert.equal(liveResolved.rate, 1.0842);

  const fallbackResolved = await resolveRate('EUR', 'USD', {
    date: '2026-11-27',
    live: true,
    fetchImpl: async () => {
      throw new Error('Upstream offline');
    }
  });
  assert.equal(fallbackResolved.isLive, false);
  assert.equal(fallbackResolved.fallback, true);

  const wbPayload = [
    { page: 1, pages: 1, total: 2 },
    [
      { indicator: { id: 'FP.CPI.TOTL.ZG', value: 'Inflation, consumer prices (annual %)' }, country: { id: 'US', value: 'United States' }, countryiso3code: 'USA', date: '2024', value: 2.9 },
      { indicator: { id: 'FP.CPI.TOTL.ZG', value: 'Inflation, consumer prices (annual %)' }, country: { id: 'US', value: 'United States' }, countryiso3code: 'USA', date: '2023', value: 4.1 }
    ]
  ];
  const wb = await fetchWorldBankIndicator('US', 'FP.CPI.TOTL.ZG', {
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(wbPayload) })
  });
  assert.equal(wb.countryIso2, 'US');
  assert.equal(wb.values['2024'], 2.9);
  assert.equal(wb.license, 'CC BY 4.0');
  assert.equal(parseWorldBankIndicator(wbPayload).values['2023'], 4.1);
});

test('node:sqlite data builder creates normalized tables with full row counts', async () => {
  const stats = await buildDatabase({ inMemory: true });
  const meta = getDatasetMeta();
  assert.equal(stats.currencies, meta.currencyCount);
  assert.equal(stats.countries, meta.economyCount);
  assert.equal(stats.businessDays, meta.businessDays);
  assert.ok(stats.fxRates >= meta.businessDays * 29);
  assert.ok(stats.treasuryQuarterlyRows >= 2000);
  assert.ok(stats.cpiRows >= 6000);
});

test('generated copies match data/seed.json, data/SOURCES.json and src/engine.mjs', () => {
  const read = (p) => fs.readFileSync(join(ROOT, p));
  const seedText = read('data/seed.json').toString('utf8').replace(/\r\n/g, '\n');
  const seed = JSON.parse(seedText);
  assert.equal(stringifySeed(seed), seedText, 'data/seed.json is in the format written by tools/build-data.mjs');
  for (const gz of ['data', 'docs/data', 'python/src/shadojus_fx_macro/data']) {
    assert.deepEqual(JSON.parse(zlib.gunzipSync(read(`${gz}/fx-world.json.gz`)).toString('utf8')), seed, gz);
  }
  const text = (p) => read(p).toString('utf8').replace(/\r\n/g, '\n');
  for (const copy of ['docs/data/SOURCES.json', 'python/src/shadojus_fx_macro/data/SOURCES.json']) {
    assert.equal(text(copy), text('data/SOURCES.json'), copy);
  }
  assert.equal(text('docs/engine.js'), browserEngineSource(text('src/engine.mjs')), 'run npm run build:data');
  assert.equal(fs.existsSync(join(ROOT, 'docs/engine.mjs')), false);
  assert.equal(/\bimport\b/.test(text('src/engine.mjs')), false, 'the engine has no imports and runs in the browser');
});

test('HTTP server serves all endpoints, OpenAPI 3.1.0, ETag 304, and IPv6 /64 RateLimiter', async () => {
  assert.equal(normalizeClientIp('2001:db8:85a3:0:0:8a2e:370:7334'), '2001:0db8:85a3:0000::/64');
  assert.equal(normalizeClientIp('2001:db8:85a3::1'), '2001:0db8:85a3:0000::/64');
  assert.equal(normalizeClientIp('::ffff:127.0.0.1'), '127.0.0.1');

  const rl = new RateLimiter({ maxRequests: 2, windowMs: 60_000 });
  assert.equal(rl.check('2001:db8:85a3::1').allowed, true);
  assert.equal(rl.check('2001:db8:85a3::ffff').allowed, true);
  assert.equal(rl.check('2001:db8:85a3::2').allowed, false);

  const server = createServer({ maxRequests: 50, windowMs: 60_000 });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);
    const healthJson = await health.json();
    assert.equal(healthJson.status, 'ok');

    const openapi = await fetch(`${baseUrl}/openapi.json`);
    assert.equal(openapi.status, 200);
    const spec = await openapi.json();
    assert.equal(spec.openapi, '3.1.0');
    assert.ok(spec.paths['/v1/convert']);
    assert.ok(spec.paths['/v1/macro'], 'Expected /v1/macro in OpenAPI 3.1.0 spec');
    assert.ok(spec.paths['/v1/resolve'], 'Expected /v1/resolve in OpenAPI 3.1.0 spec');

    // HEAD request support (200 & 304 with empty body)
    const headHealth = await fetch(`${baseUrl}/health`, { method: 'HEAD' });
    assert.equal(headHealth.status, 200);
    assert.equal(await headHealth.text(), '');
    const headEtag = headHealth.headers.get('etag');
    assert.ok(headEtag);
    const head304 = await fetch(`${baseUrl}/health`, {
      method: 'HEAD',
      headers: { 'if-none-match': headEtag }
    });
    assert.equal(head304.status, 304);
    assert.equal(await head304.text(), '');

    // ETag 304 check on /v1/rates
    const rates1 = await fetch(`${baseUrl}/v1/rates?base=EUR&symbols=USD,GBP`);
    assert.equal(rates1.status, 200);
    const etag = rates1.headers.get('etag');
    assert.ok(etag);
    const rates304 = await fetch(`${baseUrl}/v1/rates?base=EUR&symbols=USD,GBP`, {
      headers: { 'if-none-match': etag }
    });
    assert.equal(rates304.status, 304);

    const conv = await fetch(`${baseUrl}/v1/convert?amount=500&from=USD&to=JPY&date=2026-03-29`);
    assert.equal(conv.status, 200);
    const convJson = await conv.json();
    assert.equal(convJson.effectiveRateDate, '2026-03-27');
    assert.equal(convJson.fallbackDays, 2);

    const series = await fetch(`${baseUrl}/v1/series?from=EUR&to=USD`);
    assert.equal(series.status, 200);
    assert.ok((await series.json()).count >= 60);

    const macro = await fetch(`${baseUrl}/v1/macro/DE`);
    assert.equal(macro.status, 200);
    assert.equal((await macro.json()).iso3, 'DEU');

    const infl = await fetch(`${baseUrl}/v1/macro/US/inflation?amount=1000&fromYear=2018&toYear=2024`);
    assert.equal(infl.status, 200);
    assert.ok((await infl.json()).adjustedAmount > 1200);

    const ccys = await fetch(`${baseUrl}/v1/currencies`);
    assert.equal(ccys.status, 200);
    assert.ok((await ccys.json()).count >= 160);

    // Empty or non-numeric numbers are rejected instead of being read as 0
    for (const path of ['/v1/convert?amount=&from=USD&to=EUR', '/v1/convert?amount=abc&from=USD&to=EUR', '/v1/macro/US/inflation?amount=10&fromYear=x&toYear=2024']) {
      assert.equal((await fetch(`${baseUrl}${path}`)).status, 400, path);
    }

    const srcs = await fetch(`${baseUrl}/v1/sources`);
    assert.equal(srcs.status, 200);
    assert.ok((await srcs.json()).sources.length >= 6);
  } finally {
    await new Promise((res) => server.close(res));
  }
});

test('CLI and MCP 2024-11-05 stdio contract work end-to-end', () => {
  const cliConv = runCli(['convert', '100', 'USD', 'EUR', '--date', '2026-03-29', '--json']);
  assert.equal(cliConv.exitCode, 0);
  const parsed = JSON.parse(cliConv.output);
  assert.equal(parsed.effectiveRateDate, '2026-03-27');

  // Verify boolean flag --json works BEFORE positional argument (macro --json DE)
  const cliMacro = runCli(['macro', '--json', 'DE']);
  assert.equal(cliMacro.exitCode, 0);
  const parsedMacro = JSON.parse(cliMacro.output);
  assert.equal(parsedMacro.iso2, 'DE');
  assert.equal(parsedMacro.iso3, 'DEU');

  const init = handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.equal(init.result.protocolVersion, MCP_PROTOCOL_VERSION);

  const newer = handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(newer.result.protocolVersion, '2025-06-18');
  assert.equal(handleMcpRequest({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.equal(handleMcpRequest({ jsonrpc: '2.0', method: 'anything-without-id' }), null);

  const list = handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.ok(list.result.tools.some((t) => t.name === 'convert_currency'));
  const countries = handleMcpRequest({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'list_countries' } });
  assert.ok(JSON.parse(countries.result.content[0].text).length >= 190);

  const { version } = JSON.parse(fs.readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(runCli(['--version']).output, version);
  assert.equal(runCli(['-v']).output, version);

  const call = handleMcpRequest({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'resolve_fx_rate', arguments: { from: 'USD', to: 'CHF', date: '2026-01-01' } }
  });
  assert.equal(call.result.isError, false);
  const mcpData = JSON.parse(call.result.content[0].text);
  assert.equal(mcpData.effectiveRateDate, '2025-12-31');

  // Verify actual stdio subprocess round-trip
  const reqLine = JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'ping' }) + '\n';
  const proc = spawnSync(process.execPath, [resolve(ROOT, 'src/mcp.mjs')], {
    input: reqLine,
    encoding: 'utf8',
    timeout: 5000
  });
  assert.equal(proc.status, 0);
  const resp = JSON.parse(proc.stdout.trim());
  assert.equal(resp.id, 42);
  assert.deepEqual(resp.result, {});
});

test('security hygiene: zero files in repository contain local workstation path leaks', () => {
  const forbidden = [
    'Zettl' + 'kasten',
    'E:' + '/',
    'E:' + '\\',
    'C:' + '/',
    'C:' + '\\'
  ];

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (
        entry.name === '.git' ||
        entry.name === 'node_modules' ||
        entry.name === '__pycache__' ||
        entry.name.endsWith('.sqlite') ||
        entry.name.endsWith('.gz')
      ) {
        continue;
      }
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const text = fs.readFileSync(fullPath, 'utf8');
        for (const token of forbidden) {
          assert.equal(
            text.includes(token),
            false,
            `Forbidden local path token "${token}" found in ${fullPath}`
          );
        }
      }
    }
  }

  walk(ROOT);
});

test('source fetcher keeps redirects inside the allowlist and limits the response size', async () => {
  const start = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
  const redirectTo = (location) => new Response(null, { status: 302, headers: { location } });
  const visited = [];
  for (const target of ['http://127.0.0.1:8080/', 'https://example.org/x', 'http://www.ecb.europa.eu/x']) {
    await assert.rejects(
      fetchAllowedText(start, { fetchImpl: async (u) => (visited.push(u), redirectTo(target)) }),
      /Blocked source URL/
    );
  }
  assert.ok(visited.every((u) => u === start), 'a blocked target is never requested');

  const followed = await fetchAllowedText(start, {
    fetchImpl: async (u) => (u === start ? redirectTo('/moved.xml') : new Response('ok'))
  });
  assert.equal(followed, 'ok');
  await assert.rejects(fetchAllowedText(start, { fetchImpl: async () => redirectTo(start) }), /Too many redirects/);
  await assert.rejects(
    fetchAllowedText(start, { maxBytes: 10, fetchImpl: async () => new Response('x'.repeat(11)) }),
    /exceeds 10 bytes/
  );
});

test('rate limiter memory stays bounded and forwarded addresses cannot be chosen by the client', () => {
  const rl = new RateLimiter({ maxRequests: 2, windowMs: 1000, maxBuckets: 50 });
  for (let i = 0; i < 500; i++) rl.check(`10.0.${i >> 8}.${i & 255}`, 1000);
  assert.ok(rl.buckets.size <= 50);
  rl.check('10.9.9.9', 5000);
  assert.equal(rl.buckets.size, 1, 'expired windows are removed first');

  const req = { headers: { 'x-forwarded-for': '1.1.1.1, 203.0.113.7' }, socket: { remoteAddress: '127.0.0.1' } };
  assert.equal(clientIpFrom(req, false), '127.0.0.1');
  assert.equal(clientIpFrom(req, true), '203.0.113.7');
  assert.equal(clientIpFrom(req, 2), '1.1.1.1');
});

test('HTTP server answers malformed paths with 400 and reports the package version everywhere', async () => {
  const { version } = JSON.parse(fs.readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(`${base}/v1/macro/%E0%A4%A`)).status, 400);
    assert.equal((await (await fetch(`${base}/openapi.json`)).json()).info.version, version);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
  const init = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' });
  assert.equal(init.result.serverInfo.version, version);
});

test('parallel live requests share one upstream fetch and failures are not repeated at once', async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 5));
    throw new Error('Upstream offline');
  };
  try {
    clearLiveCache();
    const results = await Promise.all(Array.from({ length: 20 }, () => resolveRate('EUR', 'USD', { live: true })));
    assert.ok(results.every((r) => r.fallback === true));
    const after = calls;
    assert.ok(after <= 4, `expected one shared attempt, got ${after} fetches`);
    await resolveRate('EUR', 'USD', { live: true });
    assert.equal(calls, after);
  } finally {
    globalThis.fetch = realFetch;
    clearLiveCache();
  }
});

test('extreme numeric input is rejected quickly instead of blocking the process', async () => {
  const start = performance.now();
  for (const value of ['1e999999999', '1e5000000', '1e-20000000', '9'.repeat(200_000)]) {
    assert.throws(() => roundDecimal(value), RangeError);
  }
  assert.ok(performance.now() - start < 500);
  assert.equal(roundDecimal(Number.MAX_VALUE), Number.MAX_VALUE);
  assert.equal(roundDecimal(Number.MIN_VALUE), 0);
  await assert.rejects(async () => convert(1e308, 'EUR', 'VND'), RangeError);
});

test('demo page runs under a strict content security policy without inline handlers', () => {
  const html = fs.readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
  assert.match(html, /http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' file:;/);
  assert.doesNotMatch(html, /\son[a-z]+="/);
});

test('MCP and CLI reject empty, null, or boolean numeric arguments instead of coercing them to 0', () => {
  for (const bad of ['', '   ', null, false, true]) {
    const conv = handleMcpRequest({
      jsonrpc: '2.0',
      id: 101,
      method: 'tools/call',
      params: { name: 'convert_currency', arguments: { amount: bad, from: 'USD', to: 'EUR' } }
    });
    assert.equal(conv.result.isError, true, `convert_currency must reject ${JSON.stringify(bad)}`);

    const infl = handleMcpRequest({
      jsonrpc: '2.0',
      id: 102,
      method: 'tools/call',
      params: { name: 'adjust_for_inflation', arguments: { amount: bad, country: 'US', fromYear: 2018, toYear: 2024 } }
    });
    assert.equal(infl.result.isError, true, `adjust_for_inflation must reject ${JSON.stringify(bad)}`);
  }

  assert.throws(() => runCli(['convert', '   ', 'USD', 'EUR']), /finite number|numeric/i);
  assert.throws(() => runCli(['inflation', '   ', 'US', '2018', '2024']), /finite number|numeric/i);
});

test('parsers skip null SDMX series entries and ignore empty-string World Bank values', () => {
  const bbk = parseBundesbankSdmx({
    dataSets: [
      {
        series: {
          '0': null,
          '1': { observations: { '0': [1.0842] } }
        }
      }
    ],
    structure: {
      dimensions: {
        series: [{ id: 'CURRENCY', values: [{ id: 'GBP' }, { id: 'USD' }] }],
        observation: [{ id: 'TIME_PERIOD', values: [{ id: '2026-03-31' }] }]
      }
    }
  });
  assert.equal(bbk.rates['2026-03-31'].USD, 1.0842);

  const wb = parseWorldBankIndicator([
    { page: 1, pages: 1, total: 2 },
    [
      { indicator: { id: 'FP.CPI.TOTL.ZG', value: 'CPI' }, country: { id: 'DE', value: 'Germany' }, countryiso3code: 'DEU', date: '2024', value: '' },
      { indicator: { id: 'FP.CPI.TOTL.ZG', value: 'CPI' }, country: { id: 'DE', value: 'Germany' }, countryiso3code: 'DEU', date: '2023', value: 5.95 }
    ]
  ]);
  assert.equal(wb.values['2024'], undefined);
  assert.equal(wb.values['2023'], 5.95);
});
