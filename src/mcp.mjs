#!/usr/bin/env node
/**
 * Zero-dependency Model Context Protocol (MCP) stdio JSON-RPC 2.0 server
 * for @shadojus/open-fx-macro.
 */

import fs from 'node:fs';
import readline from 'node:readline';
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

export const MCP_PROTOCOL_VERSION = '2024-11-05';
/** Revisions whose tool and resource messages this server speaks; the client's choice is echoed. */
export const MCP_SUPPORTED_VERSIONS = Object.freeze(['2024-11-05', '2025-03-26', '2025-06-18']);

export const MCP_TOOLS = [
  {
    name: 'resolve_fx_rate',
    description:
      'Resolve a reference FX rate through EUR. ECB currencies: daily, weekends and holidays resolve back to the last business day. Other currencies: U.S. Treasury quarter-end rate.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: '3-letter ISO source currency code (e.g. USD)' },
        to: { type: 'string', description: '3-letter ISO target currency code (e.g. JPY)' },
        date: { type: 'string', description: 'Optional ISO date YYYY-MM-DD (defaults to latest business day)' },
        live: { type: 'boolean', description: 'Optional: refresh from the ECB and U.S. Treasury feeds (10-minute cache, bundled data on failure)' }
      },
      required: ['from', 'to']
    }
  },
  {
    name: 'convert_currency',
    description:
      'Convert an amount between currencies using audit-grade BigInt decimal arithmetic and EUR triangulation.',
    inputSchema: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'Monetary amount to convert' },
        from: { type: 'string', description: 'Source currency code' },
        to: { type: 'string', description: 'Target currency code' },
        date: { type: 'string', description: 'Optional ISO date YYYY-MM-DD' },
        decimals: { type: 'integer', description: 'Decimal places (0-12, default 4)' },
        roundingMode: {
          type: 'string',
          enum: ['half-even', 'half-up', 'floor', 'ceil'],
          description: 'Rounding mode (default half-even)'
        },
        live: { type: 'boolean', description: 'Optional: refresh from the ECB and U.S. Treasury feeds (10-minute cache, bundled data on failure)' }
      },
      required: ['amount', 'from', 'to']
    }
  },
  {
    name: 'get_fx_rates',
    description:
      'Reference rates table for a base currency. With a date: ECB currencies of that day. Without: all currencies, quarterly ones dated in rateDates.',
    inputSchema: {
      type: 'object',
      properties: {
        base: { type: 'string', description: 'Base currency code (default EUR)' },
        date: { type: 'string', description: 'Optional ISO date YYYY-MM-DD' },
        symbols: { type: 'string', description: 'Optional comma-separated currency codes' },
        live: { type: 'boolean', description: 'Optional: refresh from the ECB and U.S. Treasury feeds (10-minute cache, bundled data on failure)' }
      }
    }
  },
  {
    name: 'get_fx_series',
    description: 'Retrieve historical FX rate series and summary statistics (min, max, mean, changePct) for a pair.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Source currency code' },
        to: { type: 'string', description: 'Target currency code' },
        startDate: { type: 'string', description: 'Optional start date YYYY-MM-DD' },
        endDate: { type: 'string', description: 'Optional end date YYYY-MM-DD' },
        live: { type: 'boolean', description: 'Optional: refresh from the ECB and U.S. Treasury feeds (10-minute cache, bundled data on failure)' }
      },
      required: ['from', 'to']
    }
  },
  {
    name: 'get_macro_snapshot',
    description: 'Retrieve sovereign macro indicators (GDP, GDP/capita, population, annual CPI inflation) for a country.',
    inputSchema: {
      type: 'object',
      properties: {
        country: { type: 'string', description: 'ISO2, ISO3, or country name (e.g. US, DEU, Japan)' }
      },
      required: ['country']
    }
  },
  {
    name: 'adjust_for_inflation',
    description: 'Compound or discount a monetary amount using World Bank sovereign annual CPI inflation rates.',
    inputSchema: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: 'Monetary amount' },
        country: { type: 'string', description: 'ISO2, ISO3, or country name' },
        fromYear: { type: 'integer', description: 'Origin year (e.g. 2018)' },
        toYear: { type: 'integer', description: 'Target year (e.g. 2024)' },
        decimals: { type: 'integer', description: 'Decimal places (default 2)' }
      },
      required: ['amount', 'country', 'fromYear', 'toYear']
    }
  },
  {
    name: 'list_currencies',
    description: 'List all supported currencies with their source and peg.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'list_countries',
    description: 'List all countries and World Bank aggregates with GDP, population and latest CPI inflation.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'list_sources',
    description: 'List the data sources (ECB, U.S. Treasury, World Bank) and their licenses.',
    inputSchema: { type: 'object', properties: {} }
  }
];

export const MCP_RESOURCES = [
  {
    uri: 'fxmacro://sources',
    name: 'Official Data Sources Manifest',
    mimeType: 'application/json'
  },
  {
    uri: 'fxmacro://meta',
    name: 'Dataset Coverage & Metadata',
    mimeType: 'application/json'
  }
];

function strictNumber(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return NaN;
}

function executeTool(name, args = {}) {
  const live = Boolean(args.live);
  switch (name) {
    case 'resolve_fx_rate':
      return resolveRate(args.from, args.to, { date: args.date, live });
    case 'convert_currency':
      return convert(strictNumber(args.amount), args.from, args.to, {
        date: args.date,
        decimals: args.decimals,
        roundingMode: args.roundingMode,
        live
      });
    case 'get_fx_rates':
      return getRates({ base: args.base, date: args.date, symbols: args.symbols, live });
    case 'get_fx_series':
      return rateSeries(args.from, args.to, { startDate: args.startDate, endDate: args.endDate, live });
    case 'get_macro_snapshot':
      return macroSnapshot(args.country);
    case 'adjust_for_inflation':
      return inflationAdjust(strictNumber(args.amount), args.country, strictNumber(args.fromYear), strictNumber(args.toYear), {
        decimals: args.decimals
      });
    case 'list_currencies':
      return listCurrencies();
    case 'list_countries':
      return listCountries();
    case 'list_sources':
      return listSources();
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export function handleMcpRequest(msg) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') {
    return {
      jsonrpc: '2.0',
      id: msg?.id ?? null,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' }
    };
  }

  const { id, method, params } = msg;

  // A message without an id is a notification and never gets a response
  if (id === undefined) {
    return null;
  }

  try {
    switch (method) {
      case 'initialize':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: MCP_SUPPORTED_VERSIONS.includes(params?.protocolVersion)
              ? params.protocolVersion
              : MCP_PROTOCOL_VERSION,
            capabilities: { tools: {}, resources: {} },
            serverInfo: { name: '@shadojus/open-fx-macro', version: PACKAGE_VERSION }
          }
        };
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
      case 'tools/call': {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        try {
          const result = executeTool(toolName, toolArgs);
          if (result && typeof result.then === 'function') {
            return result
              .then((resolved) => ({
                jsonrpc: '2.0',
                id,
                result: {
                  content: [{ type: 'text', text: JSON.stringify(resolved, null, 2) }],
                  isError: false
                }
              }))
              .catch((err) => ({
                jsonrpc: '2.0',
                id,
                result: {
                  content: [{ type: 'text', text: `Error: ${err.message}` }],
                  isError: true
                }
              }));
          }
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
              isError: false
            }
          };
        } catch (err) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: `Error: ${err.message}` }],
              isError: true
            }
          };
        }
      }
      case 'resources/list':
        return { jsonrpc: '2.0', id, result: { resources: MCP_RESOURCES } };
      case 'resources/read': {
        const uri = params?.uri;
        let payload;
        if (uri === 'fxmacro://sources') payload = listSources();
        else if (uri === 'fxmacro://meta') payload = getDatasetMeta();
        else {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: `Unknown resource URI: ${uri}` }
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(payload, null, 2) }]
          }
        };
      }
      default:
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` }
        };
    }
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err.message }
    };
  }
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

/** Serve newline-delimited JSON-RPC on stdin/stdout. */
export function startMcpStdio({ input = process.stdin, output = process.stdout } = {}) {
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let response;
    try {
      response = await handleMcpRequest(JSON.parse(trimmed));
    } catch {
      response = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } };
    }
    if (response !== null) {
      output.write(JSON.stringify(response) + '\n');
    }
  });
  return rl;
}

if (isMainModule(import.meta.url)) {
  startMcpStdio();
}
