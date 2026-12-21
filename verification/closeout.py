"""Compare private removal records offline. Only 'demo' uses disposable loopback databases."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path

from .intake import identifier, now_ms, read_json
from .report import STYLE, esc, private_file, stamp, verify
from .transport import Stopped

DAY = 86_400_000
FOLLOW_UP = {
    "access": "Revoke access and stop producers, queues and retries.",
    "exports": "Check private exports, downloaded reports and working copies.",
    "logs": "Review application logs and monitoring retention.",
    "backups": "Confirm backup retention and the register used when restoring.",
    "owner": "Obtain an independent removal review from the owner.",
}


def marker(trace):
    return hashlib.sha256(("test-inbox/closed/" + trace).encode()).hexdigest()


def traces(entries):
    # Include every reservation, even abandoned runs with no final browser report.
    return {probe["trace"] for item in entries for probe in item.get("run", {}).get("probes", [])}


def check(document, head, control, inbox, follow_up, *, now=None):
    """Verify coverage against the independently held revoked head. No credentials or network."""
    now = now_ms() if now is None else now
    if not isinstance(head, str) or not re.fullmatch("[a-f0-9]{64}", head):
        raise Stopped("Use the separately saved reference for the revoked review.")
    entries = verify(document, head)
    last = entries[-1]
    revoked = document["events"][-1]["at_ms"]
    if document["events"][-1]["action"] != "revoke" or last["status"] != "revoked":
        raise Stopped("A verified export after revocation is required.")
    if last["spec"]["mode"] != "fixture" and now >= last["retainUntil"]:
        raise Stopped("The evidence has expired. Follow the agreed deletion process.")
    expected = {marker(t) for t in traces(entries)}
    problems = []
    control_ok = (isinstance(control, dict) and control.get("protocol") == "control-erasure/1"
            and control.get("revokedHead") == head
            and type(control.get("deletedEvents")) is int and control["deletedEvents"] == len(entries)
            and type(control.get("remaining")) is int and control["remaining"] == 0
            and type(control.get("checkedAt")) is int and revoked <= control["checkedAt"] <= now)
    if not control_ok:
        problems.append("Confirm deletion of every revision for the revoked review.")
    seen = set()
    removed = 0
    if not isinstance(inbox, list):
        raise Stopped("Supply one removal record for each reserved test address.")
    for row in inbox:
        if not (isinstance(row, dict) and row.get("protocol") == "inbox-erasure/1"
                and isinstance(row.get("marker"), str) and row["marker"] in expected - seen
                and type(row.get("deleted")) is int and row["deleted"] >= 0
                and type(row.get("remaining")) is int and row["remaining"] == 0
                and type(row.get("checkedAt")) is int and revoked <= row["checkedAt"] <= now
                and type(row.get("retryBlockedUntil")) is int
                and row["checkedAt"] < row["retryBlockedUntil"] <= row["checkedAt"] + DAY):
            problems.append("Check for a repeated, mismatched, early or incomplete test list record.")
            continue
        removed += row["deleted"]
        seen.add(row["marker"])
    if expected != seen:
        problems.append("Obtain the remaining deletion records, including interrupted attempts.")
    if not isinstance(follow_up, dict) or set(follow_up) - FOLLOW_UP.keys():
        raise Stopped("Use only the five agreed follow-up references.")
    open_items = [text for key, text in FOLLOW_UP.items() if not identifier(follow_up.get(key))]
    if last["spec"]["mode"] == "fixture":
        verdict = "practice only"
    elif problems or open_items:
        verdict = "review required"
    else:
        verdict = "records matched for owner review"
    return {
        "result": verdict, "mode": last["spec"]["mode"], "checkedAt": now,
        "expected": len(expected), "checked": len(seen), "removedFromTestList": removed,
        "controlMatched": control_ok,
        "problems": list(dict.fromkeys(problems)), "followUp": open_items,
        "limit": ("This checks consistency of supplied records at the recorded times. Confirm the sources independently. "
                  "A zero count cannot establish permanent removal, provider retention or removal from backups. "
                  "Keep only the agreed receipt. Remove the audit, original records and local copies by the agreed date."),
    }


def report(answer):
    items = "".join(f"<li>{esc(text)}</li>" for text in answer["problems"] + answer["followUp"])
    title = esc(answer["result"].capitalize())
    control = "Matched" if answer["controlMatched"] else "Check the original record"
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'">
<title>Removal review | Lazynext</title><style>{STYLE}</style></head><body><main>
<header><strong>Lazynext</strong><span>Private · {esc(answer["mode"])}</span></header>
<p class="eyebrow">Removal review · {stamp(answer["checkedAt"])}</p><h1>{title}</h1>
<section class="tint"><h2>{answer["checked"]} of {answer["expected"]} test references matched</h2>
<p>Reported test records removed · {answer["removedFromTestList"]}</p>
<p>Review history deletion · {control}</p></section>
<section><h2>Owner checks</h2>{('<ul>'+items+'</ul>') if items else '<p>Follow-up references supplied. Confirm them privately.</p>'}</section>
<footer><p>{esc(answer["limit"])}</p></footer></main></body></html>"""


def rehearsal():
    """Only disposable records created here. Callers cannot provide an endpoint or credential."""
    from .browser import run_browser
    from .fixtures import fixture
    from .receipts import observe

    with fixture(stored=True) as f:
        issue = "cleanup-test"
        owner = f.client("operator")
        f.propose(issue)
        f.approve(issue, 1)
        run_browser(f.client("browser"), issue, f.preview)
        observe(f.client("receiver"), issue, f.inbox, f.site.sink_key, "qa-list")
        ticket = owner.get("tickets", issue)
        if ticket["status"] != "verified" or f.site.observed_requests != 2:
            raise Stopped("The rehearsal needs two test records.")
        return _finish_fixture(f, issue, ticket["revision"], 2)


def _finish_fixture(f, issue, revision, expected):
    """Revoke and remove just this disposable local exercise."""
    import http.client
    from urllib.parse import urlsplit
    from .transport import origin, request

    owner = f.client("operator")
    endpoint = urlsplit(origin(f.inbox, "fixture"))
    if owner.mode != "fixture" or endpoint.hostname != "127.0.0.1" or not endpoint.port:
        raise Stopped("The rehearsal requires a disposable local inbox.")
    ack = owner.post(issue, revision, "revoke", {"reference": "practice-stop"})
    document = owner.get("export", issue)
    entries = verify(document, ack["digest"])
    raw = traces(entries)
    if entries[-1]["spec"]["mode"] != "fixture" or len(raw) != expected:
        raise Stopped("Check the rehearsal scope.")
    results = []
    for trace in sorted(raw):
        con = http.client.HTTPConnection("127.0.0.1", endpoint.port, timeout=5)
        route = "/receipts/" + trace
        try:
            con.request("DELETE", route, headers={"Authorization": "Bearer " + f.site.eraser_key,
                                                 "X-Confirm-Trace": trace})
            response = con.getresponse()
            if response.status != 200:
                raise Stopped("Local test record removal was not confirmed.")
            results.append(json.loads(response.read(4096)))
        finally:
            con.close()
        read = request(f.inbox, "fixture", route, key=f.site.sink_key)
        if read.status != 200 or read.json() != {"trace": trace, "events": [], "complete": True}:
            raise Stopped("The local reader did not confirm an empty test list.")
    payload = {"confirm": issue, "revision": ack["revision"]}
    removed = owner._call("erase", issue, payload)
    if owner.get("board")["items"]:
        raise Stopped("Unexpected remaining local records.")
    return document, ack["digest"], removed, results


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest="command", required=True)
    demo = commands.add_parser("demo")
    assess = commands.add_parser("check")
    for sub in [demo, assess]:
        sub.add_argument("--out", type=Path, required=True)
    for name in ("audit", "control", "follow-up"):
        assess.add_argument("--" + name, type=Path, required=True)
    assess.add_argument("--inbox", type=Path, nargs="*", default=[])
    assess.add_argument("--head", required=True)
    args = cli.parse_args()
    try:
        if args.command == "demo":
            result = check(*rehearsal(), {})
        else:
            result = check(read_json(args.audit, limit=4194304), args.head, read_json(args.control),
                           [read_json(p) for p in args.inbox], read_json(args.follow_up))
        private_file(args.out, report(result))
        print(result["result"])
        if result["problems"] or (args.command == "check" and result["followUp"]):
            raise SystemExit(3)
    except (OSError, ValueError, KeyError, TypeError, Stopped):
        cli.exit(2, "Could not confirm the private removal records. Check the inputs and use a new output path.\n")


if __name__ == "__main__":
    main()
