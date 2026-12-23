export type RoundingMode = 'half-even' | 'half-up' | 'floor' | 'ceil';

export interface CurrencyInfo {
  code: string;
  name: string;
  nameDe?: string;
  symbol: string;
  minorUnit: number;
  ecbReference: boolean;
  treasuryHistory?: boolean;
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
  isLive?: boolean;
  fallback?: boolean;
}

export interface ConvertOptions {
  date?: string;
  decimals?: number;
  roundingMode?: RoundingMode;
  maxFallbackDays?: number;
  live?: boolean;
  fetchImpl?: typeof fetch;
}

export interface ConversionResult extends Omit<ResolvedRate, 'inverseRate'> {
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
}

export interface RatesTableResult {
  base: string;
  requestedDate: string;
  effectiveRateDate: string;
  fallbackDays: number;
  source: string;
  count: number;
  rates: Record<string, number>;
  isLive?: boolean;
  fallback?: boolean;
}

export interface RateSeriesOptions {
  startDate?: string;
  endDate?: string;
  live?: boolean;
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
  currency: string;
  latestYear: number;
  gdpUsd: number;
  gdpPerCapitaUsd: number;
  population: number;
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
  currency: string;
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
export function parseOpenErJson(payload: string | Record<string, unknown>): ParsedFxFeed;
export function parseUsTreasuryJson(payload: string | Record<string, unknown>, options?: { eurUsdByDate?: Record<string, number> }): ParsedFxFeed;
export function parseBundesbankSdmx(payload: string | Record<string, unknown>, currencyHint?: string | null): ParsedFxFeed;
export function parseSnbRates(csvText: string): ParsedFxFeed;
export function parseWorldBankIndicator(payload: string | unknown[]): ParsedWorldBankIndicator;
export function fetchAllowedText(url: string, options?: { fetchImpl?: typeof fetch; timeoutMs?: number; retries?: number; maxBytes?: number }): Promise<string>;
export function fetchEcbDaily(options?: { fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<ParsedFxFeed>;
export function fetchEcbHist90d(options?: { fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<ParsedFxFeed>;
export function fetchOpenErLatest(options?: { fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<ParsedFxFeed>;
export function fetchUsTreasuryRates(options?: { fetchImpl?: typeof fetch; timeoutMs?: number; url?: string; eurUsdByDate?: Record<string, number> }): Promise<ParsedFxFeed>;
export function fetchFrankfurter(date?: string, options?: { fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<ParsedFxFeed>;
export function fetchWorldBankIndicator(iso: string, indicator?: string, options?: { fetchImpl?: typeof fetch; timeoutMs?: number }): Promise<ParsedFxFeed>;

export function roundDecimal(value: number | string, decimals?: number, roundingMode?: RoundingMode): number;
export function clearLiveCache(): void;
export function createFxEngine(dataset: Record<string, unknown>, sourcesManifest?: Record<string, unknown>): {
  resolveRate: typeof resolveRate;
  convert: typeof convert;
  getRates: typeof getRates;
  rateSeries: typeof rateSeries;
  macroSnapshot: typeof macroSnapshot;
  inflationAdjust: typeof inflationAdjust;
  listCurrencies: typeof listCurrencies;
  listCountries: typeof listCountries;
  listSources: typeof listSources;
  getDatasetMeta: typeof getDatasetMeta;
  roundDecimal: typeof roundDecimal;
};

export function resolveRate(from: string, to: string, options?: ResolveRateOptions): ResolvedRate;
export function convert(amount: number, from: string, to: string, options?: ConvertOptions): ConversionResult;
export function getRates(options?: RatesTableOptions): RatesTableResult;
export function rateSeries(from: string, to: string, options?: RateSeriesOptions): RateSeriesResult;
export function macroSnapshot(countryQuery: string): MacroSnapshot;
export function inflationAdjust(amount: number, countryQuery: string, fromYear: number, toYear: number, options?: InflationAdjustOptions): InflationAdjustResult;
export function listCurrencies(): CurrencyInfo[];
export function listCountries(): Array<Omit<MacroSnapshot, 'cpiInflationAnnual' | 'source' | 'license'>>;
export function listSources(): Record<string, unknown>;
export function getDatasetMeta(): {
  schemaVersion: string;
  generatedAt: string;
  baseCurrency: string;
  source: string;
  spotSource: string;
  treasurySource: string;
  macroSource: string;
  earliestDate: string;
  latestDate: string;
  businessDays: number;
  treasuryQuarters: number;
  currencyCount: number;
  countryCount: number;
};
