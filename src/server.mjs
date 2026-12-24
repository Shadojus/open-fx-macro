#!/usr/bin/env node
/**
 * Zero-dependency HTTP REST server for @shadojus/open-fx-macro.
 * Features: OpenAPI 3.1.0, ETag 304 Not Modified, rate limiter (IPv6 grouped by /64), CORS.
 */

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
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
  getDatasetMeta
} from './index.mjs';

const PACKAGE_VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

/**
 * Normalize client IP address, grouping IPv6 addresses by their /64 prefix.
 */
export function normalizeClientIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return 'unknown';
  let ip = rawIp.trim();
  // Strip port if IPv4:port
  if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.slice(0, ip.lastIndexOf(':'));
  }
  // Strip IPv4-mapped IPv6 prefix ::ffff:
  if (ip.toLowerCase().startsWith('::ffff:')) {
    const v4 = ip.slice(7);
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v4)) return v4;
  }
  // Remove IPv6 zone index (%eth0)
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx >= 0) ip = ip.slice(0, zoneIdx);

  if (!ip.includes(':')) {
    return ip;
  }

  // Expand IPv6 into 8 hextets and take the first 4 (/64 prefix)
  const halves = ip.toLowerCase().split('::');
  if (halves.length > 2) return ip.toLowerCase();
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return ip.toLowerCase();
  const full = [
    ...left,
    ...Array(Math.max(0, missing)).fill('0'),
    ...right
  ].map((h) => h.padStart(4, '0'));
  return `${full.slice(0, 4).join(':')}::/64`;
}

export class RateLimiter {
  constructor({ maxRequests = 120, windowMs = 60_000, maxBuckets = 10_000 } = {}) {
    this.maxRequests = maxRequests;
    this.maxBuckets = Math.max(1, maxBuckets);
    this.windowMs = windowMs;
    this.buckets = new Map();
  }

  check(rawIp, now = Date.now()) {
    const key = normalizeClientIp(rawIp);
    let bucket = this.buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      if (!bucket && this.buckets.size >= this.maxBuckets) this.makeRoom(now);
      bucket = { count: 0, resetAt: now + this.windowMs };
      this.buckets.delete(key); // re-insert so that the map stays ordered by window start
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;
    const remaining = Math.max(0, this.maxRequests - bucket.count);
    const allowed = bucket.count <= this.maxRequests;
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    return {
      key,
      allowed,
      limit: this.maxRequests,
      remaining,
      resetAt: Math.ceil(bucket.resetAt / 1000),
      retryAfterSec
    };
  }

  /** Keep the map bounded: windows are stored oldest first, so expired ones sit at the front. */
  makeRoom(now) {
    for (const [k, b] of this.buckets) {
      if (now < b.resetAt && this.buckets.size < this.maxBuckets) break;
      this.buckets.delete(k);
    }
  }
}

/**
 * Client address behind `hops` trusted reverse proxies: each proxy appends the address it saw,
 * so only the entry written by the outermost trusted proxy is reliable, never the leftmost one.
 */
export function clientIpFrom(req, trustProxy) {
  const direct = req.socket?.remoteAddress || 'unknown';
  const hops = trustProxy === true ? 1 : Number(trustProxy) || 0;
  const header = req.headers['x-forwarded-for'];
  if (hops < 1 || typeof header !== 'string') return direct;
  const chain = header.split(',').map((p) => p.trim()).filter(Boolean);
  return chain[Math.max(0, chain.length - hops)] || direct;
}

export function buildOpenApiSpec() {
  const meta = getDatasetMeta();
  return {
    openapi: '3.1.0',
    info: {
      title: 'open-fx-macro API',
      version: PACKAGE_VERSION,
      description:
        'Zero-dependency reference FX rates (ECB daily, U.S. Treasury quarterly), exact triangular converter with weekend/holiday backward resolution, and World Bank macro indicators (CC BY 4.0).',
      license: { name: 'MIT', url: 'https://opensource.org/licenses/MIT' }
    },
    servers: [{ url: '/' }],
    paths: {
      '/health': {
        get: {
          summary: 'Health and dataset metadata check',
          responses: { '200': { description: 'Service healthy' } }
        }
      },
      '/openapi.json': {
        get: {
          summary: 'OpenAPI 3.1.0 specification',
          responses: { '200': { description: 'OpenAPI JSON document' } }
        }
      },
      '/v1/rates': {
        get: {
          summary:
            'Reference rates for a base currency. With a date: ECB currencies of that business day. Without: all currencies, quarterly ones dated in rateDates',
          parameters: [
            { name: 'base', in: 'query', schema: { type: 'string', default: 'EUR' } },
            { name: 'date', in: 'query', schema: { type: 'string', format: 'date', example: meta.latestDate } },
            { name: 'symbols', in: 'query', schema: { type: 'string', example: 'USD,GBP,JPY' } },
            { name: 'live', in: 'query', schema: { type: 'boolean', default: false } }
          ],
          responses: {
            '200': { description: 'Reference rates table' },
            '304': { description: 'Not Modified (ETag match)' },
            '400': { description: 'Invalid parameter' }
          }
        }
      },
      '/v1/resolve': {
        get: {
          summary: 'Resolve official FX rate with EUR triangulation and weekend/holiday backward resolution',
          parameters: [
            { name: 'from', in: 'query', required: true, schema: { type: 'string', example: 'USD' } },
            { name: 'to', in: 'query', required: true, schema: { type: 'string', example: 'EUR' } },
            { name: 'date', in: 'query', schema: { type: 'string', format: 'date', example: meta.latestDate } },
            { name: 'live', in: 'query', schema: { type: 'boolean', default: false } }
          ],
          responses: {
            '200': { description: 'Resolved exchange rate with effectiveRateDate and fallbackDays' },
            '400': { description: 'Invalid parameters' }
          }
        }
      },
      '/v1/convert': {
        get: {
          summary: 'Audit-grade FX conversion with triangular EUR routing and weekend/holiday fallback',
          parameters: [
            { name: 'amount', in: 'query', required: true, schema: { type: 'number', example: 1000 } },
            { name: 'from', in: 'query', required: true, schema: { type: 'string', example: 'USD' } },
            { name: 'to', in: 'query', required: true, schema: { type: 'string', example: 'JPY' } },
            { name: 'date', in: 'query', schema: { type: 'string', format: 'date' } },
            { name: 'decimals', in: 'query', schema: { type: 'integer', default: 4, minimum: 0, maximum: 12 } },
            {
              name: 'roundingMode',
              in: 'query',
              schema: { type: 'string', enum: ['half-even', 'half-up', 'floor', 'ceil'], default: 'half-even' }
            },
            { name: 'live', in: 'query', schema: { type: 'boolean', default: false } }
          ],
          responses: {
            '200': { description: 'Converted monetary amount with provenance and fallback metadata' },
            '400': { description: 'Invalid conversion request' }
          }
        }
      },
      '/v1/series': {
        get: {
          summary: 'Historical rate series for a pair: business days for ECB pairs, quarter ends otherwise',
          parameters: [
            { name: 'from', in: 'query', required: true, schema: { type: 'string', example: 'EUR' } },
            { name: 'to', in: 'query', required: true, schema: { type: 'string', example: 'USD' } },
            { name: 'startDate', in: 'query', schema: { type: 'string', format: 'date' } },
            { name: 'endDate', in: 'query', schema: { type: 'string', format: 'date' } },
            { name: 'live', in: 'query', schema: { type: 'boolean', default: false } }
          ],
          responses: {
            '200': { description: 'Time-series points and summary statistics' },
            '400': { description: 'Invalid series parameters' }
          }
        }
      },
      '/v1/macro': {
        get: {
          summary: 'List all countries and World Bank aggregates with GDP, population, and latest CPI inflation',
          responses: {
            '200': { description: 'Sovereign macro countries list' }
          }
        }
      },
      '/v1/macro/{country}': {
        get: {
          summary: 'Sovereign macro snapshot (GDP, population, annual CPI inflation)',
          parameters: [
            { name: 'country', in: 'path', required: true, schema: { type: 'string', example: 'US' } }
          ],
          responses: {
            '200': { description: 'Sovereign macro snapshot' },
            '404': { description: 'Country not found' }
          }
        }
      },
      '/v1/macro/{country}/inflation': {
        get: {
          summary: 'Adjust an amount for sovereign CPI inflation between two years',
          parameters: [
            { name: 'country', in: 'path', required: true, schema: { type: 'string', example: 'US' } },
            { name: 'amount', in: 'query', required: true, schema: { type: 'number', example: 1000 } },
            { name: 'fromYear', in: 'query', required: true, schema: { type: 'integer', example: 2018 } },
            { name: 'toYear', in: 'query', required: true, schema: { type: 'integer', example: 2024 } },
            { name: 'decimals', in: 'query', schema: { type: 'integer', default: 2, minimum: 0, maximum: 12 } },
            {
              name: 'roundingMode',
              in: 'query',
              schema: { type: 'string', enum: ['half-even', 'half-up', 'floor', 'ceil'], default: 'half-even' }
            }
          ],
          responses: {
            '200': { description: 'Inflation-adjusted amount and compounding breakdown' },
            '400': { description: 'Invalid parameters' }
          }
        }
      },
      '/v1/currencies': {
        get: {
          summary: 'List all supported currencies and central-bank provenance',
          responses: { '200': { description: 'Currency catalog' } }
        }
      },
      '/v1/sources': {
        get: {
          summary: 'List official data sources, licenses, and HTTPS allowlist',
          responses: { '200': { description: 'Sources manifest' } }
        }
      }
    }
  };
}

/** Query value as a number; empty or non-numeric text is rejected instead of becoming 0 or NaN. */
function numberParam(q, name) {
  const raw = q.get(name);
  if (raw === null || raw.trim() === '' || !Number.isFinite(Number(raw))) {
    throw new RangeError(`Query parameter ${name} must be a number`);
  }
  return Number(raw);
}

function makeEtag(bodyBuf) {
  const hash = crypto.createHash('sha256').update(bodyBuf).digest('base64url').slice(0, 24);
  return `"${hash}"`;
}

function sendJson(req, res, statusCode, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload) + '\n', 'utf8');
  const etag = makeEtag(body);
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, HEAD, OPTIONS',
    'access-control-allow-headers': 'Content-Type, If-None-Match',
    'cache-control': 'public, max-age=300',
    etag,
    ...extraHeaders
  };

  const ifNoneMatch = req.headers['if-none-match'];
  if (statusCode === 200 && ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch === `W/${etag}`)) {
    res.writeHead(304, headers);
    res.end();
    return;
  }

  headers['content-length'] = String(body.length);
  res.writeHead(statusCode, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}

export function createServer({
  maxRequests = 120,
  windowMs = 60_000,
  trustProxy = false,
  fetchImpl
} = {}) {
  const limiter = new RateLimiter({ maxRequests, windowMs });
  const openApiSpec = buildOpenApiSpec();

  const server = http.createServer({ headersTimeout: 10_000, requestTimeout: 15_000 }, async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, HEAD, OPTIONS',
        'access-control-allow-headers': 'Content-Type, If-None-Match'
      });
      res.end();
      return;
    }

    const rl = limiter.check(clientIpFrom(req, trustProxy));
    const rlHeaders = {
      'x-ratelimit-limit': String(rl.limit),
      'x-ratelimit-remaining': String(rl.remaining),
      'x-ratelimit-reset': String(rl.resetAt)
    };

    if (!rl.allowed) {
      sendJson(
        req,
        res,
        429,
        { error: 'Too Many Requests', retryAfterSeconds: rl.retryAfterSec },
        { ...rlHeaders, 'retry-after': String(rl.retryAfterSec) }
      );
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(req, res, 405, { error: 'Method Not Allowed' }, rlHeaders);
      return;
    }

    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      sendJson(req, res, 400, { error: 'Malformed request URL' }, rlHeaders);
      return;
    }

    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const q = url.searchParams;

    try {
      if (pathname === '/health') {
        sendJson(req, res, 200, { status: 'ok', service: '@shadojus/open-fx-macro', meta: getDatasetMeta() }, rlHeaders);
        return;
      }

      if (pathname === '/openapi.json') {
        sendJson(req, res, 200, openApiSpec, rlHeaders);
        return;
      }

      if (pathname === '/v1/currencies') {
        const currencies = listCurrencies();
        sendJson(req, res, 200, { count: currencies.length, currencies }, rlHeaders);
        return;
      }

      if (pathname === '/v1/sources') {
        sendJson(req, res, 200, listSources(), rlHeaders);
        return;
      }

      const liveParam = q.get('live');
      const live = liveParam === '1' || liveParam === 'true';

      if (pathname === '/v1/rates') {
        const base = q.get('base') || 'EUR';
        const date = q.get('date') || undefined;
        const symbols = q.get('symbols') || undefined;
        const result = await getRates({ base, date, symbols, live, fetchImpl });
        sendJson(req, res, 200, result, rlHeaders);
        return;
      }

      if (pathname === '/v1/convert') {
        const amountStr = q.get('amount');
        const from = q.get('from');
        const to = q.get('to');
        if (amountStr === null || !from || !to) {
          sendJson(req, res, 400, { error: 'Missing required query parameters: amount, from, to' }, rlHeaders);
          return;
        }
        const amount = numberParam(q, 'amount');
        const date = q.get('date') || undefined;
        const decimals = q.has('decimals') ? numberParam(q, 'decimals') : 4;
        const roundingMode = q.get('roundingMode') || 'half-even';
        const result = await convert(amount, from, to, { date, decimals, roundingMode, live, fetchImpl });
        sendJson(req, res, 200, result, rlHeaders);
        return;
      }

      if (pathname === '/v1/series') {
        const from = q.get('from');
        const to = q.get('to');
        if (!from || !to) {
          sendJson(req, res, 400, { error: 'Missing required query parameters: from, to' }, rlHeaders);
          return;
        }
        const startDate = q.get('startDate') || undefined;
        const endDate = q.get('endDate') || undefined;
        const result = await rateSeries(from, to, { startDate, endDate, live, fetchImpl });
        sendJson(req, res, 200, result, rlHeaders);
        return;
      }

      if (pathname === '/v1/macro') {
        const countries = listCountries();
        sendJson(req, res, 200, { count: countries.length, countries }, rlHeaders);
        return;
      }

      const macroInflationMatch = /^\/v1\/macro\/([^/]+)\/inflation$/.exec(pathname);
      if (macroInflationMatch) {
        const country = decodeURIComponent(macroInflationMatch[1]);
        const amountStr = q.get('amount');
        const fromYear = q.get('fromYear');
        const toYear = q.get('toYear');
        if (amountStr === null || !fromYear || !toYear) {
          sendJson(req, res, 400, { error: 'Missing required query parameters: amount, fromYear, toYear' }, rlHeaders);
          return;
        }
        const decimals = q.has('decimals') ? numberParam(q, 'decimals') : 2;
        const roundingMode = q.get('roundingMode') || 'half-even';
        const result = inflationAdjust(
          numberParam(q, 'amount'),
          country,
          numberParam(q, 'fromYear'),
          numberParam(q, 'toYear'),
          { decimals, roundingMode }
        );
        sendJson(req, res, 200, result, rlHeaders);
        return;
      }

      const macroMatch = /^\/v1\/macro\/([^/]+)$/.exec(pathname);
      if (macroMatch) {
        const country = decodeURIComponent(macroMatch[1]);
        try {
          const snap = macroSnapshot(country);
          sendJson(req, res, 200, snap, rlHeaders);
        } catch (err) {
          sendJson(req, res, 404, { error: err.message }, rlHeaders);
        }
        return;
      }

      if (pathname === '/v1/resolve') {
        const from = q.get('from');
        const to = q.get('to');
        if (!from || !to) {
          sendJson(req, res, 400, { error: 'Missing required query parameters: from, to' }, rlHeaders);
          return;
        }
        const date = q.get('date') || undefined;
        const result = await resolveRate(from, to, { date, live, fetchImpl });
        sendJson(req, res, 200, result, rlHeaders);
        return;
      }

      sendJson(req, res, 404, { error: `Not Found: ${pathname}` }, rlHeaders);
    } catch (err) {
      if (err instanceof RangeError || err instanceof TypeError || err instanceof URIError) {
        sendJson(req, res, 400, { error: err.message }, rlHeaders);
        return;
      }
      console.error('open-fx-macro request failed:', err);
      sendJson(req, res, 500, { error: 'Internal Server Error' }, { ...rlHeaders, 'cache-control': 'no-store' });
    }
  });
  server.maxConnections = 512;
  server.keepAliveTimeout = 5_000;
  return server;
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
  const port = Number(process.env.PORT ?? 3080);
  const host = process.env.HOST || '127.0.0.1';
  const server = createServer();
  server.listen(port, host, () => {
    const addr = server.address();
    const boundPort = typeof addr === 'object' && addr ? addr.port : port;
    console.log(`open-fx-macro server listening on http://${host}:${boundPort}`);
  });
}
