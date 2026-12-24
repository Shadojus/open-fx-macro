// Generated from src/engine.mjs by tools/build-data.mjs. Do not edit; run `npm run build:data`.
(() => {
'use strict';
/**
 * Pure FX & macro engine. No Node.js imports, so the same file runs in the browser
 * (tools/build-data.mjs copies it to docs/engine.mjs).
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_ROUNDING_MODES = new Set(['half-even', 'half-up', 'floor', 'ceil']);

const SOURCE_ECB = 'ecb-eurofxref';
const SOURCE_TREASURY = 'us-treasury-fiscaldata';

/** Quarterly rates older than this are not used for a requested date. */
const MAX_QUARTERLY_AGE_DAYS = 120;

/**
 * Currencies whose value is fixed by law or by a currency board to an anchor currency.
 * They are derived from the anchor when no published rate exists. Multipliers are decimal
 * strings: units of the pegged currency per one unit of the anchor.
 */
const STATUTORY_ANCHOR_PEGS = Object.freeze({
  BGN: { anchor: 'EUR', mult: '1.95583' }, // irrevocable conversion rate, euro since 2026
  HRK: { anchor: 'EUR', mult: '7.5345' }, // irrevocable conversion rate, euro since 2023
  XPF: { anchor: 'EUR', mult: '119.33174' },
  PAB: { anchor: 'USD', mult: '1' },
  FKP: { anchor: 'GBP', mult: '1' },
  GIP: { anchor: 'GBP', mult: '1' },
  SHP: { anchor: 'GBP', mult: '1' },
  GGP: { anchor: 'GBP', mult: '1' },
  JEP: { anchor: 'GBP', mult: '1' },
  IMP: { anchor: 'GBP', mult: '1' },
  FOK: { anchor: 'DKK', mult: '1' },
  KID: { anchor: 'AUD', mult: '1' },
  TVD: { anchor: 'AUD', mult: '1' },
  BTN: { anchor: 'INR', mult: '1' },
  MOP: { anchor: 'HKD', mult: '1.03' },
  AWG: { anchor: 'USD', mult: '1.79' }
});

/** Exact product of two decimal values, returned as a plain decimal string. */
function multiplyDecimals(a, b) {
  const x = parseDecimalToScaledBigInt(a);
  const y = parseDecimalToScaledBigInt(b);
  const product = x.intVal * y.intVal;
  const scale = x.scale + y.scale;
  if (scale === 0) return product.toString();
  const negative = product < 0n;
  const digits = (negative ? -product : product).toString().padStart(scale + 1, '0');
  const text = `${digits.slice(0, digits.length - scale)}.${digits.slice(digits.length - scale)}`
    .replace(/0+$/, '')
    .replace(/\.$/, '');
  return negative ? `-${text}` : text;
}

/**
 * Units of `code` per one unit of the base currency, taken from `map`.
 * Returns { value, pegged } or null. ANG and XCG are the same currency at 1:1 (renamed in 2025).
 */
function lookupRate(map, code, baseCurrency) {
  if (code === baseCurrency) return { value: 1, pegged: false };
  if (map?.[code] != null) return { value: map[code], pegged: false };
  if (code === 'XCG' && map?.ANG != null) return { value: map.ANG, pegged: false };
  if (code === 'ANG' && map?.XCG != null) return { value: map.XCG, pegged: false };
  const peg = STATUTORY_ANCHOR_PEGS[code];
  if (peg) {
    const anchorVal = peg.anchor === baseCurrency ? 1 : map?.[peg.anchor];
    if (anchorVal != null) return { value: multiplyDecimals(anchorVal, peg.mult), pegged: true };
  }
  return null;
}


// Every finite JavaScript number fits; larger text input would make BigInt arithmetic block the process.
const MAX_NUMERIC_LENGTH = 400;
const MAX_NUMERIC_EXPONENT = 400;

function parseDecimalToScaledBigInt(value) {
  const str = typeof value === 'number' ? value.toString() : String(value).trim();
  if (str.length > MAX_NUMERIC_LENGTH) {
    throw new RangeError(`Numeric value is too long (max ${MAX_NUMERIC_LENGTH} characters)`);
  }
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(str)) {
    throw new TypeError(`Invalid numeric value: ${value}`);
  }
  const negative = str.startsWith('-');
  const unsigned = str.replace(/^[+-]/, '');
  const [mantissa, expPart] = unsigned.split(/[eE]/);
  const exp = expPart ? parseInt(expPart, 10) : 0;
  if (Math.abs(exp) > MAX_NUMERIC_EXPONENT) {
    throw new RangeError(`Exponent out of range (max ${MAX_NUMERIC_EXPONENT})`);
  }
  const dotIdx = mantissa.indexOf('.');
  let digits = dotIdx >= 0 ? mantissa.slice(0, dotIdx) + mantissa.slice(dotIdx + 1) : mantissa;
  const fracLen = dotIdx >= 0 ? mantissa.length - dotIdx - 1 : 0;
  let scale = fracLen - exp;
  if (scale < 0) {
    digits += '0'.repeat(-scale);
    scale = 0;
  }
  digits = digits.replace(/^0+(?=\d)/, '') || '0';
  let intVal = BigInt(digits);
  if (negative && intVal !== 0n) intVal = -intVal;
  return { intVal, scale };
}

function divideAndRoundRational(numerator, denominator, decimals = 4, roundingMode = 'half-even') {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 12) {
    throw new RangeError(`decimals must be an integer between 0 and 12 (got ${decimals})`);
  }
  if (!VALID_ROUNDING_MODES.has(roundingMode)) {
    throw new RangeError(`Unsupported roundingMode: ${roundingMode}`);
  }
  if (denominator === 0n) {
    throw new RangeError('Division by zero');
  }

  let num = numerator;
  let den = denominator;
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  const negative = num < 0n;
  const absNum = negative ? -num : num;
  const scaleFactor = 10n ** BigInt(decimals);
  const scaledNum = absNum * scaleFactor;
  let quotient = scaledNum / den;
  const remainder = scaledNum % den;

  if (remainder !== 0n) {
    const twiceRem = remainder * 2n;
    if (roundingMode === 'half-up') {
      if (twiceRem >= den) quotient += 1n;
    } else if (roundingMode === 'half-even') {
      if (twiceRem > den || (twiceRem === den && (quotient & 1n) === 1n)) {
        quotient += 1n;
      }
    } else if (roundingMode === 'ceil') {
      if (!negative) quotient += 1n;
    } else if (roundingMode === 'floor') {
      if (negative) quotient += 1n;
    }
  }

  const signedQuotient = negative && quotient !== 0n ? -quotient : quotient;
  if (decimals === 0) {
    return Number(signedQuotient);
  }
  const signStr = signedQuotient < 0n ? '-' : '';
  const absStr = (signedQuotient < 0n ? -signedQuotient : signedQuotient)
    .toString()
    .padStart(decimals + 1, '0');
  const intPart = absStr.slice(0, absStr.length - decimals);
  const fracPart = absStr.slice(absStr.length - decimals);
  return Number(`${signStr}${intPart}.${fracPart}`);
}

function roundDecimal(value, decimals = 4, roundingMode = 'half-even') {
  const { intVal, scale } = parseDecimalToScaledBigInt(value);
  return divideAndRoundRational(intVal, 10n ** BigInt(scale), decimals, roundingMode);
}

function assertValidDate(dateStr) {
  if (typeof dateStr !== 'string' || !DATE_RE.test(dateStr)) {
    throw new RangeError(`Invalid ISO date (expected YYYY-MM-DD): ${dateStr}`);
  }
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== dateStr) {
    throw new RangeError(`Non-existent calendar date: ${dateStr}`);
  }
  return d;
}

function stepBackDate(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function diffDays(laterIso, earlierIso) {
  const a = Date.parse(`${laterIso}T00:00:00Z`);
  const b = Date.parse(`${earlierIso}T00:00:00Z`);
  return Math.round((a - b) / 86400000);
}

/**
 * Create an isolated FX & Sovereign Macro engine instance backed by a dataset and sources manifest.
 *
 * Two rate layers exist. ECB reference currencies have one rate per TARGET business day.
 * All other currencies have one rate per quarter end (U.S. Treasury Reporting Rates of Exchange).
 * A pair is resolved on the daily layer only if both currencies are ECB reference currencies;
 * otherwise both legs come from the same quarter end, so that no rate mixes two dates.
 */
function createFxEngine(dataset, sourcesManifest = { sources: [] }) {
  const baseCurrency = String(dataset.baseCurrency || 'EUR').toUpperCase();
  const sortedDates = Object.keys(dataset.rates || {}).sort();
  if (sortedDates.length === 0) {
    throw new Error('Dataset contains no FX rate dates');
  }
  const latestDate = sortedDates[sortedDates.length - 1];
  const earliestDate = sortedDates[0];
  const dailySource = dataset.source || SOURCE_ECB;

  const treasuryQuarterly = dataset.treasuryQuarterlyRates || {};
  const sortedQuarters = Object.keys(treasuryQuarterly).sort();
  const earliestQuarter = sortedQuarters[0] || '';
  const latestQuarter = sortedQuarters[sortedQuarters.length - 1] || '';
  const quarterMaps = new Map();

  const currencyMap = new Map();
  for (const c of dataset.currencies || []) {
    currencyMap.set(c.code.toUpperCase(), Object.freeze({ ...c, code: c.code.toUpperCase() }));
  }

  const macroByIso2 = new Map();
  const macroByIso3 = new Map();
  const macroByName = new Map();
  for (const m of dataset.macro || []) {
    const frozen = Object.freeze({ ...m });
    macroByIso2.set(m.iso2.toUpperCase(), frozen);
    macroByIso3.set(m.iso3.toUpperCase(), frozen);
    macroByName.set(m.name.toLowerCase(), frozen);
    if (m.nameDe) {
      macroByName.set(String(m.nameDe).toLowerCase(), frozen);
    }
  }

  const flags = () => ({ isLive: Boolean(dataset._isLive), fallback: Boolean(dataset._fallback) });

  function normalizeCurrency(code) {
    if (typeof code !== 'string' || !code.trim()) {
      throw new RangeError('Currency code must be a non-empty string');
    }
    const norm = code.trim().toUpperCase();
    if (!currencyMap.has(norm)) {
      throw new RangeError(`Unsupported currency code: ${norm}`);
    }
    return norm;
  }

  function isDailyCurrency(code) {
    if (code === baseCurrency) return true;
    if (dataset.rates[latestDate]?.[code] !== undefined) return true;
    if (currencyMap.get(code)?.ecbReference) return true;
    const peg = STATUTORY_ANCHOR_PEGS[code];
    return Boolean(peg) && isDailyCurrency(peg.anchor);
  }

  /** ECB rates of a quarter end (if it was a business day) overlaid with the Treasury rates. */
  function quarterMap(quarter) {
    let map = quarterMaps.get(quarter);
    if (!map) {
      map = { ...(dataset.rates[quarter] || {}), ...(treasuryQuarterly[quarter] || {}) };
      quarterMaps.set(quarter, map);
    }
    return map;
  }

  function pairFromMap(map, from, to) {
    const f = lookupRate(map, from, baseCurrency);
    const t = lookupRate(map, to, baseCurrency);
    if (!f || !t) return null;
    const pegged = [];
    if (f.pegged) pegged.push(from);
    if (t.pegged && to !== from) pegged.push(to);
    return { fromEur: f.value, toEur: t.value, pegged };
  }

  function resolveEffectiveDate(requestedDateInput, maxFallbackDays = 14) {
    const requestedDate = requestedDateInput ? String(requestedDateInput).trim() : latestDate;
    assertValidDate(requestedDate);
    if (requestedDate < earliestDate) {
      throw new RangeError(
        `Requested date ${requestedDate} precedes earliest available rate date ${earliestDate}`
      );
    }

    for (let offset = 0; offset <= maxFallbackDays; offset++) {
      const candidate = stepBackDate(requestedDate, offset);
      if (dataset.rates[candidate]) {
        return { requestedDate, effectiveRateDate: candidate, fallbackDays: offset };
      }
      if (candidate < earliestDate) break;
    }

    throw new RangeError(
      `No FX reference rate found for ${requestedDate} within ${maxFallbackDays} fallback days`
    );
  }

  function resolveQuarterly(from, to, requestedDateInput) {
    const explicitDate = requestedDateInput ? String(requestedDateInput).trim() : '';
    if (explicitDate) assertValidDate(explicitDate);
    if (!latestQuarter) {
      throw new RangeError(`No quarterly reference rates available for ${from}->${to}`);
    }
    const requestedDate = explicitDate || latestQuarter;
    if (requestedDate < earliestQuarter) {
      throw new RangeError(
        `Requested date ${requestedDate} precedes earliest available rate date ${earliestQuarter}`
      );
    }
    for (let i = sortedQuarters.length - 1; i >= 0; i--) {
      const quarter = sortedQuarters[i];
      if (quarter > requestedDate) continue;
      const fallbackDays = diffDays(requestedDate, quarter);
      if (fallbackDays > MAX_QUARTERLY_AGE_DAYS) break;
      const pair = pairFromMap(quarterMap(quarter), from, to);
      if (pair) {
        return { requestedDate, effectiveRateDate: quarter, fallbackDays, ...pair, source: SOURCE_TREASURY };
      }
    }
    throw new RangeError(
      `No quarterly reference rate found for ${from}->${to} within ${MAX_QUARTERLY_AGE_DAYS} days before ${requestedDate}`
    );
  }

  function resolvePairContext(from, to, requestedDateInput, maxFallbackDays = 14) {
    if (!(isDailyCurrency(from) && isDailyCurrency(to))) {
      return resolveQuarterly(from, to, requestedDateInput);
    }
    const resolved = resolveEffectiveDate(requestedDateInput, maxFallbackDays);
    const pair = pairFromMap(dataset.rates[resolved.effectiveRateDate], from, to);
    if (!pair) {
      throw new RangeError(`Missing ${baseCurrency} rate for ${from}->${to} on ${resolved.effectiveRateDate}`);
    }
    return { ...resolved, ...pair, source: dailySource };
  }

  function crossRate(ctx, from, to, decimals, roundingMode) {
    if (from === to) return { rate: 1, inverseRate: 1 };
    const fromR = parseDecimalToScaledBigInt(ctx.fromEur);
    const toR = parseDecimalToScaledBigInt(ctx.toEur);
    const num = toR.intVal * 10n ** BigInt(fromR.scale);
    const den = fromR.intVal * 10n ** BigInt(toR.scale);
    return {
      rate: divideAndRoundRational(num, den, decimals, roundingMode),
      inverseRate: divideAndRoundRational(den, num, decimals, roundingMode)
    };
  }

  function describeRate(ctx, from, to, rateDecimals, roundingMode) {
    const { rate, inverseRate } = crossRate(ctx, from, to, rateDecimals, roundingMode);
    return {
      from,
      to,
      rate,
      inverseRate,
      requestedDate: ctx.requestedDate,
      effectiveRateDate: ctx.effectiveRateDate,
      fallbackDays: ctx.fallbackDays,
      source: ctx.source,
      triangulatedVia: from !== to && from !== baseCurrency && to !== baseCurrency ? baseCurrency : null,
      pegged: ctx.pegged,
      ...flags()
    };
  }

  function resolveRate(fromInput, toInput, options = {}) {
    const from = normalizeCurrency(fromInput);
    const to = normalizeCurrency(toInput);
    const ctx = resolvePairContext(from, to, options.date, options.maxFallbackDays ?? 14);
    return describeRate(ctx, from, to, options.rateDecimals ?? 6, options.roundingMode ?? 'half-even');
  }

  function convert(amount, fromInput, toInput, options = {}) {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) {
      throw new TypeError(`amount must be a finite number (got ${amount})`);
    }
    const from = normalizeCurrency(fromInput);
    const to = normalizeCurrency(toInput);
    const decimals = options.decimals ?? 4;
    const roundingMode = options.roundingMode ?? 'half-even';

    const ctx = resolvePairContext(from, to, options.date, options.maxFallbackDays ?? 14);
    const resolved = describeRate(ctx, from, to, options.rateDecimals ?? 6, roundingMode);

    let converted;
    if (from === to) {
      converted = roundDecimal(amount, decimals, roundingMode);
    } else {
      const amtR = parseDecimalToScaledBigInt(amount);
      const fromR = parseDecimalToScaledBigInt(ctx.fromEur);
      const toR = parseDecimalToScaledBigInt(ctx.toEur);
      const num = amtR.intVal * toR.intVal * 10n ** BigInt(fromR.scale);
      const den = fromR.intVal * 10n ** BigInt(amtR.scale + toR.scale);
      converted = divideAndRoundRational(num, den, decimals, roundingMode);
    }
    if (!Number.isFinite(converted)) {
      throw new RangeError('Converted amount is out of range');
    }

    const { inverseRate, isLive, fallback, ...rest } = resolved;
    return { amount, ...rest, inverseRate, converted, decimals, roundingMode, isLive, fallback };
  }

  /**
   * Rates of one base currency. With a date the table holds the ECB reference currencies of that
   * business day. Without a date it holds every currency; entries that are not from
   * `effectiveRateDate` (quarterly currencies) are listed with their own date in `rateDates`.
   */
  function getRates(options = {}) {
    const base = normalizeCurrency(options.base || baseCurrency);
    const maxFallbackDays = options.maxFallbackDays ?? 14;
    const { requestedDate, effectiveRateDate, fallbackDays } = resolveEffectiveDate(
      options.date,
      maxFallbackDays
    );
    const date = options.date ? effectiveRateDate : undefined;
    const dayRates = dataset.rates[effectiveRateDate] || {};

    const explicit = options.symbols
      ? (Array.isArray(options.symbols) ? options.symbols : String(options.symbols).split(','))
          .map((s) => String(s).trim())
          .filter(Boolean)
          .map((s) => normalizeCurrency(s))
      : null;
    const targetCodes =
      explicit ||
      Array.from(currencyMap.keys()).filter(
        (c) => c !== base && (!date || c === baseCurrency || dayRates[c] !== undefined)
      );

    const rates = {};
    const rateDates = {};
    for (const code of targetCodes) {
      let res;
      try {
        res = resolveRate(base, code, { date, maxFallbackDays });
      } catch (err) {
        if (explicit) throw err;
        continue; // a currency without a current rate is left out of the full table
      }
      rates[code] = res.rate;
      if (res.effectiveRateDate !== effectiveRateDate) rateDates[code] = res.effectiveRateDate;
    }

    return {
      base,
      requestedDate,
      effectiveRateDate,
      fallbackDays,
      source: dailySource,
      count: Object.keys(rates).length,
      rates,
      rateDates,
      ...flags()
    };
  }

  function rateSeries(fromInput, toInput, options = {}) {
    const from = normalizeCurrency(fromInput);
    const to = normalizeCurrency(toInput);
    const bothDaily = isDailyCurrency(from) && isDailyCurrency(to);
    const candidates = bothDaily ? sortedDates : sortedQuarters;
    const source = bothDaily ? dailySource : SOURCE_TREASURY;

    const startDate = options.startDate ? String(options.startDate).trim() : candidates[0] || earliestDate;
    const endDate = options.endDate
      ? String(options.endDate).trim()
      : candidates[candidates.length - 1] || latestDate;
    assertValidDate(startDate);
    assertValidDate(endDate);
    if (startDate > endDate) {
      throw new RangeError(`startDate (${startDate}) must be <= endDate (${endDate})`);
    }

    const points = [];
    for (const date of candidates) {
      if (date < startDate || date > endDate) continue;
      const pair = pairFromMap(bothDaily ? dataset.rates[date] : quarterMap(date), from, to);
      if (!pair) continue;
      points.push({ date, rate: crossRate(pair, from, to, 6, 'half-even').rate });
    }

    const stats = { count: 0, min: null, max: null, mean: null, first: null, last: null, changePct: null };
    if (points.length > 0) {
      let sum = 0;
      stats.min = Infinity;
      stats.max = -Infinity;
      for (const p of points) {
        if (p.rate < stats.min) stats.min = p.rate;
        if (p.rate > stats.max) stats.max = p.rate;
        sum += p.rate;
      }
      stats.count = points.length;
      stats.first = points[0].rate;
      stats.last = points[points.length - 1].rate;
      stats.mean = roundDecimal(sum / points.length, 6, 'half-even');
      stats.changePct = roundDecimal(((stats.last - stats.first) / stats.first) * 100, 4, 'half-even');
    }

    return {
      from,
      to,
      startDate: points.length ? points[0].date : startDate,
      endDate: points.length ? points[points.length - 1].date : endDate,
      interval: bothDaily ? 'business-day' : 'quarter-end',
      ...stats,
      source,
      points,
      ...flags()
    };
  }

  function macroSnapshot(countryQuery) {
    if (typeof countryQuery !== 'string' || !countryQuery.trim()) {
      throw new RangeError('country must be a non-empty ISO2, ISO3, or country name');
    }
    const q = countryQuery.trim();
    const upper = q.toUpperCase();
    const snap = macroByIso2.get(upper) || macroByIso3.get(upper) || macroByName.get(q.toLowerCase());
    if (!snap) {
      throw new RangeError(`Country not found in macro dataset: ${countryQuery}`);
    }
    return { ...snap, latestCpiPct: latestCpi(snap) };
  }

  function inflationAdjust(amount, countryQuery, fromYear, toYear, options = {}) {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) {
      throw new TypeError(`amount must be a finite number (got ${amount})`);
    }
    const fromY = Number(fromYear);
    const toY = Number(toYear);
    if (!Number.isInteger(fromY) || !Number.isInteger(toY)) {
      throw new RangeError(`fromYear and toYear must be integer years (got ${fromYear}, ${toYear})`);
    }
    const decimals = options.decimals ?? 2;
    const roundingMode = options.roundingMode ?? 'half-even';
    const snap = macroSnapshot(countryQuery);
    const cpi = snap.cpiInflationAnnual || {};
    const availableYears = Object.keys(cpi)
      .map(Number)
      .sort((a, b) => a - b);
    if (availableYears.length === 0) {
      throw new RangeError(`No CPI inflation data available for ${snap.iso2}`);
    }
    const minYear = availableYears[0];
    const maxYear = availableYears[availableYears.length - 1];

    if (fromY < minYear || fromY > maxYear || toY < minYear || toY > maxYear) {
      throw new RangeError(
        `Years must be within [${minYear}, ${maxYear}] for ${snap.iso2} (got ${fromY} -> ${toY})`
      );
    }

    // The CPI rate of year y is the price change from y-1 to y, so a span covers the years after its start.
    let multiplier = 1;
    const annualRates = {};
    const forward = fromY <= toY;
    for (let y = Math.min(fromY, toY) + 1; y <= Math.max(fromY, toY); y++) {
      const rate = cpi[String(y)];
      if (rate === undefined || rate === null) {
        throw new RangeError(`Missing CPI rate for ${snap.iso2} in year ${y}`);
      }
      annualRates[String(y)] = rate;
      if (forward) multiplier *= 1 + rate / 100;
      else multiplier /= 1 + rate / 100;
    }

    return {
      amount,
      country: snap.iso2,
      countryIso3: snap.iso3,
      countryName: snap.name,
      currency: snap.currency,
      fromYear: fromY,
      toYear: toY,
      adjustedAmount: roundDecimal(amount * multiplier, decimals, roundingMode),
      cumulativeInflationPct: roundDecimal((multiplier - 1) * 100, 4, roundingMode),
      multiplier: roundDecimal(multiplier, 6, roundingMode),
      annualRates,
      source: snap.source,
      license: snap.license
    };
  }

  function latestCpi(m) {
    const years = Object.keys(m.cpiInflationAnnual || {}).sort();
    return years.length ? m.cpiInflationAnnual[years[years.length - 1]] : null;
  }

  function listCurrencies() {
    return Array.from(currencyMap.values());
  }

  function listCountries() {
    return (dataset.macro || []).map((m) => ({
      iso2: m.iso2,
      iso3: m.iso3,
      name: m.name,
      nameDe: m.nameDe || m.name,
      region: m.region,
      aggregate: Boolean(m.aggregate),
      currency: m.currency,
      latestYear: m.latestYear,
      gdpUsd: m.gdpUsd ?? null,
      gdpPerCapitaUsd: m.gdpPerCapitaUsd ?? null,
      gdpYear: m.gdpYear ?? null,
      population: m.population ?? null,
      populationYear: m.populationYear ?? null,
      latestCpiPct: latestCpi(m)
    }));
  }

  function listSources() {
    return sourcesManifest;
  }

  function getDatasetMeta() {
    const macro = dataset.macro || [];
    const aggregateCount = macro.filter((m) => m.aggregate).length;
    return {
      schemaVersion: dataset.schemaVersion,
      generatedAt: dataset.generatedAt,
      baseCurrency,
      source: dailySource,
      treasurySource: dataset.treasurySource || SOURCE_TREASURY,
      macroSource: dataset.macroSource,
      earliestDate,
      latestDate,
      businessDays: sortedDates.length,
      earliestQuarter: earliestQuarter || null,
      latestQuarter: latestQuarter || null,
      treasuryQuarters: sortedQuarters.length,
      currencyCount: currencyMap.size,
      dailyCurrencyCount: Array.from(currencyMap.keys()).filter(isDailyCurrency).length,
      countryCount: macro.length - aggregateCount,
      aggregateCount,
      economyCount: macro.length
    };
  }

  return {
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
    roundDecimal
  };
}
globalThis.OpenFxMacroEngine = Object.freeze({ SOURCE_ECB, SOURCE_TREASURY, MAX_QUARTERLY_AGE_DAYS, STATUTORY_ANCHOR_PEGS, multiplyDecimals, lookupRate, roundDecimal, createFxEngine });
})();
