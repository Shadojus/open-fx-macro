export type RoundingMode = 'half-even' | 'half-up' | 'floor' | 'ceil';

export interface CurrencyInfo {
  code: string;
  name: string;
  nameDe?: string;
  symbol: string;
  minorUnit: number;
  ecbReference: boolean;
  treasuryHistory?: boolean;
  /** Anchor currency of a statutory peg; the rate is derived from the anchor when none is published. */
  peggedTo?: string;
  /** Id of an entry in the sources manifest. */
  source: string;
}

export interface ResolveRateOptions {
  date?: string;
  maxFallbackDays?: number;
  rateDecimals?: number;
  roundingMode?: RoundingMode;
  live?: boolean;
  fetchImpl?: typeof fetch;
}

export interface ResolvedRate {
  from: string;
  to: string;
  rate: number;
  inverseRate: number;
  requestedDate: string;
  effectiveRateDate: string;
  fallbackDays: number;
  source: string;
  triangulatedVia: string | null;
  /** Currencies of this pair whose rate was derived from a statutory peg. */
  pegged: string[];
  isLive?: boolean;
  fallback?: boolean;
}

export interface ConvertOptions {
  date?: string;
  decimals?: number;
  rateDecimals?: number;
  roundingMode?: RoundingMode;
  maxFallbackDays?: number;
  live?: boolean;
  fetchImpl?: typeof fetch;
}

export interface ConversionResult extends ResolvedRate {
  amount: number;
  converted: number;
  decimals: number;
  roundingMode: RoundingMode;
}

export interface RatesTableOptions {
  base?: string;
  date?: string;
  symbols?: string | string[];
  maxFallbackDays?: number;
  live?: boolean;
  fetchImpl?: typeof fetch;
}

export interface RatesTableResult {
  base: string;
  requestedDate: string;
  effectiveRateDate: string;
  fallbackDays: number;
  source: string;
  count: number;
  rates: Record<string, number>;
  /** Effective date of every rate that is not from effectiveRateDate (quarterly currencies). */
  rateDates: Record<string, string>;
  isLive?: boolean;
  fallback?: boolean;
}

export interface RateSeriesOptions {
  startDate?: string;
  endDate?: string;
  live?: boolean;
  fetchImpl?: typeof fetch;
}

export interface RateSeriesPoint {
  date: string;
  rate: number;
}

export interface RateSeriesResult {
  from: string;
  to: string;
  startDate: string;
  endDate: string;
  interval: 'business-day' | 'quarter-end';
  count: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  first: number | null;
  last: number | null;
  changePct: number | null;
  source: string;
  points: RateSeriesPoint[];
  isLive?: boolean;
  fallback?: boolean;
}

export interface MacroSnapshot {
  iso2: string;
  iso3: string;
  name: string;
  nameDe?: string;
  region: string;
  /** True for World Bank country groups such as "World" or "Euro area". */
  aggregate: boolean;
  /** null for aggregates without a common currency. */
  currency: string | null;
  /** Latest year with a CPI value. */
  latestYear: number;
  /** Latest published value and its year; null where the World Bank publishes none. */
  gdpUsd: number | null;
  gdpPerCapitaUsd: number | null;
  gdpYear: number | null;
  population: number | null;
  populationYear: number | null;
  cpiInflationAnnual: Record<string, number>;
  latestCpiPct: number | null;
  source: string;
  license: string;
}

export interface InflationAdjustOptions {
  decimals?: number;
  roundingMode?: RoundingMode;
}

export interface InflationAdjustResult {
  amount: number;
  country: string;
  countryIso3: string;
  countryName: string;
  currency: string | null;
  fromYear: number;
  toYear: number;
  adjustedAmount: number;
  cumulativeInflationPct: number;
  multiplier: number;
  annualRates: Record<string, number>;
  source: string;
  license: string;
}

export interface ParsedFxFeed {
  baseCurrency: string;
  source: string;
  dates: string[];
  rates: Record<string, Record<string, number>>;
}

export interface ParsedWorldBankIndicator {
  indicator: string | null;
  indicatorName: string | null;
  countryIso2: string | null;
  countryIso3: string | null;
  countryName: string | null;
  values: Record<string, number>;
  source: string;
  license: string;
}

export interface AllowedUrlCheck {
  allowed: boolean;
  url: string | null;
  host?: string;
  reason: string | null;
}

export const ALLOWLISTED_HOSTS: ReadonlySet<string>;
export const OFFICIAL_URLS: Readonly<Record<string, string>>;
export const TREASURY_DESC_TO_ISO: Readonly<Record<string, string>>;

export function isAllowedSourceUrl(rawUrl: string): AllowedUrlCheck;
export function parseEcbXml(xmlText: string): ParsedFxFeed;
export function parseFrankfurterJson(payload: string | Record<string, unknown>): ParsedFxFeed;
export function parseUsTreasuryJson(payload: string | Record<string, unknown>, options?: { eurUsdByDate?: Record<string, number> }): ParsedFxFeed;
export function parseBundesbankSdmx(payload: string | Record<string, unknown>, currencyHint?: string | null): ParsedFxFeed;
export function parseSnbRates(csvText: string, options?: { d0?: 'M0' | 'M1' }): ParsedFxFeed & { d0: string };
export function parseWorldBankIndicator(payload: string | unknown[]): ParsedWorldBankIndicator;
export function fetchAllowedText(url: string, options?: { fetchImpl?: typeof fetch; timeoutMs?: number; retries?: number; maxBytes?: number }): Promise<string>;
export function fetchEcbDaily(options?: { fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<ParsedFxFeed>;
export function fetchEcbHist90d(options?: { fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<ParsedFxFeed>;
export function fetchEcbHist(options?: { fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<ParsedFxFeed>;
export function fetchUsTreasuryRates(options?: { fetchImpl?: typeof fetch; timeoutMs?: number; url?: string; since?: string; eurUsdByDate?: Record<string, number> }): Promise<ParsedFxFeed>;
export function fetchFrankfurter(date?: string, options?: { fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<ParsedFxFeed>;
export function fetchWorldBankIndicator(iso: string, indicator?: string, options?: { fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<ParsedWorldBankIndicator>;
export function parseWorldBankSeries(payload: string | unknown[]): Record<string, Record<string, number>>;
export function fetchWorldBankSeries(indicator: string, options?: { startYear?: number; endYear?: number; fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<Record<string, Record<string, number>>>;
export function fetchWorldBankEconomies(options?: { fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<Array<{ iso2: string; iso3: string; name: string; region: string; aggregate: boolean }>>;
export function isQuarterEnd(isoDate: string): boolean;

export function roundDecimal(value: number | string, decimals?: number, roundingMode?: RoundingMode): number;
export const STATUTORY_ANCHOR_PEGS: Readonly<Record<string, { anchor: string; mult: string }>>;
export const MAX_QUARTERLY_AGE_DAYS: number;
export const LIVE_CACHE_TTL_MS: number;
export const LIVE_FAILURE_TTL_MS: number;

export interface DatasetMeta {
  schemaVersion: string;
  generatedAt: string;
  baseCurrency: string;
  source: string;
  treasurySource: string;
  macroSource: string;
  earliestDate: string;
  latestDate: string;
  businessDays: number;
  earliestQuarter: string | null;
  latestQuarter: string | null;
  treasuryQuarters: number;
  currencyCount: number;
  /** Currencies with a rate per business day: ECB reference currencies and currencies pegged to one. */
  dailyCurrencyCount: number;
  countryCount: number;
  aggregateCount: number;
  /** countryCount + aggregateCount */
  economyCount: number;
}

export type CountryListEntry = Omit<MacroSnapshot, 'cpiInflationAnnual' | 'source' | 'license'>;

/** Synchronous engine over one dataset; `live` is ignored here. */
export interface FxEngine {
  resolveRate(from: string, to: string, options?: ResolveRateOptions): ResolvedRate;
  convert(amount: number, from: string, to: string, options?: ConvertOptions): ConversionResult;
  getRates(options?: RatesTableOptions): RatesTableResult;
  rateSeries(from: string, to: string, options?: RateSeriesOptions): RateSeriesResult;
  macroSnapshot(countryQuery: string): MacroSnapshot;
  inflationAdjust(amount: number, countryQuery: string, fromYear: number, toYear: number, options?: InflationAdjustOptions): InflationAdjustResult;
  listCurrencies(): CurrencyInfo[];
  listCountries(): CountryListEntry[];
  listSources(): Record<string, unknown>;
  getDatasetMeta(): DatasetMeta;
  roundDecimal: typeof roundDecimal;
}

export function clearLiveCache(): void;
export function createFxEngine(dataset: Record<string, unknown>, sourcesManifest?: Record<string, unknown>): FxEngine;
export function resolveLiveEngine(options?: { fetchImpl?: typeof fetch; timeoutMs?: number; retries?: number }): Promise<{ engine: FxEngine; isLive: boolean; fallback: boolean }>;

type Live = { live: true };

// With `live: true` the call refreshes from the network first and returns a Promise.
export function resolveRate(from: string, to: string, options: ResolveRateOptions & Live): Promise<ResolvedRate>;
export function resolveRate(from: string, to: string, options?: ResolveRateOptions): ResolvedRate;
export function convert(amount: number, from: string, to: string, options: ConvertOptions & Live): Promise<ConversionResult>;
export function convert(amount: number, from: string, to: string, options?: ConvertOptions): ConversionResult;
export function getRates(options: RatesTableOptions & Live): Promise<RatesTableResult>;
export function getRates(options?: RatesTableOptions): RatesTableResult;
export function rateSeries(from: string, to: string, options: RateSeriesOptions & Live): Promise<RateSeriesResult>;
export function rateSeries(from: string, to: string, options?: RateSeriesOptions): RateSeriesResult;
export function macroSnapshot(countryQuery: string): MacroSnapshot;
export function inflationAdjust(amount: number, countryQuery: string, fromYear: number, toYear: number, options?: InflationAdjustOptions): InflationAdjustResult;
export function listCurrencies(): CurrencyInfo[];
export function listCountries(): CountryListEntry[];
export function listSources(): Record<string, unknown>;
export function getDatasetMeta(): DatasetMeta;
