import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import {
  ALLOWLISTED_HOSTS,
  OFFICIAL_URLS,
  TREASURY_DESC_TO_ISO,
  isAllowedSourceUrl,
  parseEcbXml,
  parseFrankfurterJson,
  parseOpenErJson,
  parseUsTreasuryJson,
  parseBundesbankSdmx,
  parseSnbRates,
  parseWorldBankIndicator,
  fetchAllowedText,
  fetchEcbDaily,
  fetchEcbHist90d,
  fetchOpenErLatest,
  fetchUsTreasuryRates,
  fetchFrankfurter,
  fetchWorldBankIndicator
} from './sources.mjs';

export {
  ALLOWLISTED_HOSTS,
  OFFICIAL_URLS,
  TREASURY_DESC_TO_ISO,
  isAllowedSourceUrl,
  parseEcbXml,
  parseFrankfurterJson,
  parseOpenErJson,
  parseUsTreasuryJson,
  parseBundesbankSdmx,
  parseSnbRates,
  parseWorldBankIndicator,
  fetchAllowedText,
  fetchEcbDaily,
  fetchEcbHist90d,
  fetchOpenErLatest,
  fetchUsTreasuryRates,
  fetchFrankfurter,
  fetchWorldBankIndicator
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_ROUNDING_MODES = new Set(['half-even', 'half-up', 'floor', 'ceil']);

const STATUTORY_ANCHOR_PEGS = Object.freeze({
  XPF: { anchor: 'EUR', mult: 119.33174 },
  FKP: { anchor: 'GBP', mult: 1 },
  GIP: { anchor: 'GBP', mult: 1 },
  SHP: { anchor: 'GBP', mult: 1 },
  GGP: { anchor: 'GBP', mult: 1 },
  JEP: { anchor: 'GBP', mult: 1 },
  IMP: { anchor: 'GBP', mult: 1 },
  FOK: { anchor: 'DKK', mult: 1 },
  KID: { anchor: 'AUD', mult: 1 },
  TVD: { anchor: 'AUD', mult: 1 },
  BTN: { anchor: 'INR', mult: 1 },
  MOP: { anchor: 'HKD', mult: 1.03 },
  AWG: { anchor: 'USD', mult: 1.79 },
  CNH: { anchor: 'CNY', mult: 1 }
});

function resolveRateFromMapWithPegs(map, code, baseCurrency = 'EUR') {
  if (code === baseCurrency) return 1;
  if (map && map[code] !== undefined && map[code] !== null) return map[code];
  if (code === 'XCG' && map?.ANG != null) return map.ANG;
  if (code === 'ANG' && map?.XCG != null) return map.XCG;
  const peg = STATUTORY_ANCHOR_PEGS[code];
  if (peg) {
    const anchorVal = peg.anchor === baseCurrency ? 1 : map?.[peg.anchor];
    if (anchorVal != null) return Number((anchorVal * peg.mult).toPrecision(8));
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

  const spotRates = dataset.spotRates || {};
  const spotDate = dataset.spotDate || latestDate;
  const treasuryQuarterly = dataset.treasuryQuarterlyRates || {};
  const sortedQuarters = Object.keys(treasuryQuarterly).sort();
  const earliestQuarter = sortedQuarters[0] || earliestDate;
  const latestQuarter = sortedQuarters[sortedQuarters.length - 1] || '';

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
    const daySample = dataset.rates[latestDate] || {};
    if (daySample[code] !== undefined) return true;
    return Boolean(currencyMap.get(code)?.ecbReference);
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

  function resolvePairContext(from, to, requestedDateInput, maxFallbackDays = 14) {
    const bothDaily = isDailyCurrency(from) && isDailyCurrency(to);
    if (bothDaily) {
      const { requestedDate, effectiveRateDate, fallbackDays } = resolveEffectiveDate(
        requestedDateInput,
        maxFallbackDays
      );
      const dayRates = dataset.rates[effectiveRateDate] || {};
      const fromEur = from === baseCurrency ? 1 : dayRates[from];
      const toEur = to === baseCurrency ? 1 : dayRates[to];
      if (fromEur === undefined || toEur === undefined) {
        throw new RangeError(`Missing ${baseCurrency} rate on ${effectiveRateDate}`);
      }
      const toMeta = currencyMap.get(to);
      const fromMeta = currencyMap.get(from);
      const source =
        (to !== baseCurrency && toMeta?.source) ||
        (from !== baseCurrency && fromMeta?.source) ||
        dataset.source ||
        'ecb-eurofxref-hist-90d';
      return { requestedDate, effectiveRateDate, fallbackDays, fromEur, toEur, source };
    }

    const explicitDate = requestedDateInput ? String(requestedDateInput).trim() : '';
    if (explicitDate) {
      assertValidDate(explicitDate);
    }

    // Historical quarter-end lookup for non-ECB world currencies via US Treasury FiscalData
    if (explicitDate && latestQuarter && explicitDate <= latestQuarter) {
      if (explicitDate < earliestQuarter) {
        throw new RangeError(
          `Requested date ${explicitDate} precedes earliest available rate date ${earliestQuarter}`
        );
      }
      let chosenQ = null;
      for (let i = sortedQuarters.length - 1; i >= 0; i--) {
        if (sortedQuarters[i] <= explicitDate) {
          chosenQ = sortedQuarters[i];
          break;
        }
      }
      if (!chosenQ) {
        throw new RangeError(
          `No US Treasury reference rate found for ${explicitDate}`
        );
      }
      const qMap = { ...(dataset.rates[chosenQ] || {}), ...(treasuryQuarterly[chosenQ] || {}) };
      const fromEur = resolveRateFromMapWithPegs(qMap, from, baseCurrency);
      const toEur = resolveRateFromMapWithPegs(qMap, to, baseCurrency);
      if (fromEur == null || toEur == null) {
        throw new RangeError(`Missing ${baseCurrency} rate for ${from}->${to} on ${chosenQ}`);
      }
      return {
        requestedDate: explicitDate,
        effectiveRateDate: chosenQ,
        fallbackDays: diffDays(explicitDate, chosenQ),
        fromEur,
        toEur,
        source: 'us-treasury-fiscaldata'
      };
    }

    // Spot resolution for non-ECB world currencies (Open Exchange Rates + ECB + Treasury fallback)
    const { requestedDate, effectiveRateDate, fallbackDays } = resolveEffectiveDate(
      explicitDate || undefined,
      maxFallbackDays
    );
    const dayRates = dataset.rates[effectiveRateDate] || {};
    const latestQMap = latestQuarter ? (treasuryQuarterly[latestQuarter] || {}) : {};
    const combinedSpot = { ...latestQMap, ...dayRates, ...spotRates };
    const fromEur = resolveRateFromMapWithPegs(combinedSpot, from, baseCurrency);
    const toEur = resolveRateFromMapWithPegs(combinedSpot, to, baseCurrency);
    if (fromEur == null || toEur == null) {
      throw new RangeError(`Missing ${baseCurrency} rate for ${from}->${to}`);
    }
    const usedOpenEr =
      (from !== baseCurrency && spotRates[from] != null && !isDailyCurrency(from)) ||
      (to !== baseCurrency && spotRates[to] != null && !isDailyCurrency(to));
    return {
      requestedDate,
      effectiveRateDate,
      fallbackDays,
      fromEur,
      toEur,
      source: usedOpenEr ? 'open.er-api.com' : 'us-treasury-fiscaldata'
    };
  }

  function resolveRate(fromInput, toInput, options = {}) {
    const from = normalizeCurrency(fromInput);
    const to = normalizeCurrency(toInput);
    const maxFallbackDays = options.maxFallbackDays ?? 14;
    const rateDecimals = options.rateDecimals ?? 6;
    const roundingMode = options.roundingMode ?? 'half-even';

    const ctx = resolvePairContext(from, to, options.date, maxFallbackDays);

    let rate;
    let inverseRate;
    let triangulatedVia = null;

    if (from === to) {
      rate = 1;
      inverseRate = 1;
    } else {
      const fromR = parseDecimalToScaledBigInt(ctx.fromEur);
      const toR = parseDecimalToScaledBigInt(ctx.toEur);
      const num = toR.intVal * 10n ** BigInt(fromR.scale);
      const den = fromR.intVal * 10n ** BigInt(toR.scale);
      rate = divideAndRoundRational(num, den, rateDecimals, roundingMode);
      inverseRate = divideAndRoundRational(den, num, rateDecimals, roundingMode);
      if (from !== baseCurrency && to !== baseCurrency) {
        triangulatedVia = baseCurrency;
      }
    }

    return {
      from,
      to,
      rate,
      inverseRate,
      requestedDate: ctx.requestedDate,
      effectiveRateDate: ctx.effectiveRateDate,
      fallbackDays: ctx.fallbackDays,
      source: ctx.source,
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

    const ctx = resolvePairContext(from, to, options.date, maxFallbackDays);
    const resolved = resolveRate(from, to, {
      date: options.date,
      maxFallbackDays,
      roundingMode
    });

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
    const hasGlobalSpot = !options.date && Object.keys(spotRates).length > 0;

    let targetCodes = Array.from(currencyMap.keys()).filter(
      (c) =>
        c !== base &&
        (c === baseCurrency ||
          dayRates[c] !== undefined ||
          (hasGlobalSpot && spotRates[c] !== undefined))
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
      const res = resolveRate(base, code, {
        date: options.date ? effectiveRateDate : undefined,
        maxFallbackDays
      });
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
    const bothDaily = isDailyCurrency(from) && isDailyCurrency(to);
    const defaultStart = bothDaily ? earliestDate : earliestQuarter;
    const defaultEnd = bothDaily ? latestDate : (spotDate > latestDate ? spotDate : latestDate);

    const startDate = options.startDate ? String(options.startDate).trim() : defaultStart;
    const endDate = options.endDate ? String(options.endDate).trim() : defaultEnd;
    assertValidDate(startDate);
    assertValidDate(endDate);
    if (startDate > endDate) {
      throw new RangeError(`startDate (${startDate}) must be <= endDate (${endDate})`);
    }

    const points = [];
    let seriesSource = dataset.source || 'ecb-eurofxref-hist-90d';

    if (bothDaily) {
      for (const date of sortedDates) {
        if (date < startDate || date > endDate) continue;
        const res = resolveRate(from, to, { date, maxFallbackDays: 0 });
        points.push({ date, rate: res.rate });
      }
    } else {
      let usedTreasury = false;
      let usedSpot = false;
      for (const qDate of sortedQuarters) {
        if (qDate < startDate || qDate > endDate) continue;
        const qMap = { ...(dataset.rates[qDate] || {}), ...(treasuryQuarterly[qDate] || {}) };
        const fVal = resolveRateFromMapWithPegs(qMap, from, baseCurrency);
        const tVal = resolveRateFromMapWithPegs(qMap, to, baseCurrency);
        if (fVal == null || tVal == null) continue;
        const fromR = parseDecimalToScaledBigInt(fVal);
        const toR = parseDecimalToScaledBigInt(tVal);
        const rate =
          from === to
            ? 1
            : divideAndRoundRational(
                toR.intVal * 10n ** BigInt(fromR.scale),
                fromR.intVal * 10n ** BigInt(toR.scale),
                6,
                'half-even'
              );
        points.push({ date: qDate, rate });
        usedTreasury = true;
      }

      const spotPtDate = spotDate > latestDate ? spotDate : latestDate;
      const lastPt = points.length ? points[points.length - 1].date : '';
      if (spotPtDate >= startDate && spotPtDate <= endDate && (!lastPt || spotPtDate > lastPt)) {
        const combinedSpot = {
          ...(treasuryQuarterly[latestQuarter] || {}),
          ...(dataset.rates[latestDate] || {}),
          ...spotRates
        };
        const fVal = resolveRateFromMapWithPegs(combinedSpot, from, baseCurrency);
        const tVal = resolveRateFromMapWithPegs(combinedSpot, to, baseCurrency);
        if (fVal != null && tVal != null) {
          const fromR = parseDecimalToScaledBigInt(fVal);
          const toR = parseDecimalToScaledBigInt(tVal);
          const rate =
            from === to
              ? 1
              : divideAndRoundRational(
                  toR.intVal * 10n ** BigInt(fromR.scale),
                  fromR.intVal * 10n ** BigInt(toR.scale),
                  6,
                  'half-even'
                );
          points.push({ date: spotPtDate, rate });
          usedSpot = true;
        }
      }

      if (usedTreasury && usedSpot) seriesSource = 'us-treasury-fiscaldata + open.er-api';
      else if (usedTreasury) seriesSource = 'us-treasury-fiscaldata';
      else seriesSource = 'open.er-api.com';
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
        source: seriesSource,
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
      source: seriesSource,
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
      nameDe: m.nameDe || m.name,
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
      spotSource: dataset.spotSource || 'open.er-api.com',
      treasurySource: dataset.treasurySource || 'us-treasury-fiscaldata',
      macroSource: dataset.macroSource,
      earliestDate,
      latestDate,
      businessDays: sortedDates.length,
      treasuryQuarters: sortedQuarters.length,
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

function loadBundledDataset() {
  const gzUrl = new URL('../data/fx-world.json.gz', import.meta.url);
  if (existsSync(gzUrl)) {
    return JSON.parse(gunzipSync(readFileSync(gzUrl)).toString('utf8'));
  }
  return JSON.parse(readFileSync(new URL('../data/seed.json', import.meta.url), 'utf8'));
}

const defaultSeed = loadBundledDataset();
const defaultSources = JSON.parse(
  readFileSync(new URL('../data/SOURCES.json', import.meta.url), 'utf8')
);

const defaultEngine = createFxEngine(defaultSeed, defaultSources);

export const LIVE_CACHE_TTL_MS = 10 * 60 * 1000;
export const LIVE_FAILURE_TTL_MS = 60 * 1000;
let _liveEngineCache = {
  engine: null,
  timestamp: 0
};
let _liveInFlight = null;
let _liveFailedAt = 0;

export function clearLiveCache() {
  _liveEngineCache = { engine: null, timestamp: 0 };
  _liveInFlight = null;
  _liveFailedAt = 0;
}

let _fallbackEngine = null;
function fallbackResult() {
  _fallbackEngine ??= createFxEngine({ ...defaultSeed, _isLive: false, _fallback: true }, defaultSources);
  return { engine: _fallbackEngine, isLive: false, fallback: true };
}

/**
 * Live engine with a shared cache. Parallel callers share one upstream request,
 * and a failed refresh is not repeated for LIVE_FAILURE_TTL_MS.
 */
export async function resolveLiveEngine(options = {}) {
  if (typeof options.fetchImpl === 'function') return loadLiveEngine(options);

  const now = Date.now();
  if (_liveEngineCache.engine && now - _liveEngineCache.timestamp < LIVE_CACHE_TTL_MS) {
    return { engine: _liveEngineCache.engine, isLive: true, fallback: false };
  }
  if (now - _liveFailedAt < LIVE_FAILURE_TTL_MS) return fallbackResult();

  if (!_liveInFlight) {
    const run = loadLiveEngine(options).then((result) => {
      if (_liveInFlight === run) {
        _liveInFlight = null;
        if (result.fallback) _liveFailedAt = Date.now();
        else _liveEngineCache = { engine: result.engine, timestamp: Date.now() };
      }
      return result;
    });
    _liveInFlight = run;
  }
  return _liveInFlight;
}

async function loadLiveEngine(options) {
  const useCustomFetch = typeof options.fetchImpl === 'function';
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
      mergedRates[date] = {
        ...existing,
        ...dayRates,
        BGN: dayRates.BGN ?? existing.BGN ?? 1.9558
      };
    }

    const mergedSpot = { ...(defaultSeed.spotRates || {}) };
    let activeSpotDate = defaultSeed.spotDate || '';
    const mergedTreasury = { ...(defaultSeed.treasuryQuarterlyRates || {}) };

    if (!useCustomFetch) {
      const [erRes, trRes] = await Promise.allSettled([
        fetchOpenErLatest({ timeoutMs: options.timeoutMs ?? 10000, retries: 1 }),
        fetchUsTreasuryRates({
          timeoutMs: options.timeoutMs ?? 10000,
          retries: 1,
          eurUsdByDate: Object.fromEntries(
            Object.entries(mergedRates)
              .filter(([, m]) => m.USD > 0)
              .map(([d, m]) => [d, m.USD])
          )
        })
      ]);
      if (erRes.status === 'fulfilled') {
        const d0 = erRes.value.dates[0];
        Object.assign(mergedSpot, erRes.value.rates[d0] || {});
        if (d0) activeSpotDate = d0;
      }
      if (trRes.status === 'fulfilled') {
        for (const [q, qm] of Object.entries(trRes.value.rates || {})) {
          mergedTreasury[q] = { ...(mergedTreasury[q] || {}), ...qm };
        }
      }
    }

    const liveDataset = {
      ...defaultSeed,
      source: ecb.source || 'ecb-eurofxref-hist-90d',
      rates: mergedRates,
      spotRates: mergedSpot,
      spotDate: activeSpotDate,
      treasuryQuarterlyRates: mergedTreasury,
      _isLive: true,
      _fallback: false
    };
    const engine = createFxEngine(liveDataset, defaultSources);
    return { engine, isLive: true, fallback: false };
  } catch {
    return fallbackResult();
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
