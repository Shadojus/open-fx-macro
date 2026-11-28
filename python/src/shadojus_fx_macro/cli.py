from __future__ import annotations

"""Command-Line Interface (CLI) for shadojus-fx-macro.

Console script: open-fx-macro
Supports offline bundled seed data and optional --live ECB HTTPS refresh.
"""

import json
import sys
from decimal import Decimal
from typing import Any, Sequence

from shadojus_fx_macro.converter import (
    convert,
    get_default_engine,
    get_rates,
    inflation_adjust,
    list_countries,
    list_currencies,
    load_sources_manifest,
    macro_snapshot,
    rate_series,
    resolve_rate,
)

BOOLEAN_FLAGS = {"json", "live", "help", "version"}

HELP_TEXT = """open-fx-macro — Official Central-Bank Reference FX & Sovereign Macro CLI (Python)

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
"""


def _json_default(obj: Any) -> Any:
    if isinstance(obj, Decimal):
        return float(obj)
    raise TypeError(f"Object of type {type(obj).__name__} is not JSON serializable")


def parse_args(argv: Sequence[str]) -> tuple[list[str], dict[str, Any]]:
    positional: list[str] = []
    flags: dict[str, Any] = {}
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg in ("-h", "--help"):
            flags["help"] = True
        elif arg in ("-v", "--version"):
            flags["version"] = True
        elif arg.startswith("--"):
            if "=" in arg:
                k, v = arg[2:].split("=", 1)
                if k in BOOLEAN_FLAGS:
                    flags[k] = v.lower() not in ("false", "0")
                else:
                    flags[k] = v
            else:
                key = arg[2:]
                if key in BOOLEAN_FLAGS:
                    flags[key] = True
                elif i + 1 < len(argv) and not argv[i + 1].startswith("--"):
                    flags[key] = argv[i + 1]
                    i += 1
                else:
                    flags[key] = True
        else:
            positional.append(arg)
        i += 1
    return positional, flags


def main(argv: Sequence[str] | None = None) -> int:
    raw_argv = list(sys.argv[1:] if argv is None else argv)
    positional, flags = parse_args(raw_argv)

    if flags.get("version"):
        print("1.0.0")
        return 0

    cmd = (positional[0] if positional else "help").lower()
    if cmd in ("help", "-h") or flags.get("help"):
        print(HELP_TEXT.strip())
        return 0

    as_json = bool(flags.get("json"))
    live = bool(flags.get("live"))

    try:
        data: Any
        if cmd == "rates":
            data = get_rates(
                base=flags.get("base", "EUR"),
                date=flags.get("date"),
                symbols=flags.get("symbols"),
                live=live,
            )
        elif cmd == "resolve":
            if len(positional) < 3:
                print("Usage: open-fx-macro resolve <from> <to> [--date YYYY-MM-DD]", file=sys.stderr)
                return 1
            data = dict(resolve_rate(positional[1], positional[2], date=flags.get("date"), live=live))
            data.pop("rate_decimal", None)
            data.pop("inverse_rate_decimal", None)
        elif cmd == "convert":
            if len(positional) < 4:
                print("Usage: open-fx-macro convert <amount> <from> <to> [--date YYYY-MM-DD]", file=sys.stderr)
                return 1
            decimals = int(flags["decimals"]) if "decimals" in flags else 4
            rounding = str(flags.get("rounding", "half-even"))
            res = convert(
                float(positional[1]),
                positional[2],
                positional[3],
                date=flags.get("date"),
                decimals=decimals,
                rounding_mode=rounding,
                live=live,
            )
            data = dict(res)
            data.pop("amount_decimal", None)
            data.pop("converted_decimal", None)
            data.pop("rate_decimal", None)
        elif cmd == "series":
            if len(positional) < 3:
                print("Usage: open-fx-macro series <from> <to> [--start YYYY-MM-DD] [--end YYYY-MM-DD]", file=sys.stderr)
                return 1
            data = dict(
                rate_series(
                    positional[1],
                    positional[2],
                    start_date=flags.get("start"),
                    end_date=flags.get("end"),
                    live=live,
                )
            )
        elif cmd == "macro":
            if len(positional) < 2:
                print("Usage: open-fx-macro macro <country>", file=sys.stderr)
                return 1
            data = dict(macro_snapshot(" ".join(positional[1:])))
        elif cmd == "inflation":
            if len(positional) < 5:
                print("Usage: open-fx-macro inflation <amount> <country> <fromYear> <toYear>", file=sys.stderr)
                return 1
            decimals = int(flags["decimals"]) if "decimals" in flags else 2
            data = dict(
                inflation_adjust(
                    float(positional[1]),
                    positional[2],
                    int(positional[3]),
                    int(positional[4]),
                    decimals=decimals,
                )
            )
        elif cmd == "currencies":
            data = list_currencies()
        elif cmd == "countries":
            data = list_countries()
        elif cmd == "sources":
            data = load_sources_manifest()
        elif cmd == "meta":
            eng = get_default_engine()
            ds = eng.dataset
            data = {
                "schemaVersion": ds.get("schemaVersion", "1.0.0"),
                "generatedAt": ds.get("generatedAt"),
                "baseCurrency": eng.base_currency,
                "source": ds.get("source"),
                "macroSource": ds.get("macroSource"),
                "earliestDate": eng.earliest_date,
                "latestDate": eng.latest_date,
                "businessDays": len(eng.sorted_dates),
                "currencyCount": len(eng.currency_map),
                "countryCount": len(eng.macro_by_iso2),
            }
        else:
            print(f"Unknown command: {cmd}\n\n{HELP_TEXT.strip()}", file=sys.stderr)
            return 1

        if as_json:
            print(json.dumps(data, indent=2, default=_json_default))
            return 0

        if cmd == "convert":
            fb = (
                f" (resolved back {data['fallbackDays']}d to {data['effectiveRateDate']})"
                if data["fallbackDays"] > 0
                else f" ({data['effectiveRateDate']})"
            )
            print(f"{data['amount']} {data['from']} = {data['converted']} {data['to']} @ {data['rate']}{fb} [{data['source']}]")
            return 0

        if cmd == "resolve":
            print(
                f"1 {data['from']} = {data['rate']} {data['to']} "
                f"(effective {data['effectiveRateDate']}, fallbackDays={data['fallbackDays']}, source={data['source']})"
            )
            return 0

        if cmd == "inflation":
            print(
                f"{data['amount']} ({data['fromYear']}) -> {data['adjustedAmount']} ({data['toYear']}) "
                f"in {data['countryName']} ({data['cumulativeInflationPct']}% cumulative CPI)"
            )
            return 0

        print(json.dumps(data, indent=2, default=_json_default))
        return 0
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
