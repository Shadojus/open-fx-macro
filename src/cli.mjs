#!/usr/bin/env node
/**
 * Zero-dependency CLI for @shadojus/open-fx-macro.
 */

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
import { createServer } from './server.mjs';

const BOOLEAN_FLAGS = new Set([
  'json',
  'live',
  'help',
  'mcp',
  'serve',
  'memory',
  'version'
]);

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h') {
      flags.help = true;
    } else if (arg === '-v') {
      flags.version = true;
    } else if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq >= 0) {
        const k = arg.slice(2, eq);
        const v = arg.slice(eq + 1);
        flags[k] = BOOLEAN_FLAGS.has(k) ? v !== 'false' && v !== '0' : v;
      } else {
        const key = arg.slice(2);
        if (BOOLEAN_FLAGS.has(key)) {
          flags[key] = true;
        } else {
          const next = argv[i + 1];
          if (next && !next.startsWith('--')) {
            flags[key] = next;
            i += 1;
          } else {
            flags[key] = true;
          }
        }
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

const HELP_TEXT = `open-fx-macro — Official Central-Bank Reference FX & Sovereign Macro CLI

Usage:
  open-fx-macro rates [--base EUR] [--date YYYY-MM-DD] [--symbols USD,GBP] [--live] [--json]
  open-fx-macro resolve <from> <to> [--date YYYY-MM-DD] [--live] [--json]
  open-fx-macro convert <amount> <from> <to> [--date YYYY-MM-DD] [--decimals 4] [--rounding half-even] [--live] [--json]
  open-fx-macro series <from> <to> [--start YYYY-MM-DD] [--end YYYY-MM-DD] [--live] [--json]
  open-fx-macro macro <country> [--json]
  open-fx-macro inflation <amount> <country> <fromYear> <toYear> [--decimals 2] [--json]
  open-fx-macro currencies [--json]
  open-fx-macro countries [--json]
  open-fx-macro sources [--json]
  open-fx-macro meta [--json]
  open-fx-macro serve [--port 8787]
`;

function formatCliOutput(cmd, data, asJson) {
  if (asJson) {
    return { exitCode: 0, output: JSON.stringify(data, null, 2) };
  }
  if (cmd === 'convert') {
    const fb =
      data.fallbackDays > 0
        ? ` (resolved back ${data.fallbackDays}d to ${data.effectiveRateDate})`
        : ` (${data.effectiveRateDate})`;
    return {
      exitCode: 0,
      output: `${data.amount} ${data.from} = ${data.converted} ${data.to} @ ${data.rate}${fb} [${data.source}]`
    };
  }
  if (cmd === 'resolve') {
    return {
      exitCode: 0,
      output: `1 ${data.from} = ${data.rate} ${data.to} (effective ${data.effectiveRateDate}, fallbackDays=${data.fallbackDays}, source=${data.source})`
    };
  }
  if (cmd === 'inflation') {
    return {
      exitCode: 0,
      output: `${data.amount} (${data.fromYear}) -> ${data.adjustedAmount} (${data.toYear}) in ${data.countryName} (${data.cumulativeInflationPct}% cumulative CPI)`
    };
  }
  return { exitCode: 0, output: JSON.stringify(data, null, 2) };
}

export function runCli(argv = process.argv.slice(2)) {
  const { positional, flags } = parseArgs(argv);
  const cmd = (flags.serve ? 'serve' : positional[0] || 'help').toLowerCase();
  const asJson = Boolean(flags.json);
  const live = Boolean(flags.live);

  if (cmd === 'help' || cmd === '-h' || flags.help) {
    return { exitCode: 0, output: HELP_TEXT };
  }

  if (cmd === 'serve') {
    const port = flags.port !== undefined ? Number(flags.port) : Number(process.env.PORT || 8787);
    const host = flags.host || process.env.HOST || '127.0.0.1';
    const server = createServer();
    server.listen(port, host, () => {
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      console.log(`open-fx-macro server listening on http://${host}:${boundPort}`);
    });
    return { exitCode: 0, output: `Listening on http://${host}:${port}`, server };
  }

  let data;
  switch (cmd) {
    case 'rates':
      data = getRates({
        base: flags.base || 'EUR',
        date: flags.date,
        symbols: flags.symbols,
        live
      });
      break;
    case 'resolve':
      if (!positional[1] || !positional[2]) {
        return { exitCode: 1, output: 'Usage: open-fx-macro resolve <from> <to> [--date YYYY-MM-DD]' };
      }
      data = resolveRate(positional[1], positional[2], { date: flags.date, live });
      break;
    case 'convert':
      if (!positional[1] || !positional[2] || !positional[3]) {
        return { exitCode: 1, output: 'Usage: open-fx-macro convert <amount> <from> <to> [--date YYYY-MM-DD]' };
      }
      data = convert(Number(positional[1]), positional[2], positional[3], {
        date: flags.date,
        decimals: flags.decimals !== undefined ? Number(flags.decimals) : 4,
        roundingMode: flags.rounding || 'half-even',
        live
      });
      break;
    case 'series':
      if (!positional[1] || !positional[2]) {
        return { exitCode: 1, output: 'Usage: open-fx-macro series <from> <to> [--start YYYY-MM-DD] [--end YYYY-MM-DD]' };
      }
      data = rateSeries(positional[1], positional[2], {
        startDate: flags.start,
        endDate: flags.end,
        live
      });
      break;
    case 'macro':
      if (!positional[1]) {
        return { exitCode: 1, output: 'Usage: open-fx-macro macro <country>' };
      }
      data = macroSnapshot(positional.slice(1).join(' '));
      break;
    case 'inflation':
      if (!positional[1] || !positional[2] || !positional[3] || !positional[4]) {
        return { exitCode: 1, output: 'Usage: open-fx-macro inflation <amount> <country> <fromYear> <toYear>' };
      }
      data = inflationAdjust(
        Number(positional[1]),
        positional[2],
        Number(positional[3]),
        Number(positional[4]),
        { decimals: flags.decimals !== undefined ? Number(flags.decimals) : 2 }
      );
      break;
    case 'currencies':
      data = listCurrencies();
      break;
    case 'countries':
      data = listCountries();
      break;
    case 'sources':
      data = listSources();
      break;
    case 'meta':
      data = getDatasetMeta();
      break;
    default:
      return { exitCode: 1, output: `Unknown command: ${cmd}\n\n${HELP_TEXT}` };
  }

  if (data && typeof data.then === 'function') {
    return data.then((resolvedData) => formatCliOutput(cmd, resolvedData, asJson));
  }

  return formatCliOutput(cmd, data, asJson);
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
  if (process.argv.includes('--mcp')) {
    await import('./mcp.mjs').then(({ handleMcpRequest }) => {
      import('node:readline').then(({ default: readline }) => {
        const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
        rl.on('line', async (line) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          try {
            const response = await handleMcpRequest(JSON.parse(trimmed));
            if (response !== null) process.stdout.write(JSON.stringify(response) + '\n');
          } catch {
            process.stdout.write(
              JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n'
            );
          }
        });
      });
    });
  } else {
    try {
      const res = await runCli(process.argv.slice(2));
      if (!res.server) {
        if (res.exitCode === 0) {
          console.log(res.output);
        } else {
          console.error(res.output);
          process.exitCode = res.exitCode;
        }
      }
    } catch (err) {
      console.error(`Error: ${err.message}`);
      process.exitCode = 1;
    }
  }
}
