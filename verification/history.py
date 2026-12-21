"""Join a reviewer decision and later deletion into one private, offline history."""

from __future__ import annotations

import argparse
import html
from pathlib import Path

from .closeout import check
from .demo import through_removal
from .intake import read_json
from .report import private_file, stamp, verify
from .study.fieldbook import _page
from .study.schema import canonical
from .transport import Stopped
from .work import work_record


def _observation(probe):
    receipt = probe.get("receipt", {})
    if receipt.get("retryConflict"):
        return "A repeat tried to change the signup"
    if receipt.get("conflict") or receipt.get("reused"):
        return "Records disagree"
    if not receipt.get("available"):
        return "List unreadable"
    if receipt.get("other"):
        return "An unexpected record"
    if receipt.get("matches") != 1:
        return "Missing" if receipt.get("matches") == 0 else "More than one"
    return {"different": "Wrong address", "unverified": "Address unverified",
            "matched": "One record and address match"}.get(receipt.get("mapping"), "One matching record")


def history(document, closing_head, control, inbox, follow_up, *, review_head):
    """The evidence before the saved decision must be an exact prefix of the revoked history."""
    final = check(document, closing_head, control, inbox, follow_up)
    entries = verify(document, closing_head)
    events = document["events"]
    positions = [i for i, e in enumerate(events) if e["digest"] == review_head and e["action"] in {"accept", "reject", "reopen"}]
    if len(positions) != 1:
        raise Stopped("The independently saved decision was not found in this history.")
    position = positions[0]
    accepted = events[position]["action"] == "accept"
    original = work_record(entries[:position + 1], pinned=True)
    # A repeat read that reopens work, another review or even an approved
    # replacement cannot retroactively validate the older handover.
    later = any(row["action"] in {"authorize", "accept", "reject", "reopen", "receipts"}
                for row in events[position + 1:])
    items = []
    releases = {}
    for event, entry in zip(events, entries, strict=True):
        action = event["action"]
        run = entry.get("run") or {}
        label = releases.setdefault(run["release"], len(releases) + 1) if run else None
        if action in ("claim", "arm"):
            continue
        detail = {
            "propose": "Request recorded",
            "authorize": "Permission for this version",
            "reconcile": "Earlier effects checked",
            "repair": "Repair recorded against this version",
            "accept": "Reviewer accepted the preview",
            "reject": "Reviewer asked for changes",
            "reopen": "Reviewer withdrew acceptance",
            "revoke": "Review access stopped",
        }.get(action)
        if action in {"browser", "receipts"}:
            observed = []
            for probe in run["probes"]:
                if action == "browser":
                    text = "Confirmation shown" if probe.get("browser", {}).get("signal") == "confirmed" else "No confirmed reply"
                else:
                    text = _observation(probe)
                observed.append(f'{int(probe["width"])} px · {text}')
            detail = " / ".join(observed)
            if action == "receipts" and entry["status"] == "reopened":
                detail += " · Handover withdrawn"
        if action == "cost":
            cost = entry["costs"]
            detail = f'Work to date · {cost["humanMinutes"]} minutes and ${cost["directCents"]/100:.2f} in direct spend'
        if not detail:
            raise Stopped("Unrecognized step. Keep the original history for review.")
        items.append({"step": event["revision"], "version": label, "at": event["at_ms"],
                      "what": detail, "saved_decision": event["digest"] == review_head})
    valid_observation = original["observedOutcome"] == "accepted_preview"
    return {
        "format": "lazynext-closed-history/1",
        "source_check": canonical([closing_head, review_head, control, sorted(inbox, key=canonical), follow_up]),
        "practice": final["mode"] == "fixture",
        "events": items,
        "as_reviewed": "Accepted at the time" if accepted and valid_observation else "Hold",
        "later_evidence": later,
        "live_approval": False,
        "costed_runs": entries[-1]["costs"]["recordedRuns"],
        "started_runs": entries[-1]["attempts"],
        "review_history_cleared": final["controlMatched"],
        "matched_references": final["checked"],
        "reserved_references": final["expected"],
        "reported_removals": final["removedFromTestList"],
        "remaining_checks": final["problems"] + final["followUp"],
        "removal_records_match": bool(not final["problems"] and final["controlMatched"]),
        "receipt_limit": final["limit"],
        "retain_until": entries[-1]["retainUntil"],
    }


def render(data):
    rows = []
    for row in data["events"]:
        version = f'Version {row["version"]}' if row["version"] else "Request"
        selected = '<span class="tag">Saved decision</span> ' if row["saved_decision"] else ""
        rows.append(f'<tr><th scope="row">{row["step"]}</th><td>{version}</td><td>{selected}{html.escape(row["what"])}</td><td>{stamp(row["at"])}</td></tr>')
    status = "Practice only · Invented data" if data["practice"] else "Private record · Check original sources"
    caveat = "A later change superseded that decision." if data["later_evidence"] else "Review access has since stopped."
    issues = "".join(f"<li>{html.escape(item)}</li>" for item in data["remaining_checks"])
    owner = "<ul>" + issues + "</ul>" if issues else "<p>Follow-up references supplied. The owner still needs to verify the underlying evidence.</p>"
    return _page("From request to removal", f"""
<main id="main" tabindex="-1">
<p class="kicker">Lazynext · {status}</p>
<h1>From request to removal</h1>
<p class="lead">One request, in the order recorded. The numbers point back to the exact changes in the original private history. No approval is active.</p>
<div class="pair">
<section class="panel"><h2>{data["as_reviewed"]}</h2>
<p>{caveat} This record cannot approve a release or another test.</p>
<p>Effort recorded on {data["costed_runs"]} of {data["started_runs"]} runs.</p></section>
<section class="panel"><h2>{"Removal records match" if data["removal_records_match"] else "Check the removal records"}</h2>
<p>{data["matched_references"]} of {data["reserved_references"]} test references checked. The list reported {data["reported_removals"]} saved records removed.</p>
<p>Removal of the review history · {"Matched" if data["review_history_cleared"] else "Check the original"}</p></section></div>
<section class="panel"><h2>What happened?</h2>
<p>Version numbers follow first appearance. Check the original privately for the exact repair and release references. The short view omits browser preparation steps.</p>
<div class="scroll" tabindex="0" role="region" aria-label="Recorded history">
<table><thead><tr><th scope="col">Step</th><th scope="col">Version</th><th scope="col">Evidence</th><th scope="col">Recorded</th></tr></thead><tbody>{"".join(rows)}</tbody></table></div></section>
<section class="panel"><h2>Other removal checks</h2>{owner}<p>{html.escape(data["receipt_limit"])}</p>
<p>Original retention limit · {stamp(data["retain_until"])}. Keep this copy only within the agreed scope and time.</p>
<details><summary>Match the source records</summary><p>Rebuild this page using both references from independent custody before relying on a saved copy. The reference alone cannot identify or verify a person.</p>
<code style="overflow-wrap:anywhere">{data["source_check"]}</code></details></section>
</main>""")


def main(args=None):
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest="command", required=True)
    demo = commands.add_parser("demo")
    demo.add_argument("--out", type=Path, required=True)
    for mode in ("build", "compare"):
        p = commands.add_parser(mode)
        for name in ("audit","control","follow-up"):
            p.add_argument("--" + name, type=Path, required=True)
        p.add_argument("--inbox", type=Path, nargs="*", default=[])
        p.add_argument("--review-head", required=True)
        p.add_argument("--closing-head", required=True)
        p.add_argument("--out" if mode == "build" else "--copy", type=Path, required=True)
    opts = cli.parse_args(args)
    try:
        if opts.command == "demo":
            _, decision, closing = through_removal()
            result = history(*closing, {}, review_head=decision)
        else:
            result = history(
                read_json(opts.audit, limit=4194304), opts.closing_head, read_json(opts.control),
                [read_json(p) for p in opts.inbox], read_json(opts.follow_up),
                review_head=opts.review_head,
            )
        page = render(result)
        if opts.command == "compare":
            if opts.copy.stat().st_size > 4194304 or opts.copy.read_bytes() != page.encode("utf-8"):
                raise Stopped("The saved copy differs. Check the independently retained records.")
            print("The copy matched this review. No approval is active.")
        else:
            private_file(opts.out, page)
        if opts.command != "demo" and (not result["removal_records_match"] or result["remaining_checks"]):
            print("Removal checks remain open.")
            return 3
        return 0
    except (Stopped, OSError, ValueError, KeyError, TypeError, RecursionError, OverflowError):
        cli.exit(2, "Could not match the private records. Check the two independent references and filenames.\n")


if __name__ == "__main__":
    raise SystemExit(main())
