/**
 * Official Central-Bank & Sovereign Macro source parsers and allowlisted HTTPS fetchers.
 * Zero external dependencies.
 */

export const ALLOWLISTED_HOSTS = Object.freeze(
  new Set([
    'www.ecb.europa.eu',
    'api.frankfurter.app',
    'api.frankfurter.dev',
    'api.statistiken.bundesbank.de',
    'data.snb.ch',
    'api.worldbank.org'
  ])
);

export const OFFICIAL_URLS = Object.freeze({
  ecbDaily: 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml',
  ecbHist90d: 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml',
  frankfurterLatest: 'https://api.frankfurter.dev/v1/latest',
  bundesbankBbex3: 'https://api.statistiken.bundesbank.de/rest/data/BBEX3',
  snbDevkum: 'https://data.snb.ch/api/cube/devkum/data/csv/en',
  worldBankBase: 'https://api.worldbank.org/v2'
});

/**
 * Validate that a URL is strictly HTTPS and points to an allowlisted central-bank / macro host.
 * Prevents SSRF, credentialed URLs, non-HTTPS schemes, and arbitrary host egress.
 */
export function isAllowedSourceUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { allowed: false, url: null, reason: 'URL must be a non-empty string' };
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, url: null, reason: 'Malformed URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { allowed: false, url: null, reason: `Disallowed protocol: ${parsed.protocol}` };
  }
  if (parsed.username || parsed.password) {
    return { allowed: false, url: null, reason: 'Credentials in URL are not allowed' };
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWLISTED_HOSTS.has(host)) {
    return { allowed: false, url: null, reason: `Host not in allowlist: ${host}` };
  }
  return { allowed: true, url: parsed.toString(), host, reason: null };
}

/**
 * Zero-dependency ECB eurofxref XML parser.
 * Supports both eurofxref-daily.xml and eurofxref-hist-90d.xml.
 */
export function parseEcbXml(xmlText) {
  if (typeof xmlText !== 'string' || !xmlText.includes('<Cube')) {
    throw new Error('Invalid ECB XML: missing <Cube> elements');
  }

  const rates = {};
  // Match <Cube time="YYYY-MM-DD"> ... </Cube> blocks
  const timeCubeRegex = /<Cube\b[^>]*\btime=["'](\d{4}-\d{2}-\d{2})["'][^>]*>([\s\S]*?)<\/Cube>/gi;
  const currencyCubeRegex = /<Cube\b([^>]*)\/?>/gi;
  const attrRegex = /\b(currency|rate)=["']([^"']+)["']/gi;

  let blockMatch;
  while ((blockMatch = timeCubeRegex.exec(xmlText)) !== null) {
    const date = blockMatch[1];
    const inner = blockMatch[2];
    const dayRates = {};

    let cMatch;
    currencyCubeRegex.lastIndex = 0;
    while ((cMatch = currencyCubeRegex.exec(inner)) !== null) {
      const attrs = cMatch[1];
      let currency = null;
      let rateStr = null;
      let aMatch;
      attrRegex.lastIndex = 0;
      while ((aMatch = attrRegex.exec(attrs)) !== null) {
        if (aMatch[1].toLowerCase() === 'currency') currency = aMatch[2].trim().toUpperCase();
        if (aMatch[1].toLowerCase() === 'rate') rateStr = aMatch[2].trim();
      }
      if (currency && rateStr) {
        const rate = Number(rateStr);
        if (Number.isFinite(rate) && rate > 0) {
          dayRates[currency] = rate;
        }
      }
    }

    if (Object.keys(dayRates).length > 0) {
      rates[date] = dayRates;
    }
  }

  const dates = Object.keys(rates).sort();
  if (dates.length === 0) {
    throw new Error('Invalid ECB XML: no dated currency rate cubes found');
  }

  return {
    baseCurrency: 'EUR',
    source: dates.length > 1 ? 'ecb-eurofxref-hist-90d' : 'ecb-eurofxref-daily',
    dates,
    rates
  };
}

/**
 * Normalize Frankfurter API JSON (single-date or time-series).
 */
export function parseFrankfurterJson(payload) {
  const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
  if (!data || typeof data !== 'object' || !data.rates || typeof data.rates !== 'object') {
    throw new Error('Invalid Frankfurter JSON payload');
  }
  const baseCurrency = String(data.base || 'EUR').toUpperCase();
  const rates = {};

  if (typeof data.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
    const dayRates = {};
    for (const [ccy, val] of Object.entries(data.rates)) {
      const num = Number(val);
      if (Number.isFinite(num) && num > 0) {
        dayRates[ccy.toUpperCase()] = num;
      }
    }
    rates[data.date] = dayRates;
  } else {
    for (const [date, map] of Object.entries(data.rates)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !map || typeof map !== 'object') continue;
      const dayRates = {};
      for (const [ccy, val] of Object.entries(map)) {
        const num = Number(val);
        if (Number.isFinite(num) && num > 0) {
          dayRates[ccy.toUpperCase()] = num;
        }
      }
      if (Object.keys(dayRates).length > 0) {
        rates[date] = dayRates;
      }
    }
  }

  const dates = Object.keys(rates).sort();
  if (dates.length === 0) {
    throw new Error('Frankfurter JSON contains no valid dated rates');
  }

  return {
    baseCurrency,
    source: 'frankfurter-api',
    dates,
    rates
  };
}

/**
 * Normalize Deutsche Bundesbank SDMX-JSON or SDMX-ML XML exchange rate payloads.
 * Offline/parser utility for BBEX3 series dumps (live FX resolution uses official ECB feeds).
 */
export function parseBundesbankSdmx(payload, currencyHint = null) {
  if (typeof payload === 'string' && payload.trim().startsWith('<')) {
    const rates = {};
    let currentCcy = currencyHint ? String(currencyHint).toUpperCase() : null;
    const seriesRegex = /<(?:\w+:)?Series\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Series>/gi;
    const obsRegex = /<(?:\w+:)?Obs\b([^>]*)\/?>/gi;
    const ccyAttrRegex = /\b(?:BBK_STD_CURRENCY|CURRENCY)=["']([A-Z]{3})["']/i;
    const timeAttrRegex = /\bTIME_PERIOD=["'](\d{4}-\d{2}-\d{2})["']/i;
    const valAttrRegex = /\bOBS_VALUE=["']([0-9.]+)["']/i;

    let sMatch;
    let foundSeries = false;
    while ((sMatch = seriesRegex.exec(payload)) !== null) {
      foundSeries = true;
      const ccyMatch = ccyAttrRegex.exec(sMatch[1]);
      const ccy = ccyMatch ? ccyMatch[1].toUpperCase() : currentCcy;
      if (!ccy) continue;
      let oMatch;
      obsRegex.lastIndex = 0;
      while ((oMatch = obsRegex.exec(sMatch[2])) !== null) {
        const tMatch = timeAttrRegex.exec(oMatch[1]);
        const vMatch = valAttrRegex.exec(oMatch[1]);
        if (tMatch && vMatch) {
          const val = Number(vMatch[1]);
          if (Number.isFinite(val) && val > 0) {
            if (!rates[tMatch[1]]) rates[tMatch[1]] = {};
            rates[tMatch[1]][ccy] = val;
          }
        }
      }
    }

    if (!foundSeries && currentCcy) {
      let oMatch;
      while ((oMatch = obsRegex.exec(payload)) !== null) {
        const tMatch = timeAttrRegex.exec(oMatch[1]);
        const vMatch = valAttrRegex.exec(oMatch[1]);
        if (tMatch && vMatch) {
          const val = Number(vMatch[1]);
          if (Number.isFinite(val) && val > 0) {
            if (!rates[tMatch[1]]) rates[tMatch[1]] = {};
            rates[tMatch[1]][currentCcy] = val;
          }
        }
      }
    }

    const dates = Object.keys(rates).sort();
    if (dates.length === 0) {
      throw new Error('Invalid Bundesbank SDMX-ML: no observations extracted');
    }
    return { baseCurrency: 'EUR', source: 'bundesbank-sdmx', dates, rates };
  }

  const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
  const dataSet = data?.data?.dataSets?.[0] || data?.dataSets?.[0];
  const structure = data?.data?.structure || data?.structure;
  if (!dataSet?.series || !structure?.dimensions) {
    throw new Error('Invalid Bundesbank SDMX-JSON payload');
  }

  const seriesDims = structure.dimensions.series || [];
  const obsDims = structure.dimensions.observation || [];
  const ccyDimIdx = seriesDims.findIndex((d) => /CURRENCY/i.test(d.id || ''));
  const timeDim = obsDims.find((d) => /TIME_PERIOD/i.test(d.id || '')) || obsDims[0];
  const timeValues = timeDim?.values || [];

  const rates = {};
  for (const [seriesKey, seriesObj] of Object.entries(dataSet.series)) {
    const keyParts = seriesKey.split(':').map(Number);
    let ccy = currencyHint ? String(currencyHint).toUpperCase() : null;
    if (ccyDimIdx >= 0 && seriesDims[ccyDimIdx]?.values?.[keyParts[ccyDimIdx]]) {
      ccy = String(seriesDims[ccyDimIdx].values[keyParts[ccyDimIdx]].id).toUpperCase();
    }
    if (!ccy) continue;
    for (const [obsIdx, obsArr] of Object.entries(seriesObj.observations || {})) {
      const date = timeValues[Number(obsIdx)]?.id;
      const val = Number(Array.isArray(obsArr) ? obsArr[0] : obsArr);
      if (date && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(val) && val > 0) {
        if (!rates[date]) rates[date] = {};
        rates[date][ccy] = val;
      }
    }
  }

  const dates = Object.keys(rates).sort();
  if (dates.length === 0) {
    throw new Error('Bundesbank SDMX-JSON contains no valid observations');
  }
  return { baseCurrency: 'EUR', source: 'bundesbank-sdmx', dates, rates };
}

/**
 * Normalize Swiss National Bank (SNB) CSV (semicolon or comma delimited) into CHF-based rates.
 * Offline/parser utility for SNB devkum CSV exports.
 * Separates D0="M0" (monthly average) and D0="M1" (month-end) series so M1 rows never overwrite M0 rows.
 * Handles unit-scaled SNB codes like EUR1, USD1, JPY100 (normalizes per 1 unit of foreign currency).
 */
export function parseSnbRates(csvText, options = {}) {
  if (typeof csvText !== 'string' || !csvText.trim()) {
    throw new Error('Invalid SNB payload: expected non-empty CSV text');
  }
  const targetD0 = String(options.d0 || options.series || 'M0').toUpperCase();
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  const seriesByD0 = { M0: {}, M1: {}, DEFAULT: {} };
  for (const line of lines) {
    const sep = line.includes(';') ? ';' : ',';
    const cols = line.split(sep).map((c) => c.replace(/^"|"$/g, '').trim());
    if (cols.length < 3) continue;
    const rawDate = cols[0];
    if (!/^\d{4}-\d{2}(-\d{2})?$/.test(rawDate)) continue;
    const date = rawDate.length === 7 ? `${rawDate}-01` : rawDate;

    // Detect D0 series indicator (M0 = monthly average, M1 = end-of-month) and currency token (e.g. EUR1, USD1, JPY100)
    let d0 = null;
    let ccy = null;
    let unit = 1;
    for (let i = 1; i < cols.length - 1; i++) {
      const token = cols[i];
      if (/^M[01]$/i.test(token)) {
        d0 = token.toUpperCase();
        continue;
      }
      const m = /^([A-Z]{3})(\d+)?$/i.exec(token);
      if (m) {
        ccy = m[1].toUpperCase();
        unit = m[2] ? Number(m[2]) : 1;
        break;
      }
    }
    const rawVal = Number(cols[cols.length - 1]);
    if (ccy && Number.isFinite(rawVal) && rawVal > 0 && unit > 0) {
      const normalizedVal = Number((rawVal / unit).toFixed(6));
      const bucketKey = d0 && seriesByD0[d0] ? d0 : 'DEFAULT';
      if (!seriesByD0[bucketKey][date]) seriesByD0[bucketKey][date] = {};
      seriesByD0[bucketKey][date][ccy] = normalizedVal;
    }
  }

  const chosenBucket =
    Object.keys(seriesByD0[targetD0] || {}).length > 0
      ? seriesByD0[targetD0]
      : Object.keys(seriesByD0.M0).length > 0
        ? seriesByD0.M0
        : Object.keys(seriesByD0.M1).length > 0
          ? seriesByD0.M1
          : seriesByD0.DEFAULT;

  const rates = chosenBucket;
  const dates = Object.keys(rates).sort();
  if (dates.length === 0) {
    throw new Error('SNB CSV contains no valid observations');
  }
  return {
    baseCurrency: 'CHF',
    source: 'snb-fx',
    d0: Object.keys(seriesByD0[targetD0] || {}).length > 0 ? targetD0 : (Object.keys(seriesByD0.M0).length > 0 ? 'M0' : 'M1'),
    dates,
    rates,
    seriesByD0: {
      M0: seriesByD0.M0,
      M1: seriesByD0.M1
    }
  };
}

/**
 * Parse World Bank Open Indicators v2 JSON response:
 * https://api.worldbank.org/v2/country/{iso}/indicator/FP.CPI.TOTL.ZG?format=json
 */
export function parseWorldBankIndicator(payload) {
  const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
  if (!Array.isArray(data) || data.length < 2 || !Array.isArray(data[1])) {
    throw new Error('Invalid World Bank v2 response: expected [metadata, records] array');
  }
  const records = data[1];
  const values = {};
  let indicator = null;
  let indicatorName = null;
  let countryIso2 = null;
  let countryIso3 = null;
  let countryName = null;

  for (const row of records) {
    if (!row || typeof row !== 'object') continue;
    if (!indicator && row.indicator?.id) indicator = String(row.indicator.id);
    if (!indicatorName && row.indicator?.value) indicatorName = String(row.indicator.value);
    if (!countryIso2 && row.country?.id) countryIso2 = String(row.country.id).toUpperCase();
    if (!countryIso3 && row.countryiso3code) countryIso3 = String(row.countryiso3code).toUpperCase();
    if (!countryName && row.country?.value) countryName = String(row.country.value);

    const year = String(row.date || '').trim();
    if (/^\d{4}$/.test(year) && row.value !== null && row.value !== undefined) {
      const num = Number(row.value);
      if (Number.isFinite(num)) {
        values[year] = Number(num.toFixed(4));
      }
    }
  }

  return {
    indicator,
    indicatorName,
    countryIso2,
    countryIso3,
    countryName,
    values,
    source: 'worldbank-indicators-v2',
    license: 'CC BY 4.0'
  };
}

/**
 * Perform an allowlisted HTTPS GET request returning response text.
 * Features a 15s default timeout and 1 automatic retry on ECONNRESET / transient socket errors.
 */
export async function fetchAllowedText(
  url,
  { fetchImpl = globalThis.fetch, timeoutMs = 15000, retries = 1 } = {}
) {
  const check = isAllowedSourceUrl(url);
  if (!check.allowed) {
    throw new Error(`Blocked source URL: ${check.reason}`);
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('No fetch implementation available');
  }

  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetchImpl(check.url, {
        method: 'GET',
        headers: {
          'user-agent': 'open-fx-macro/1.0.0 (+https://github.com/shadojus/open-fx-macro)',
          accept: 'application/json, application/xml, text/xml, text/csv, */*'
        },
        signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
      });
      if (!response.ok) {
        throw new Error(`Upstream HTTP ${response.status} from ${check.host}`);
      }
      return await response.text();
    } catch (err) {
      lastError = err;
      const code = err?.code || err?.cause?.code || '';
      const msg = String(err?.message || '');
      const isTransient =
        code === 'ECONNRESET' ||
        code === 'ETIMEDOUT' ||
        code === 'EAI_AGAIN' ||
        /ECONNRESET|ETIMEDOUT|socket hang up|fetch failed/i.test(msg);
      if (attempt < retries && isTransient) {
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

export async function fetchEcbDaily(options = {}) {
  const xml = await fetchAllowedText(OFFICIAL_URLS.ecbDaily, options);
  return parseEcbXml(xml);
}

export async function fetchEcbHist90d(options = {}) {
  const xml = await fetchAllowedText(OFFICIAL_URLS.ecbHist90d, options);
  return parseEcbXml(xml);
}

export async function fetchFrankfurter(date = 'latest', options = {}) {
  const path = date === 'latest' ? 'latest' : encodeURIComponent(date);
  const text = await fetchAllowedText(`https://api.frankfurter.dev/v1/${path}`, options);
  return parseFrankfurterJson(text);
}

export async function fetchWorldBankIndicator(iso, indicator = 'FP.CPI.TOTL.ZG', options = {}) {
  const cleanIso = String(iso || '').trim().toUpperCase();
  const cleanInd = String(indicator || '').trim();
  if (!/^[A-Z]{2,3}$/.test(cleanIso)) {
    throw new Error(`Invalid ISO country code: ${iso}`);
  }
  if (!/^[A-Z0-9._-]+$/i.test(cleanInd)) {
    throw new Error(`Invalid World Bank indicator code: ${indicator}`);
  }
  const url = `${OFFICIAL_URLS.worldBankBase}/country/${cleanIso}/indicator/${cleanInd}?format=json&per_page=100`;
  const text = await fetchAllowedText(url, options);
  return parseWorldBankIndicator(text);
}
