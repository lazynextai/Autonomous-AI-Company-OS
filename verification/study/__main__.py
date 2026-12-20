"""Local interview, evaluation and cohort records."""

from __future__ import annotations

import argparse
import csv
import json
from datetime import date
from pathlib import Path

from ..report import private_file
from .analysis import analyze
from .business import model
from .evaluation import register
from .fieldbook import comparison_packs, fieldbook, make_csv, report
from .schema import Invalid, empty, parse, read
from .summary import owner_summary


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    init = commands.add_parser(
        "init", help="Create a new private study, offline fieldbook and CSV headers."
    )
    init.add_argument("directory", type=Path)
    start = init.add_mutually_exclusive_group()
    start.add_argument("--start", type=date.fromisoformat, default=date.today())
    start.add_argument(
        "--unstarted",
        action="store_true",
        help="Choose the recruitment date later in the private editor.",
    )
    init.add_argument("--candidates", type=Path)
    init.add_argument("--training", action="store_true")
    lock = commands.add_parser(
        "freeze",
        help="Prepare the independent reference digest before recording outcomes.",
    )
    lock.add_argument("input", type=Path)
    lock.add_argument("--out", type=Path, required=True)
    lock.add_argument(
        "--packs",
        type=Path,
        help="Create separate blank reviewer sheets and a planned run order.",
    )
    summary = commands.add_parser(
        "report", help="Validate a saved JSON study or a CSV directory."
    )
    summary.add_argument("input", type=Path)
    summary.add_argument(
        "--head",
        help="Paste the 64-character register digest from independent custody.",
    )
    summary.add_argument("--as-of", type=date.fromisoformat, default=date.today())
    summary.add_argument("--html", type=Path)
    summary.add_argument("--json", type=Path)
    summary.add_argument(
        "--dashboard", type=Path, help="Save a small agency summary for the owner's Analytics page."
    )
    more = commands.add_parser(
        "export-csv", help="Convert the private records into a new CSV directory."
    )
    more.add_argument("input", type=Path)
    more.add_argument("directory", type=Path)
    forecasts = commands.add_parser(
        "model", help="Hypothetical economics. No connection to billing."
    )
    for key in (
        "fee",
        "labor_rate",
        "minutes",
        "other",
        "processing",
        "acquisition",
        "churn",
        "new_customers",
        "months",
        "target_margin",
        "valuation_target",
        "multiple",
        "starting",
        "journeys",
        "review_volume",
        "old_minutes",
        "new_minutes",
        "buyer_rate",
        "alternative",
        "documented_value",
        "population",
        "eligible_fraction",
        "won_fraction",
        "available_hours",
        "cash_reserve",
        "monthly_burn",
    ):
        forecasts.add_argument(
            "--" + key.replace("_", "-"),
            type=int if key == "months" else float,
            default=argparse.SUPPRESS,
        )
    args = parser.parse_args(argv)
    try:
        if args.command == "model":
            print(
                json.dumps(
                    model(**{k: v for k, v in vars(args).items() if k != "command"}),
                    indent=2,
                )
            )
            return
        if args.command == "init":
            book = empty(args.start.isoformat(), exercise=args.training)
            content = fieldbook(book, args.candidates, unstarted=args.unstarted)
            directory = args.directory
            directory.mkdir(parents=True, mode=0o700)
            private_file(directory / "Fieldbook.html", content)
            if not args.unstarted:
                private_file(directory / "records.json", json.dumps(book, indent=2))
                make_csv(directory / "csv", book)
            print(
                f"Open {directory / 'Fieldbook.html'} locally. Save edited records explicitly. Keep one source of truth."
            )
            return
        book = read(args.input)
        tables = parse(book)
        if args.command == "freeze":
            frozen = register(book, tables, freezing=True)
            if args.packs and args.packs.exists():
                raise FileExistsError
            private_file(args.out, json.dumps(frozen, indent=2))
            if args.packs:
                comparison_packs(args.packs, tables, frozen)
            print(
                f"Retain this digest separately with the independent owner.\n{frozen['digest']}"
            )
        elif args.command == "export-csv":
            make_csv(args.directory, book)
        else:
            result = analyze(book, args.as_of, args.head)
            data = json.dumps(result, indent=2, allow_nan=False)
            if args.html:
                private_file(args.html, report(result))
            if args.json:
                private_file(args.json, data)
            if args.dashboard:
                private_file(
                    args.dashboard, json.dumps(owner_summary(result), allow_nan=False, indent=2)
                )
            print(result["decision"] if args.html or args.json or args.dashboard else data)
    except Invalid as error:
        parser.error(str(error))
    except FileExistsError:
        parser.error("Destination already exists. Choose a fresh file or folder.")
    except (csv.Error, OSError, ValueError, RecursionError, TypeError, OverflowError):
        parser.error(
            "Unable to read or write a valid local study. Check the format, paths, limits and permissions."
        )


if __name__ == "__main__":
    main()
