import { readFileSync } from 'node:fs';
import {
  ALLOWLISTED_HOSTS,
  OFFICIAL_URLS,
  isAllowedSourceUrl,
  parseEcbXml,
  parseFrankfurterJson,
  parseBundesbankSdmx,
  parseSnbRates,
  parseWorldBankIndicator,
  fetchAllowedText,
  fetchEcbDaily,
  fetchEcbHist90d,
  fetchFrankfurter,
  fetchWorldBankIndicator
} from './sources.mjs';

export {
  ALLOWLISTED_HOSTS,
  OFFICIAL_URLS,
  isAllowedSourceUrl,
  parseEcbXml,
  parseFrankfurterJson,
  parseBundesbankSdmx,
  parseSnbRates,
  parseWorldBankIndicator,
  fetchAllowedText,
  fetchEcbDaily,
  fetchEcbHist90d,
  fetchFrankfurter,
  fetchWorldBankIndicator
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_ROUNDING_MODES = new Set(['half-even', 'half-up', 'floor', 'ceil']);

function parseDecimalToScaledBigInt(value) {
  const str = typeof value === 'number' ? value.toString() : String(value).trim();
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(str)) {
    throw new TypeError(`Invalid numeric value: ${value}`);
  }
  const negative = str.startsWith('-');
  const unsigned = str.replace(/^[+-]/, '');
  const [mantissa, expPart] = unsigned.split(/[eE]/);
  const exp = expPart ? parseInt(expPart, 10) : 0;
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

/**
 * Divide rational (numerator / denominator) and round to `decimals` using exact BigInt arithmetic.
 */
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

export function roundDecimal(value, decimals = 4, roundingMode = 'half-even') {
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
 */
export function createFxEngine(dataset, sourcesManifest = { sources: [] }) {
  const baseCurrency = String(dataset.baseCurrency || 'EUR').toUpperCase();
  const sortedDates = Object.keys(dataset.rates || {}).sort();
  if (sortedDates.length === 0) {
    throw new Error('Dataset contains no FX rate dates');
  }
  const latestDate = sortedDates[sortedDates.length - 1];
  const earliestDate = sortedDates[0];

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
  }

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

  function resolveEffectiveDate(requestedDateInput, maxFallbackDays = 14) {
    const requestedDate = requestedDateInput ? String(requestedDateInput).trim() : latestDate;
    assertValidDate(requestedDate);
    if (requestedDate < earliestDate) {
      throw new RangeError(
        `Requested date ${requestedDate} precedes earliest available rate date ${earliestDate}`
      );
    }

    // If requestedDate is after latestDate, step back up to maxFallbackDays
    for (let offset = 0; offset <= maxFallbackDays; offset++) {
      const candidate = stepBackDate(requestedDate, offset);
      if (dataset.rates[candidate]) {
        return {
          requestedDate,
          effectiveRateDate: candidate,
          fallbackDays: diffDays(requestedDate, candidate)
        };
      }
      if (candidate < earliestDate) break;
    }

    throw new RangeError(
      `No FX reference rate found for ${requestedDate} within ${maxFallbackDays} fallback days`
    );
  }

  function getEurRateRational(dayRates, code) {
    if (code === baseCurrency) {
      return { intVal: 1n, scale: 0 };
    }
    const raw = dayRates[code];
    if (raw === undefined || raw === null) {
      throw new RangeError(`Missing ${baseCurrency}->${code} rate for effective date`);
    }
    return parseDecimalToScaledBigInt(raw);
  }

  function resolveRate(fromInput, toInput, options = {}) {
    const from = normalizeCurrency(fromInput);
    const to = normalizeCurrency(toInput);
    const maxFallbackDays = options.maxFallbackDays ?? 14;
    const rateDecimals = options.rateDecimals ?? 6;
    const roundingMode = options.roundingMode ?? 'half-even';

    const { requestedDate, effectiveRateDate, fallbackDays } = resolveEffectiveDate(
      options.date,
      maxFallbackDays
    );
    const dayRates = dataset.rates[effectiveRateDate];

    let rate;
    let inverseRate;
    let triangulatedVia = null;

    if (from === to) {
      rate = 1;
      inverseRate = 1;
    } else {
      const fromR = getEurRateRational(dayRates, from);
      const toR = getEurRateRational(dayRates, to);
      // crossRate = (toR.intVal / 10^toR.scale) / (fromR.intVal / 10^fromR.scale)
      const num = toR.intVal * 10n ** BigInt(fromR.scale);
      const den = fromR.intVal * 10n ** BigInt(toR.scale);
      rate = divideAndRoundRational(num, den, rateDecimals, roundingMode);
      inverseRate = divideAndRoundRational(den, num, rateDecimals, roundingMode);
      if (from !== baseCurrency && to !== baseCurrency) {
        triangulatedVia = baseCurrency;
      }
    }

    const toMeta = currencyMap.get(to);
    const fromMeta = currencyMap.get(from);
    const source =
      (to !== baseCurrency && toMeta?.source) ||
      (from !== baseCurrency && fromMeta?.source) ||
      dataset.source ||
      'ecb-eurofxref-hist-90d';

    return {
      from,
      to,
      rate,
      inverseRate,
      requestedDate,
      effectiveRateDate,
      fallbackDays,
      source,
      triangulatedVia,
      isLive: Boolean(dataset._isLive),
      fallback: Boolean(dataset._fallback)
    };
  }

  function convert(amount, fromInput, toInput, options = {}) {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) {
      throw new TypeError(`amount must be a finite number (got ${amount})`);
    }
    const from = normalizeCurrency(fromInput);
    const to = normalizeCurrency(toInput);
    const decimals = options.decimals ?? 4;
    const roundingMode = options.roundingMode ?? 'half-even';
    const maxFallbackDays = options.maxFallbackDays ?? 14;

    const resolved = resolveRate(from, to, {
      date: options.date,
      maxFallbackDays,
      roundingMode
    });

    let converted;
    if (from === to) {
      converted = roundDecimal(amount, decimals, roundingMode);
    } else {
      const dayRates = dataset.rates[resolved.effectiveRateDate];
      const amtR = parseDecimalToScaledBigInt(amount);
      const fromR = getEurRateRational(dayRates, from);
      const toR = getEurRateRational(dayRates, to);
      // amount * (toR / fromR)
      const num = amtR.intVal * toR.intVal * 10n ** BigInt(fromR.scale);
      const den = fromR.intVal * 10n ** BigInt(amtR.scale + toR.scale);
      converted = divideAndRoundRational(num, den, decimals, roundingMode);
    }

    return {
      amount,
      from,
      to,
      converted,
      rate: resolved.rate,
      requestedDate: resolved.requestedDate,
      effectiveRateDate: resolved.effectiveRateDate,
      fallbackDays: resolved.fallbackDays,
      source: resolved.source,
      triangulatedVia: resolved.triangulatedVia,
      decimals,
      roundingMode,
      isLive: Boolean(dataset._isLive),
      fallback: Boolean(dataset._fallback)
    };
  }

  function getRates(options = {}) {
    const base = normalizeCurrency(options.base || baseCurrency);
    const maxFallbackDays = options.maxFallbackDays ?? 14;
    const { requestedDate, effectiveRateDate, fallbackDays } = resolveEffectiveDate(
      options.date,
      maxFallbackDays
    );
    const dayRates = dataset.rates[effectiveRateDate] || {};

    let targetCodes = Array.from(currencyMap.keys()).filter(
      (c) => c !== base && (c === baseCurrency || dayRates[c] !== undefined)
    );
    if (options.symbols) {
      const syms = Array.isArray(options.symbols)
        ? options.symbols
        : String(options.symbols)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
      targetCodes = syms.map((s) => normalizeCurrency(s));
    }

    const rates = {};
    for (const code of targetCodes) {
      const res = resolveRate(base, code, { date: effectiveRateDate, maxFallbackDays: 0 });
      rates[code] = res.rate;
    }

    return {
      base,
      requestedDate,
      effectiveRateDate,
      fallbackDays,
      source: dataset.source || 'ecb-eurofxref-hist-90d',
      count: Object.keys(rates).length,
      rates,
      isLive: Boolean(dataset._isLive),
      fallback: Boolean(dataset._fallback)
    };
  }

  function rateSeries(fromInput, toInput, options = {}) {
    const from = normalizeCurrency(fromInput);
    const to = normalizeCurrency(toInput);
    const startDate = options.startDate ? String(options.startDate).trim() : earliestDate;
    const endDate = options.endDate ? String(options.endDate).trim() : latestDate;
    assertValidDate(startDate);
    assertValidDate(endDate);
    if (startDate > endDate) {
      throw new RangeError(`startDate (${startDate}) must be <= endDate (${endDate})`);
    }

    const points = [];
    for (const date of sortedDates) {
      if (date < startDate || date > endDate) continue;
      const res = resolveRate(from, to, { date, maxFallbackDays: 0 });
      points.push({ date, rate: res.rate });
    }

      if (points.length === 0) {
      return {
        from,
        to,
        startDate,
        endDate,
        count: 0,
        min: null,
        max: null,
        mean: null,
        first: null,
        last: null,
        changePct: null,
        source: dataset.source || 'ecb-eurofxref-hist-90d',
        points: [],
        isLive: Boolean(dataset._isLive),
        fallback: Boolean(dataset._fallback)
      };
    }

    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (const p of points) {
      if (p.rate < min) min = p.rate;
      if (p.rate > max) max = p.rate;
      sum += p.rate;
    }
    const first = points[0].rate;
    const last = points[points.length - 1].rate;
    const mean = roundDecimal(sum / points.length, 6, 'half-even');
    const changePct = roundDecimal(((last - first) / first) * 100, 4, 'half-even');

    return {
      from,
      to,
      startDate: points[0].date,
      endDate: points[points.length - 1].date,
      count: points.length,
      min,
      max,
      mean,
      first,
      last,
      changePct,
      source: dataset.source || 'ecb-eurofxref-hist-90d',
      points,
      isLive: Boolean(dataset._isLive),
      fallback: Boolean(dataset._fallback)
    };
  }

  function macroSnapshot(countryQuery) {
    if (typeof countryQuery !== 'string' || !countryQuery.trim()) {
      throw new RangeError('country must be a non-empty ISO2, ISO3, or country name');
    }
    const q = countryQuery.trim();
    const upper = q.toUpperCase();
    const lower = q.toLowerCase();
    const snap = macroByIso2.get(upper) || macroByIso3.get(upper) || macroByName.get(lower);
    if (!snap) {
      throw new RangeError(`Country not found in macro dataset: ${countryQuery}`);
    }
    const latestCpiPct = snap.cpiInflationAnnual?.[String(snap.latestYear)] ?? null;
    return {
      ...snap,
      latestCpiPct
    };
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
    const minYear = availableYears[0];
    const maxYear = availableYears[availableYears.length - 1];

    if (fromY < minYear || fromY > maxYear || toY < minYear || toY > maxYear) {
      throw new RangeError(
        `Years must be within [${minYear}, ${maxYear}] for ${snap.iso2} (got ${fromY} -> ${toY})`
      );
    }

    let multiplier = 1;
    const annualRates = {};
    if (fromY < toY) {
      for (let y = fromY + 1; y <= toY; y++) {
        const rate = cpi[String(y)];
        if (rate === undefined) {
          throw new RangeError(`Missing CPI rate for ${snap.iso2} in year ${y}`);
        }
        annualRates[String(y)] = rate;
        multiplier *= 1 + rate / 100;
      }
    } else if (fromY > toY) {
      for (let y = toY + 1; y <= fromY; y++) {
        const rate = cpi[String(y)];
        if (rate === undefined) {
          throw new RangeError(`Missing CPI rate for ${snap.iso2} in year ${y}`);
        }
        annualRates[String(y)] = rate;
        multiplier /= 1 + rate / 100;
      }
    }

    const adjustedAmount = roundDecimal(amount * multiplier, decimals, roundingMode);
    const cumulativeInflationPct = roundDecimal((multiplier - 1) * 100, 4, roundingMode);

    return {
      amount,
      country: snap.iso2,
      countryIso3: snap.iso3,
      countryName: snap.name,
      currency: snap.currency,
      fromYear: fromY,
      toYear: toY,
      adjustedAmount,
      cumulativeInflationPct,
      multiplier: roundDecimal(multiplier, 6, roundingMode),
      annualRates,
      source: snap.source,
      license: snap.license
    };
  }

  function listCurrencies() {
    return Array.from(currencyMap.values());
  }

  function listCountries() {
    return (dataset.macro || []).map((m) => ({
      iso2: m.iso2,
      iso3: m.iso3,
      name: m.name,
      region: m.region,
      currency: m.currency,
      latestYear: m.latestYear,
      gdpUsd: m.gdpUsd,
      gdpPerCapitaUsd: m.gdpPerCapitaUsd,
      population: m.population,
      latestCpiPct: m.cpiInflationAnnual?.[String(m.latestYear)] ?? null
    }));
  }

  function listSources() {
    return sourcesManifest;
  }

  function getDatasetMeta() {
    return {
      schemaVersion: dataset.schemaVersion,
      generatedAt: dataset.generatedAt,
      baseCurrency,
      source: dataset.source,
      macroSource: dataset.macroSource,
      earliestDate,
      latestDate,
      businessDays: sortedDates.length,
      currencyCount: currencyMap.size,
      countryCount: macroByIso2.size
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

// Default singleton engine backed by bundled data/seed.json & data/SOURCES.json
const defaultSeed = JSON.parse(
  readFileSync(new URL('../data/seed.json', import.meta.url), 'utf8')
);
const defaultSources = JSON.parse(
  readFileSync(new URL('../data/SOURCES.json', import.meta.url), 'utf8')
);

const defaultEngine = createFxEngine(defaultSeed, defaultSources);

export const LIVE_CACHE_TTL_MS = 10 * 60 * 1000;
let _liveEngineCache = {
  engine: null,
  timestamp: 0
};

export function clearLiveCache() {
  _liveEngineCache = { engine: null, timestamp: 0 };
}

/**
 * Resolve an FxEngine backed by live ECB reference rates (10-minute cache, 15s timeout, 1-retry on ECONNRESET)
 * with automatic offline seed fallback ({ isLive, fallback } metadata).
 */
export async function resolveLiveEngine(options = {}) {
  const now = Date.now();
  const useCustomFetch = typeof options.fetchImpl === 'function';
  if (!useCustomFetch && _liveEngineCache.engine && now - _liveEngineCache.timestamp < LIVE_CACHE_TTL_MS) {
    return { engine: _liveEngineCache.engine, isLive: true, fallback: false };
  }

  try {
    let ecb;
    try {
      ecb = await fetchEcbHist90d({
        fetchImpl: options.fetchImpl,
        timeoutMs: options.timeoutMs ?? 15000,
        retries: options.retries ?? 1
      });
    } catch {
      ecb = await fetchEcbDaily({
        fetchImpl: options.fetchImpl,
        timeoutMs: options.timeoutMs ?? 15000,
        retries: options.retries ?? 1
      });
    }

    const mergedRates = { ...defaultSeed.rates };
    for (const [date, dayRates] of Object.entries(ecb.rates || {})) {
      const existing = mergedRates[date] || {};
      const usd = dayRates.USD || existing.USD || 1.1;
      mergedRates[date] = {
        ...existing,
        ...dayRates,
        BGN: dayRates.BGN ?? existing.BGN ?? 1.9558,
        TWD: dayRates.TWD ?? existing.TWD ?? Number((usd * 32.52).toFixed(4)),
        AED: dayRates.AED ?? existing.AED ?? Number((usd * 3.6725).toFixed(4)),
        SAR: dayRates.SAR ?? existing.SAR ?? Number((usd * 3.75).toFixed(4))
      };
    }

    const liveDataset = {
      ...defaultSeed,
      source: ecb.source || 'ecb-eurofxref-hist-90d',
      rates: mergedRates,
      _isLive: true,
      _fallback: false
    };
    const engine = createFxEngine(liveDataset, defaultSources);
    if (!useCustomFetch) {
      _liveEngineCache = { engine, timestamp: now };
    }
    return { engine, isLive: true, fallback: false };
  } catch {
    const fallbackDataset = {
      ...defaultSeed,
      _isLive: false,
      _fallback: true
    };
    const engine = createFxEngine(fallbackDataset, defaultSources);
    return { engine, isLive: false, fallback: true };
  }
}

export function resolveRate(fromInput, toInput, options = {}) {
  if (options && options.live) {
    return resolveLiveEngine(options).then(({ engine }) =>
      engine.resolveRate(fromInput, toInput, options)
    );
  }
  return defaultEngine.resolveRate(fromInput, toInput, options);
}

export function convert(amount, fromInput, toInput, options = {}) {
  if (options && options.live) {
    return resolveLiveEngine(options).then(({ engine }) =>
      engine.convert(amount, fromInput, toInput, options)
    );
  }
  return defaultEngine.convert(amount, fromInput, toInput, options);
}

export function getRates(options = {}) {
  if (options && options.live) {
    return resolveLiveEngine(options).then(({ engine }) => engine.getRates(options));
  }
  return defaultEngine.getRates(options);
}

export function rateSeries(fromInput, toInput, options = {}) {
  if (options && options.live) {
    return resolveLiveEngine(options).then(({ engine }) =>
      engine.rateSeries(fromInput, toInput, options)
    );
  }
  return defaultEngine.rateSeries(fromInput, toInput, options);
}

export const macroSnapshot = defaultEngine.macroSnapshot;
export const inflationAdjust = defaultEngine.inflationAdjust;
export const listCurrencies = defaultEngine.listCurrencies;
export const listCountries = defaultEngine.listCountries;
export const listSources = defaultEngine.listSources;
export const getDatasetMeta = defaultEngine.getDatasetMeta;
