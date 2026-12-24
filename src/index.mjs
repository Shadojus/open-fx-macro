import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import {
  ALLOWLISTED_HOSTS,
  OFFICIAL_URLS,
  TREASURY_DESC_TO_ISO,
  isAllowedSourceUrl,
  isQuarterEnd,
  parseEcbXml,
  parseFrankfurterJson,
  parseUsTreasuryJson,
  parseBundesbankSdmx,
  parseSnbRates,
  parseWorldBankIndicator,
  parseWorldBankSeries,
  fetchAllowedText,
  fetchEcbDaily,
  fetchEcbHist90d,
  fetchEcbHist,
  fetchUsTreasuryRates,
  fetchFrankfurter,
  fetchWorldBankIndicator,
  fetchWorldBankSeries,
  fetchWorldBankEconomies
} from './sources.mjs';

export {
  ALLOWLISTED_HOSTS,
  OFFICIAL_URLS,
  TREASURY_DESC_TO_ISO,
  isAllowedSourceUrl,
  isQuarterEnd,
  parseEcbXml,
  parseFrankfurterJson,
  parseUsTreasuryJson,
  parseBundesbankSdmx,
  parseSnbRates,
  parseWorldBankIndicator,
  parseWorldBankSeries,
  fetchAllowedText,
  fetchEcbDaily,
  fetchEcbHist90d,
  fetchEcbHist,
  fetchUsTreasuryRates,
  fetchFrankfurter,
  fetchWorldBankIndicator,
  fetchWorldBankSeries,
  fetchWorldBankEconomies
};
import {
  createFxEngine,
  roundDecimal,
  STATUTORY_ANCHOR_PEGS,
  MAX_QUARTERLY_AGE_DAYS,
  SOURCE_ECB
} from './engine.mjs';

export { createFxEngine, roundDecimal, STATUTORY_ANCHOR_PEGS, MAX_QUARTERLY_AGE_DAYS };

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
  const fetchOptions = {
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs ?? 15000,
    retries: options.retries ?? 1
  };
  try {
    let ecb;
    try {
      ecb = await fetchEcbHist90d(fetchOptions);
    } catch {
      ecb = await fetchEcbDaily(fetchOptions);
    }

    const mergedRates = { ...defaultSeed.rates };
    for (const [date, dayRates] of Object.entries(ecb.rates || {})) {
      mergedRates[date] = { ...(mergedRates[date] || {}), ...dayRates };
    }

    // Quarterly Treasury rates are an optional extra: a failure keeps the bundled quarters.
    const mergedTreasury = { ...(defaultSeed.treasuryQuarterlyRates || {}) };
    if (typeof options.fetchImpl !== 'function') {
      try {
        const treasury = await fetchUsTreasuryRates({
          timeoutMs: options.timeoutMs ?? 10000,
          retries: 1,
          eurUsdByDate: Object.fromEntries(
            Object.entries(mergedRates)
              .filter(([, m]) => m.USD > 0)
              .map(([d, m]) => [d, m.USD])
          )
        });
        for (const [q, qm] of Object.entries(treasury.rates || {})) {
          mergedTreasury[q] = { ...(mergedTreasury[q] || {}), ...qm };
        }
      } catch {
        /* keep bundled quarters */
      }
    }

    const liveDataset = {
      ...defaultSeed,
      source: SOURCE_ECB,
      rates: mergedRates,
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
