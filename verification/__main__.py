"""Explicit, single-job commands. No ambient fleet credentials or scheduled writes."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

from .report import decision, handover, private_file, verify
from .transport import Client, Stopped, code, token
from .work import work_record

KEYS = {"browser": "DELIVERY_BROWSER_TOKEN", "receive": "DELIVERY_RECEIPT_TOKEN",
        "review": "DELIVERY_REVIEWER_TOKEN", "decide": "DELIVERY_REVIEWER_TOKEN",
        "export": "DELIVERY_OPERATOR_TOKEN"}


def run(args):
    if args.command == "demo":
        from .demo import walkthrough
        document = walkthrough()
        if args.report:
            private_file(args.report, handover(document))
        if args.audit:
            private_file(args.audit, json.dumps(document, indent=2, ensure_ascii=False))
        return {"mode": "fixture", "status": "walkthrough completed", "head": document["head"]}
    if args.command == "verify":
        if args.file.stat().st_size > 4194304:
            raise Stopped("Export is too large.")
        document = json.loads(args.file.read_bytes())
        events = verify(document, args.head)
        result = {"events": len(events), "head": document["head"], "matched_separate_reference": bool(args.head)}
        if args.work:
            result["work"] = work_record(events, pinned=bool(args.head))
        return result
    issue = code(args.issue)
    key = token(os.environ.get(KEYS[args.command], ""))
    client = Client(os.environ.get("DELIVERY_URL", ""), "pilot", os.environ.get("DELIVERY_SPACE", ""), key)
    if args.command == "browser":
        from .browser import run_browser
        return run_browser(client, issue, os.environ.get("DELIVERY_PREVIEW_ORIGIN", ""))
    if args.command == "receive":
        from .receipts import observe
        inbox_key = token(os.environ.get("TEST_INBOX_READ_TOKEN", ""))
        if inbox_key == key:
            raise Stopped("The test inbox needs a separate read-only credential.")
        return observe(client, issue, os.environ.get("TEST_INBOX_ORIGIN", ""), inbox_key,
                       os.environ.get("DELIVERY_DESTINATION", ""), wait=not args.no_wait)
    if args.command == "review":
        return client.get("review", issue)
    if args.command == "decide":
        return decision(client, issue, args.action, run=args.run, revision=args.revision,
                        reviewer=args.reviewer, reference=args.reference, visual_review=args.visual_review)
    if args.command == "export":
        document = client.get("export", issue)
        content = handover(document, args.head)
        private_file(args.audit, json.dumps(document, indent=2, ensure_ascii=False))
        if args.report:
            private_file(args.report, content)
        return {"id": issue, "head": document["head"], "events": len(document["events"])}
    raise Stopped("Unknown command.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    demo = commands.add_parser("demo", help="Offline walkthrough with disposable fixtures")
    demo.add_argument("--report", type=Path)
    demo.add_argument("--audit", type=Path)
    check = commands.add_parser("verify", help="Validate an exported chain offline")
    check.add_argument("file", type=Path)
    check.add_argument("--head", help="Compare to an independently saved digest")
    check.add_argument("--work", action="store_true", help="Include the private job, costs, decision and observed test outcome")
    for name, description in [
        ("browser", "Use an approved, isolated browser lease once"),
        ("receive", "Read test receipts for the existing traces"),
        ("review", "Inspect one job using the designated reviewer credential"),
        ("decide", "Record a decision against the inspected run and revision"),
        ("export", "Save the private audit and optional client report"),
    ]:
        cmd = commands.add_parser(name, help=description)
        cmd.add_argument("issue")
        if name == "receive":
            cmd.add_argument("--no-wait", action="store_true")
        if name == "decide":
            cmd.add_argument("action", choices=["accept", "reject", "reopen"])
            cmd.add_argument("--visual-review", action="store_true",
                             help="For pilot acceptance only. Confirm you checked the visible form and reply on this build.")
            for arg in ("run", "reviewer", "reference"):
                cmd.add_argument("--" + arg, required=True)
            cmd.add_argument("--revision", type=int, required=True)
        if name == "export":
            cmd.add_argument("--audit", type=Path, required=True)
            cmd.add_argument("--report", type=Path)
            cmd.add_argument("--head")
    try:
        result = run(parser.parse_args())
        print(json.dumps(result, indent=2, ensure_ascii=False))
    except Stopped as exc:
        parser.exit(2, f"Stopped. {exc}\n")
    except FileExistsError:
        parser.exit(2, "Stopped. Choose new output paths to preserve existing files.\n")
    except (ValueError, KeyError, TypeError, OSError, RecursionError):
        parser.exit(2, "Stopped. Check the input format, dependencies and private output location.\n")


if __name__ == "__main__":
    main()
