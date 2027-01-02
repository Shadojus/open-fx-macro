/**
 * Official Central-Bank & Sovereign Macro source parsers and allowlisted HTTPS fetchers.
 * Zero external dependencies.
 */

import { multiplyDecimals } from './engine.mjs';

export const ALLOWLISTED_HOSTS = Object.freeze(
  new Set([
    'www.ecb.europa.eu',
    'api.fiscaldata.treasury.gov',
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
  ecbHist: 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml',
  usTreasuryRates:
    'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/rates_of_exchange?page[size]=400&sort=-record_date',
  frankfurterLatest: 'https://api.frankfurter.dev/v1/latest',
  bundesbankBbex3: 'https://api.statistiken.bundesbank.de/rest/data/BBEX3',
  snbDevkum: 'https://data.snb.ch/api/cube/devkum/data/csv/en',
  worldBankBase: 'https://api.worldbank.org/v2'
});

export const TREASURY_DESC_TO_ISO = Object.freeze({
  'Afghanistan-Afghani': 'AFN',
  'Albania-Lek': 'ALL',
  'Algeria-Dinar': 'DZD',
  'Angola-Kwanza': 'AOA',
  'Antigua & Barbuda-East Caribbean Dollar': 'XCD',
  'Argentina-Peso': 'ARS',
  'Armenia-Dram': 'AMD',
  'Australia-Dollar': 'AUD',
  'Austria-Euro': 'EUR',
  'Azerbaijan-Manat': 'AZN',
  'Bahamas-Dollar': 'BSD',
  'Bahrain-Dinar': 'BHD',
  'Bangladesh-Taka': 'BDT',
  'Barbados-Dollar': 'BBD',
  'Belarus-New Ruble': 'BYN',
  'Belgium-Euro': 'EUR',
  'Belize-Dollar': 'BZD',
  'Benin-Cfa Franc': 'XOF',
  'Bermuda-Dollar': 'BMD',
  'Bolivia-Boliviano': 'BOB',
  'Bosnia-Marka': 'BAM',
  'Botswana-Pula': 'BWP',
  'Brazil-Real': 'BRL',
  'Brunei-Dollar': 'BND',
  'Bulgaria-Lev New': 'BGN',
  'Burkina Faso-Cfa Franc': 'XOF',
  'Burma-Kyat': 'MMK',
  'Burundi-Franc': 'BIF',
  'Cambodia-Riel': 'KHR',
  'Cameroon-Cfa Franc': 'XAF',
  'Canada-Dollar': 'CAD',
  'Cape Verde-Escudo': 'CVE',
  'Cayman Islands-Dollar': 'KYD',
  'Central African Republic-Cfa Franc': 'XAF',
  'Chad-Cfa Franc': 'XAF',
  'Chile-Peso': 'CLP',
  'China-Renminbi': 'CNY',
  'Colombia-Peso': 'COP',
  'Comoros-Franc': 'KMF',
  'Congo-Cfa Franc': 'XAF',
  'Costa Rica-Colon': 'CRC',
  "Cote D'Ivoire-Cfa Franc": 'XOF',
  'Croatia-Euro': 'EUR',
  'Croatia-Kuna': 'HRK',
  'Cross Border-Euro': 'EUR',
  'Cuba-Chavito': 'CUC',
  'Cuba-Peso': 'CUP',
  'Curacao-Caribbean Guilder': 'XCG',
  'Cyprus-Euro': 'EUR',
  'Czech Republic-Koruna': 'CZK',
  'Democratic Republic Of Congo-Congolese Franc': 'CDF',
  'Denmark-Krone': 'DKK',
  'Djibouti-Franc': 'DJF',
  'Dominican Republic-Peso': 'DOP',
  'Ecuador-Dolares': 'USD',
  'Egypt-Pound': 'EGP',
  'El Salvador-Dollar': 'USD',
  'Equatorial Guinea-Cfa Franc': 'XAF',
  'Eritrea-Nakfa': 'ERN',
  'Estonia-Euro': 'EUR',
  'Eswatini-Lilangeni': 'SZL',
  'Ethiopia-Birr': 'ETB',
  'Euro Zone-Euro': 'EUR',
  'Fiji-Dollar': 'FJD',
  'Finland-Euro': 'EUR',
  'France-Euro': 'EUR',
  'Gabon-Cfa Franc': 'XAF',
  'Gambia-Dalasi': 'GMD',
  'Georgia-Lari': 'GEL',
  'Germany-Euro': 'EUR',
  'Ghana-Cedi': 'GHS',
  'Greece-Euro': 'EUR',
  'Grenada-East Caribbean Dollar': 'XCD',
  'Guatemala-Quetzal': 'GTQ',
  'Guinea Bissau-Cfa Franc': 'XOF',
  'Guinea-Franc': 'GNF',
  'Guyana-Dollar': 'GYD',
  'Haiti-Gourde': 'HTG',
  'Honduras-Lempira': 'HNL',
  'Hong Kong-Dollar': 'HKD',
  'Hungary-Forint': 'HUF',
  'Iceland-Krona': 'ISK',
  'India-Rupee': 'INR',
  'Indonesia-Rupiah': 'IDR',
  'Iran-Rial': 'IRR',
  'Iraq-Dinar': 'IQD',
  'Ireland-Euro': 'EUR',
  'Israel-Shekel': 'ILS',
  'Italy-Euro': 'EUR',
  'Jamaica-Dollar': 'JMD',
  'Japan-Yen': 'JPY',
  'Jordan-Dinar': 'JOD',
  'Kazakhstan-Tenge': 'KZT',
  'Kenya-Shilling': 'KES',
  'Korea-Won': 'KRW',
  'Kosovo-Euro': 'EUR',
  'Kuwait-Dinar': 'KWD',
  'Kyrgyzstan-Som': 'KGS',
  'Laos-Kip': 'LAK',
  'Latvia-Euro': 'EUR',
  'Lebanon-Pound': 'LBP',
  'Lesotho-Maloti': 'LSL',
  'Liberia-Dollar': 'LRD',
  'Libya-Dinar': 'LYD',
  'Lithuania-Euro': 'EUR',
  'Luxembourg-Euro': 'EUR',
  'Madagascar-Ariary': 'MGA',
  'Malawi-Kwacha': 'MWK',
  'Malaysia-Ringgit': 'MYR',
  'Maldives-Rufiyaa': 'MVR',
  'Mali-Cfa Franc': 'XOF',
  'Malta-Euro': 'EUR',
  'Marshall Islands-U.S. Dollar': 'USD',
  'Mauritania-Ouguiya': 'MRU',
  'Mauritius-Rupee': 'MUR',
  'Mexico-Peso': 'MXN',
  'Micronesia-U.S. Dollar': 'USD',
  'Moldova-Leu': 'MDL',
  'Mongolia-Tugrik': 'MNT',
  'Montenegro-Euro': 'EUR',
  'Morocco-Dirham': 'MAD',
  'Mozambique-Metical': 'MZN',
  'Myanmar-Kyat': 'MMK',
  'Namibia-Dollar': 'NAD',
  'Nepal-Rupee': 'NPR',
  'Netherlands Antilles-Guilder': 'ANG',
  'Netherlands-Euro': 'EUR',
  'New Zealand-Dollar': 'NZD',
  'Nicaragua-Cordoba': 'NIO',
  'Niger-Cfa Franc': 'XOF',
  'Nigeria-Naira': 'NGN',
  'Norway-Krone': 'NOK',
  'Oman-Rial': 'OMR',
  'Pakistan-Rupee': 'PKR',
  'Palau-Dollar': 'USD',
  'Panama-Balboa': 'PAB',
  'Panama-Dolares': 'USD',
  'Papua New Guinea-Kina': 'PGK',
  'Paraguay-Guarani': 'PYG',
  'Peru-Sol': 'PEN',
  'Philippines-Peso': 'PHP',
  'Poland-Zloty': 'PLN',
  'Portugal-Euro': 'EUR',
  'Qatar-Riyal': 'QAR',
  'Republic Of North Macedonia-Denar': 'MKD',
  'Romania-New Leu': 'RON',
  'Russia-Ruble': 'RUB',
  'Rwanda-Franc': 'RWF',
  'Sao Tome & Principe-New Dobras': 'STN',
  'Saudi Arabia-Riyal': 'SAR',
  'Senegal-Cfa Franc': 'XOF',
  'Serbia-Dinar': 'RSD',
  'Seychelles-Rupee': 'SCR',
  'Sierra Leone-Leone': 'SLE',
  'Sierra Leone-Old Leone': 'SLL',
  'Singapore-Dollar': 'SGD',
  'Slovakia-Euro': 'EUR',
  'Slovenia-Euro': 'EUR',
  'Solomon Islands-Dollar': 'SBD',
  'Somali-Shilling': 'SOS',
  'South Africa-Rand': 'ZAR',
  'South Sudan-Sudanese Pound': 'SSP',
  'Spain-Euro': 'EUR',
  'Sri Lanka-Rupee': 'LKR',
  'St. Lucia-East Caribbean Dollar': 'XCD',
  'Sudan-Pound': 'SDG',
  'Suriname-Dollar': 'SRD',
  'Sweden-Krona': 'SEK',
  'Switzerland-Franc': 'CHF',
  'Syria-Pound': 'SYP',
  'Taiwan-Dollar': 'TWD',
  'Tajikistan-Somoni': 'TJS',
  'Tanzania-Shilling': 'TZS',
  'Thailand-Baht': 'THB',
  'Timor-Leste-Dili': 'USD',
  'Togo-Cfa Franc': 'XOF',
  "Tonga-Pa'Anga": 'TOP',
  'Trinidad & Tobago-Dollar': 'TTD',
  'Tunisia-Dinar': 'TND',
  'Turkey-New Lira': 'TRY',
  'Turkmenistan-New Manat': 'TMT',
  'Uganda-Shilling': 'UGX',
  'Ukraine-Hryvnia': 'UAH',
  'United Arab Emirates-Dirham': 'AED',
  'United Kingdom-Pound': 'GBP',
  'Uruguay-Peso': 'UYU',
  'Uzbekistan-Som': 'UZS',
  'Vanuatu-Vatu': 'VUV',
  'Venezuela-Bolivar Soberano': 'VES',
  'Vietnam-Dong': 'VND',
  'Western Samoa-Tala': 'WST',
  'Yemen-Rial': 'YER',
  'Zambia-New Kwacha': 'ZMW',
  'Zimbabwe-Gold': 'ZWG',
  'Zimbabwe-Rtgs': 'ZWL'
});

/** True for the last day of March, June, September or December. */
export function isQuarterEnd(isoDate) {
  return /^\d{4}-(03-31|06-30|09-30|12-31)$/.test(isoDate);
}

function stepBackIso(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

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
 * Supports eurofxref-daily.xml, eurofxref-hist-90d.xml and eurofxref-hist.xml.
 */
export function parseEcbXml(xmlText) {
  if (typeof xmlText !== 'string' || !xmlText.includes('<Cube')) {
    throw new Error('Invalid ECB XML: missing <Cube> elements');
  }

  const rates = {};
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
    source: 'ecb-eurofxref',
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
 * Parse U.S. Treasury FiscalData "Treasury Reporting Rates of Exchange" JSON and normalize to EUR base.
 *
 * Only quarter-end records are used; amendments published between quarters cover a few currencies
 * and would otherwise look like a sparse quarter. The EUR/USD rate of a quarter is the ECB reference
 * rate of that day (or of the last business day up to 10 days before), otherwise the euro rate that
 * Treasury itself reports. A quarter without either is skipped.
 */
export function parseUsTreasuryJson(payload, { eurUsdByDate = {} } = {}) {
  const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
  if (!data || typeof data !== 'object' || !Array.isArray(data.data)) {
    throw new Error('Invalid US Treasury FiscalData JSON payload');
  }
  const byQuarter = {};
  for (const row of data.data) {
    const desc = String(row?.country_currency_desc || '').trim();
    const qDate = String(row?.record_date || '').trim();
    const rateText = String(row?.exchange_rate ?? '').trim();
    const rateUsd = /^\d+(\.\d+)?$/.test(rateText) ? Number(rateText) : NaN;
    if (!desc || !isQuarterEnd(qDate) || !Number.isFinite(rateUsd) || rateUsd <= 0) {
      continue;
    }
    const iso = TREASURY_DESC_TO_ISO[desc];
    if (!iso) continue;
    if (!byQuarter[qDate]) byQuarter[qDate] = { rawEurPerUsd: null, usdMap: {} };
    if (desc === 'Euro Zone-Euro') byQuarter[qDate].rawEurPerUsd = rateUsd;
    if (iso !== 'EUR' && iso !== 'USD' && byQuarter[qDate].usdMap[iso] === undefined) {
      byQuarter[qDate].usdMap[iso] = rateText;
    }
  }

  const rates = {};
  for (const [qDate, bucket] of Object.entries(byQuarter)) {
    let eurUsd = null;
    for (let back = 0; back <= 10; back++) {
      const cand = stepBackIso(qDate, back);
      if (eurUsdByDate[cand] > 0) {
        eurUsd = eurUsdByDate[cand];
        break;
      }
    }
    if (!eurUsd && bucket.rawEurPerUsd > 0) {
      eurUsd = Number((1 / bucket.rawEurPerUsd).toFixed(6));
    }
    if (!eurUsd) continue;
    // Exact product, so that dividing by the EUR/USD rate again returns the published USD rate.
    const eurUsdText = String(eurUsd);
    const eurMap = { USD: eurUsd };
    for (const [ccy, usdToCcy] of Object.entries(bucket.usdMap)) {
      eurMap[ccy] = Number(multiplyDecimals(eurUsdText, usdToCcy));
    }
    rates[qDate] = eurMap;
  }

  const dates = Object.keys(rates).sort();
  if (dates.length === 0) {
    throw new Error('US Treasury FiscalData JSON contains no mappable exchange rates');
  }

  return {
    baseCurrency: 'EUR',
    source: 'us-treasury-fiscaldata',
    dates,
    rates
  };
}

/**
 * Normalize Deutsche Bundesbank SDMX-JSON or SDMX-ML XML exchange rate payloads.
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
    if (!seriesObj || typeof seriesObj !== 'object') continue;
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
 * Parse World Bank Open Indicators v2 JSON response.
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
    if (/^\d{4}$/.test(year) && row.value !== null && row.value !== undefined && typeof row.value !== 'boolean' && String(row.value).trim() !== '') {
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
 * Parse a World Bank v2 response that covers many economies (country/all) into
 * { ISO2: { year: value } }. Values keep the precision of the source.
 */
export function parseWorldBankSeries(payload) {
  const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
  if (!Array.isArray(data) || data.length < 2 || !Array.isArray(data[1])) {
    throw new Error('Invalid World Bank v2 response: expected [metadata, records] array');
  }
  if (Number(data[0]?.pages) > 1) {
    throw new Error('World Bank v2 response is paginated: request a larger per_page');
  }
  const byEconomy = {};
  for (const row of data[1]) {
    const iso2 = String(row?.country?.id || '').toUpperCase();
    const year = String(row?.date || '');
    if (!iso2 || !/^\d{4}$/.test(year) || row.value === null || row.value === undefined || typeof row.value === 'boolean' || String(row.value).trim() === '') continue;
    const num = Number(row.value);
    if (!Number.isFinite(num)) continue;
    (byEconomy[iso2] ||= {})[year] = num;
  }
  return byEconomy;
}

export const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
export const MAX_REDIRECTS = 3;

/** Read a response body as UTF-8 text and stop as soon as it exceeds the byte limit. */
async function readBoundedText(response, maxBytes, host) {
  const tooLarge = () => new Error(`Upstream response from ${host} exceeds ${maxBytes} bytes`);
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel?.().catch(() => {});
    throw tooLarge();
  }
  if (typeof response.body?.getReader !== 'function') {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) throw tooLarge();
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
  return new TextDecoder('utf-8').decode(Buffer.concat(chunks));
}

/** Follow redirects manually so that every hop is checked against the allowlist. */
async function fetchAllowlisted(startUrl, fetchImpl, init) {
  let check = isAllowedSourceUrl(startUrl);
  for (let hop = 0; ; hop++) {
    if (!check.allowed) throw new Error(`Blocked source URL: ${check.reason}`);
    const response = await fetchImpl(check.url, { ...init, redirect: 'manual' });
    const location =
      response.status >= 300 && response.status < 400 ? response.headers?.get?.('location') : null;
    if (!location) return { response, host: check.host };
    await response.body?.cancel?.().catch(() => {});
    if (hop >= MAX_REDIRECTS) throw new Error(`Too many redirects from ${check.host}`);
    check = isAllowedSourceUrl(new URL(location, check.url).toString());
  }
}

/**
 * Perform an allowlisted HTTPS GET request returning response text.
 * Redirects stay inside the allowlist and the response size is limited.
 */
export async function fetchAllowedText(
  url,
  { fetchImpl = globalThis.fetch, timeoutMs = 15000, retries = 1, maxBytes = MAX_RESPONSE_BYTES } = {}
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
      const { response, host } = await fetchAllowlisted(check.url, fetchImpl, {
        method: 'GET',
        headers: {
          'user-agent': 'open-fx-macro/3.0.0 (+https://github.com/Shadojus/open-fx-macro)',
          accept: 'application/json, application/xml, text/xml, text/csv, */*'
        },
        signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
      });
      if (!response.ok) {
        throw new Error(`Upstream HTTP ${response.status} from ${host}`);
      }
      return await readBoundedText(response, maxBytes, host);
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

/** Full ECB history since 1999 (about 8 MB). */
export async function fetchEcbHist(options = {}) {
  const xml = await fetchAllowedText(OFFICIAL_URLS.ecbHist, options);
  return parseEcbXml(xml);
}

/**
 * Latest Treasury quarters, or with `since` (YYYY-MM-DD) every quarter from that date on.
 */
export async function fetchUsTreasuryRates(options = {}) {
  let url = options.url || OFFICIAL_URLS.usTreasuryRates;
  if (!options.url && options.since) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(options.since)) throw new Error(`Invalid since date: ${options.since}`);
    url = `${url.split('?')[0]}?filter=record_date:gte:${options.since}&page[size]=10000&sort=-record_date`;
  }
  const text = await fetchAllowedText(url, options);
  return parseUsTreasuryJson(text, { eurUsdByDate: options.eurUsdByDate || {} });
}

export async function fetchFrankfurter(date = 'latest', options = {}) {
  const path = date === 'latest' ? 'latest' : encodeURIComponent(date);
  const text = await fetchAllowedText(`https://api.frankfurter.dev/v1/${path}`, options);
  return parseFrankfurterJson(text);
}

/** One indicator for every economy and aggregate in a range of years. */
export async function fetchWorldBankSeries(indicator, { startYear = 1995, endYear, ...options } = {}) {
  const cleanInd = String(indicator || '').trim();
  if (!/^[A-Z0-9._-]+$/i.test(cleanInd)) {
    throw new Error(`Invalid World Bank indicator code: ${indicator}`);
  }
  const last = endYear ?? new Date().getUTCFullYear();
  if (!Number.isInteger(startYear) || !Number.isInteger(last) || startYear > last) {
    throw new Error(`Invalid year range: ${startYear}-${last}`);
  }
  const url = `${OFFICIAL_URLS.worldBankBase}/country/all/indicator/${cleanInd}?format=json&date=${startYear}:${last}&per_page=20000`;
  return parseWorldBankSeries(await fetchAllowedText(url, options));
}

/** Economies of the World Bank with region; aggregates have the region "Aggregates". */
export async function fetchWorldBankEconomies(options = {}) {
  const text = await fetchAllowedText(`${OFFICIAL_URLS.worldBankBase}/country?format=json&per_page=400`, options);
  const data = JSON.parse(text);
  if (!Array.isArray(data) || !Array.isArray(data[1])) {
    throw new Error('Invalid World Bank v2 country list');
  }
  return data[1].map((c) => ({
    iso2: String(c.iso2Code || '').toUpperCase(),
    iso3: String(c.id || '').toUpperCase(),
    name: String(c.name || '').trim(),
    region: String(c.region?.value || '').trim(),
    aggregate: String(c.region?.value || '').trim() === 'Aggregates'
  }));
}

export async function fetchWorldBankIndicator(iso, indicator = 'FP.CPI.TOTL.ZG', options = {}) {
  const cleanIso = String(iso || '').trim().toUpperCase();
  const cleanInd = String(indicator || '').trim();
  if (!/^[A-Z0-9]{2,3}$/.test(cleanIso)) {
    throw new Error(`Invalid ISO country code: ${iso}`);
  }
  if (!/^[A-Z0-9._-]+$/i.test(cleanInd)) {
    throw new Error(`Invalid World Bank indicator code: ${indicator}`);
  }
  const url = `${OFFICIAL_URLS.worldBankBase}/country/${cleanIso}/indicator/${cleanInd}?format=json&per_page=100`;
  const text = await fetchAllowedText(url, options);
  return parseWorldBankIndicator(text);
}
