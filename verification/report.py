"""Verify an audit chain offline and create a redacted, self-contained handover."""

from __future__ import annotations

import html
import json
import os
import re
import secrets
from datetime import UTC, datetime
from pathlib import Path

from . import DISPLAY_WIDTHS, PILOT_RECEIPT_POLICY, PROTOCOL, RUNNER_VERSION, STABLE_MS, WIDTHS, receipt_policy
from .intake import identifier
from .transport import Client, Stopped, checksum, code
from .work import verify_work, work_record

ORDER = (
    "space",
    "ticket",
    "revision",
    "operation",
    "action",
    "actor",
    "at_ms",
    "retain_until",
    "request_hash",
    "previous_hash",
    "snapshot",
)


ACTORS = {
    **dict.fromkeys(
        ("propose", "authorize", "reconcile", "repair", "cost", "revoke"), "operator"
    ),
    **dict.fromkeys(("arm", "claim", "browser"), "browser"),
    **dict.fromkeys(("accept", "reject", "reopen"), "reviewer"),
    "receipts": "receiver",
}


def current_display(reading: dict) -> bool:
    """A layout sample is separate from an approved submission."""
    return (
        reading.get("stableMs") == STABLE_MS
        and type(reading.get("elapsedMs")) is int
        and reading["elapsedMs"] >= STABLE_MS
        and reading.get("displayWidths") == list(DISPLAY_WIDTHS)
        and "reviewWidth" not in reading
    )


def verify_positive(t: dict) -> None:
    """Check the actual conditions in a snapshot, beyond the event checksum."""
    run, spec = t["run"], t["spec"]
    if not (
        run["authorizedAt"] <= run["startedAt"] <= run["reportedAt"]
        and run["observeAfter"] == run["reportedAt"] + spec["windowSeconds"] * 1000
        and run["observeAfter"]
        <= run["observedAt"]
        < run["expiresAt"]
        <= t["retainUntil"]
    ):
        raise ValueError
    readings = run["probes"]
    version = run["tool"]["runner"]
    if version not in ("1.0.0", "1.1.0", RUNNER_VERSION):
        raise ValueError
    if version == RUNNER_VERSION and spec["mode"] == "pilot":
        safety = run["readiness"]
        if not (
            re.fullmatch("[a-f0-9]{64}", safety["planDigest"])
            and all(identifier(safety[k]) for k in ("owner", "incidentOwner", "safetyRef", "erasureRef"))
            and safety["owner"].casefold() != spec["reviewer"].casefold()
            and all(safety[k] is True for k in ("clearance", "isolation", "cleanup"))
        ):
            raise ValueError
    if [p["width"] for p in readings] != list(WIDTHS):
        raise ValueError
    for p in readings:
        b, r = p["browser"], p["receipt"]
        index = b["labelIndex"]
        if not (
            run["startedAt"] <= p["armedAt"] <= run["reportedAt"]
            and re.fullmatch("[a-f0-9]{32}", p["trace"])
            and b["signal"] == "confirmed"
            and b["release"] == run["release"]
            and type(index) is int
            and 0 <= index < len(spec["labels"])
            and r["available"] is True
            and not r.get("conflict")
            and not r.get("reused")
            and not r.get("retryConflict")
            and (run.get("receiptPolicy") != PILOT_RECEIPT_POLICY or r.get("mapping") == "matched")
            and "previous" not in r
            and type(r["matches"]) is int and type(r["other"]) is int
            and r["matches"] == 1
            and r["other"] == 0
            and re.fullmatch("[a-f0-9]{64}", r["digest"])
        ):
            raise ValueError
        if version == RUNNER_VERSION and (
            not current_display(b) or run["reportedAt"] - p["armedAt"] < STABLE_MS
        ):
            raise ValueError
        control = checksum(
            [
                run["tool"]["runner"],
                run["release"],
                p["width"],
                spec["form"],
                spec["labels"][index],
                spec["button"],
                spec["confirmation"],
                "/_lazynext/submit/" + spec["form"],
                *([STABLE_MS, list(DISPLAY_WIDTHS)] if version == RUNNER_VERSION else []),
            ]
        )
        if not secrets.compare_digest(control, b["fingerprint"]):
            raise ValueError
    if len({p["trace"] for p in readings}) != len(readings) or len(
        {p["receipt"]["digest"] for p in readings}
    ) != len(readings):
        raise ValueError
    if t["status"] == "accepted":
        d = t["review"]
        if version == RUNNER_VERSION and spec["mode"] == "pilot" and d.get("visualReview") is not True:
            raise ValueError
        if not (
            d["accepted"] is True
            and d["reference"]
            and d["reference"].casefold() != run["permission"].casefold()
            and run["observedAt"] <= d["at"] < run["expiresAt"]
            and t["lastAccepted"]
            == {"release": run["release"], "at": d["at"], "reference": d["reference"]}
        ):
            raise ValueError


def verify(document: dict, trusted_head: str | None = None) -> list[dict]:
    previous, entries = "", []
    operations = set()
    try:
        assert_fields = (
            document["protocol"] == PROTOCOL and 1 <= len(document["events"]) <= 501
        )
        if not assert_fields:
            raise ValueError
        for number, event in enumerate(document["events"], 1):
            if (
                set(event) != set(ORDER) | {"digest"}
                or event["space"] != document["space"]
                or event["ticket"] != document["id"]
                or event["revision"] != number
                or event["previous_hash"] != previous
                or not isinstance(event["snapshot"], str)
            ):
                raise ValueError
            if (
                (number == 1) != (event["action"] == "propose")
                or event["actor"] != ACTORS[event["action"]]
                or event["operation"] in operations
                or (
                    number > 1
                    and event["at_ms"] < document["events"][number - 2]["at_ms"]
                )
            ):
                raise ValueError
            operations.add(event["operation"])
            expected = checksum([event[name] for name in ORDER])
            if not secrets.compare_digest(expected, event["digest"]):
                raise ValueError
            current = json.loads(event["snapshot"])
            if (
                current["protocol"] != PROTOCOL
                or current["spec"]["space"] != event["space"]
                or current["retainUntil"] != event["retain_until"]
                or (entries and entries[0]["spec"] != current["spec"])
            ):
                raise ValueError
            if current["status"] in {"verified", "accepted"}:
                verify_positive(current)
                if not entries or entries[-1]["status"] != current["status"]:
                    expected_action = (
                        "accept" if current["status"] == "accepted" else "receipts"
                    )
                    if event["action"] != expected_action:
                        raise ValueError
            entries.append(current)
            previous = expected
        if not secrets.compare_digest(document["head"], previous):
            raise ValueError
        if trusted_head is not None and not secrets.compare_digest(
            previous, trusted_head
        ):
            raise ValueError
        verify_work(document["events"], entries)
        return entries
    except (
        KeyError,
        ValueError,
        TypeError,
        AttributeError,
        RecursionError,
        IndexError,
    ):
        raise Stopped(
            "Evidence, actor, receipt or reference digest does not match."
        ) from None


def private_file(path: Path, value: str) -> None:
    """Never overwrite an existing decision or silently expose a private record."""
    data = value.encode()
    with os.fdopen(
        os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb"
    ) as out:
        out.write(data)


def decision(
    client: Client,
    issue: str,
    action: str,
    *,
    run: str,
    revision: int,
    reviewer: str,
    reference: str,
    visual_review: bool = False,
) -> dict:
    if action not in {"accept", "reject", "reopen"}:
        raise Stopped("Unknown decision.")
    ticket = client.get("review", issue)
    if (
        ticket["run"] != run
        or ticket["revision"] != revision
        or ticket["scope"]["reviewer"] != reviewer
        or ticket["status"] != ("accepted" if action == "reopen" else "verified")
    ):
        raise Stopped("The reviewed release, reviewer or decision state has changed.")
    data = {"reference": code(reference)}
    if action == "accept" and client.mode == "pilot":
        if visual_review is not True:
            raise Stopped("Check this release’s visible form and reply before accepting.")
        data["visualReview"] = True
    elif visual_review:
        raise Stopped("A visual approval is only for accepting a pilot.")
    if action != "reopen":
        data.update(run=run, reviewer=reviewer)
    return client.post(issue, revision, action, data)


def stamp(ms: int | None) -> str:
    if not ms:
        return "Pending"
    return datetime.fromtimestamp(ms / 1000, UTC).strftime("%d %b %Y, %H:%M:%S UTC")


def esc(value) -> str:
    return html.escape(str(value), quote=True)


def human(value: str) -> str:
    labels = {
        "unsupported_form": "Outside the email-only test",
        "contrast_unknown": "Text needs a visual check",
        "low_contrast": "Text is hard to read",
        "confirmation_changed": "Conflicting reply",
        "layout_review": "Check another screen size",
        "outside_scope": "Outside the approved test",
        "verified": "Ready for human review",
    }
    return esc(labels.get(value, value.replace("_", " ").capitalize()))


def browser_summary(b: dict) -> str:
    label = human(b.get("signal", "unobserved"))
    if b.get("reviewWidth") in DISPLAY_WIDTHS:
        return f'{label} · {esc(b["reviewWidth"])} px (display only)'
    if b.get("signal") == "confirmed" and current_display(b):
        return f"{label} · reply held for {STABLE_MS / 1000:g} s · display checked at 340, 768 and 1440 px"
    return label


def mapping_text(receipt: dict) -> str:
    return {"matched": "Test address matched", "different": "Wrong test address"}.get(
        receipt.get("mapping"), "Test address unverified"
    )


def handover(document: dict, trusted_head: str | None = None) -> str:
    entries = verify(document, trusted_head)
    last = entries[-1]
    work = work_record(entries, pinned=trusted_head is not None)
    costs = work["recordedEffort"]
    spec = last["spec"]
    synthetic = spec["mode"] == "fixture"
    when = document["exportedAt"]
    if not synthetic and last["retainUntil"] <= datetime.now(UTC).timestamp() * 1000:
        raise Stopped("This evidence is past its agreed retention date.")
    runs = {}
    for entry in entries:
        if "run" in entry and entry["run"].get("startedAt"):
            runs[entry["run"]["id"]] = entry
    blocks = []
    for n, attempt in enumerate(runs.values(), 1):
        run = attempt["run"]
        tool = run.get("tool", {})
        rows = []
        for p in run["probes"]:
            b, r = p.get("browser", {}), p.get("receipt", {})
            count = (
                f"{r.get('matches')} on target · {r.get('other')} other"
                if r.get("available")
                else "Unknown"
            )
            if r.get("retryConflict"):
                count = "Hold · A retry reused a record number with different details"
            if r.get("conflict"):
                count += " · Evidence changed"
            if r.get("reused"):
                count = "Shared record · both attempts were credited with one record"
            if not synthetic:
                count += " · " + mapping_text(r)
            key = "Pending"
            if r.get("digest"):
                key = esc(r["digest"][:12])
            rows.append(
                f'<tr><th scope="row">{p["width"]} px</th><td>{browser_summary(b)}</td>'
                f"<td>{esc(count)}</td><td><code>{key}</code></td></tr>"
            )
        label = "First check" if n == 1 else f"Recheck {n - 1}"
        notice = ""
        if tool.get("runner") in {"1.0.0", "1.1.0"}:
            notice = "<p>Historical check. The extra screen sizes, text contrast and stable reply were not verified.</p>"
        elif attempt.get("review", {}).get("visualReview"):
            notice = f'<p>Reviewer confirmed the visible form and reply on {stamp(attempt["review"]["at"])}.</p>'
        if run.get("observedAt") and run.get("receiptPolicy") != receipt_policy(spec["mode"]):
            notice += "<p>Historical result only. Check both attempts together and verify the mapped test addresses for a pilot.</p>"
        if run.get("readiness"):
            ready = run["readiness"]
            notice += (f'<p>Delivery owner {esc(ready["owner"])} · Safety record {esc(ready["safetyRef"])} · '
                       f'Deletion plan {esc(ready["erasureRef"])}. Confirm removal separately.</p>')
        if attempt["status"] == "accepted":
            notice += f'<p>Review for reopened issues on {stamp(attempt["review"]["at"] + 14 * 86400000)}. Respect the original deletion date.</p>'
        blocks.append(f"""<section><p class="eyebrow">{label} · {esc(run["release"])}</p>
          <h2>{human(attempt["status"])} <span>· {human(attempt["reason"])}</span></h2>
          <div tabindex="0" role="region" aria-label="Observations for check {n}"><table>
          <thead><tr><th>Width</th><th>Browser</th><th>Test records</th><th>Receipt hash</th></tr></thead>
          <tbody>{"".join(rows)}</tbody></table></div>
          <p>Release permission <b>{esc(run["permission"])}</b> · {stamp(run.get("authorizedAt"))} to {stamp(run.get("expiresAt"))}</p>
          <p>Browser report {stamp(run.get("reportedAt"))} · Inbox observation {stamp(run.get("observedAt"))}</p>
          <p>{esc(tool.get("browser", "No browser result"))} · Runner {esc(tool.get("runner", "unknown"))}
          · {spec["windowSeconds"]} s observation window</p>{notice}</section>""")
    stamp_label = "Synthetic walkthrough" if synthetic else "Private review copy"
    note = (
        "All checks, records, repair references and reviewer decisions here are simulated. No customer or payment was involved."
        if synthetic
        else "This snapshot covers one approved preview. Check the latest revision and permissions before acting."
    )
    decision_record = last.get("review") or {}
    reference = decision_record.get("reference", "Pending")
    repair = last.get("repair") or {}
    site = "Local preview" if synthetic else spec["origin"]
    status = last["status"]
    if status in ("accepted", "verified") and last["run"].get("receiptPolicy") != receipt_policy(spec["mode"]):
        status = "unknown"
    if status in ("verified", "authorized", "awaiting", "running"):
        latest = last.get("run", {})
        if status == "running" and when >= latest.get("leaseUntil", 0):
            status = "unknown"
        elif when >= latest.get("expiresAt", 0):
            status = "unknown" if status in ("running", "awaiting") else "expired"
    title = f"{esc(spec['task'])} · {human(spec['kind'])}"
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>{title} | Lazynext verification</title><style>{STYLE}</style></head><body>
<main><header><strong>Lazynext</strong><span>{stamp_label}</span></header>
<p class="eyebrow">{stamp_label} · {esc(document["id"])}</p><h1>{title}</h1>
<p class="lead">{note}</p>
<section class="tint"><h2>{human(status)} at export</h2><p>{esc(site)}{esc(spec["path"])} · {esc(spec["form"])} → {esc(spec["destination"])}</p>
<p>Use Tab and Enter with {esc(" or ".join(spec["labels"]))} and {esc(spec["button"])}.
See “{esc(spec["confirmation"])}” and one new record in the agreed test destination at each width.</p>
<p>Designated reviewer <b>{esc(spec["reviewer"])}</b> · Latest decision reference <b>{esc(reference)}</b> ·
Draft repair <b>{esc(repair.get("reference", "None"))}</b></p></section>
{"".join(blocks) or "<p>No submitted check yet.</p>"}
<section><h2>Work recorded</h2><p>{costs["recordedRuns"]} of {last["attempts"]} attempts have a cost record.
The operator recorded {costs["humanMinutes"]} minutes and ${costs["directCents"]/100:.2f} in direct expenses.
{"Costs are still incomplete." if not work["allAttemptsCosted"] else ""}</p>
<p>{"The copy matches the supplied reference." if trusted_head is not None else "An independent copy of the reference has yet to be checked."}
Any effect on sales remains unmeasured. This report authorizes no repeat action.</p></section>
<section><h2>What still needs review</h2><p>Confirm the change with the release owner. Check related journeys, assistive technology,
messages and any processing after the observation window. A receipt hash identifies the observed set of test records.
This check covers one path, one browser engine and keyboard submissions at 390 and 1280 px. Additional display samples
use the loaded page without submitting. Physical phones, other browsers, later errors and notification delivery need separate checks.
It cannot establish accessibility conformance,
production delivery, a sale or conversion.</p><p>Stop on any unexplained external effect. Reconcile the original test
record before trying again. Only a designated reviewer can sign off.</p></section>
<footer><p>Captured {stamp(when)} · Delete by {stamp(last["retainUntil"])}</p>
<p>Protocol {PROTOCOL} · Revision {len(entries)} · {esc(spec["space"])}</p>
<p>Export digest <code>{esc(document["head"])}</code></p></footer></main></body></html>"""


STYLE = """
*{box-sizing:border-box}body{margin:0;background:#f7f8f5;color:#142824;font:16px/1.58 system-ui,sans-serif}
main{max-width:920px;margin:auto;padding:32px clamp(16px,5vw,58px) 64px}header{display:flex;gap:1em;justify-content:space-between;
align-items:center;padding:8px 0 20px;border-bottom:1px solid #baccc6;margin-bottom:44px}header strong{font-size:22px;letter-spacing:-.06em}
h1,h2{line-height:1.16;letter-spacing:-.04em;overflow-wrap:anywhere}h1{font-size:clamp(36px,6vw,60px);margin:0 0 18px}
h2{font-size:clamp(24px,3.4vw,32px);margin:4px 0 20px}h2 span,header span{color:#42665d}p{margin:10px 0;overflow-wrap:anywhere}
.lead{font-size:19px;margin-bottom:32px}.eyebrow{color:#146049;font-size:12px;font-weight:750;text-transform:uppercase;letter-spacing:.12em}
section{background:#fff;border:1px solid #cedbd5;padding:clamp(16px,4vw,32px);border-radius:16px;margin:18px 0;break-inside:avoid}
section.tint{background:#e0f1e6;border-color:#a8cdb7}div{overflow:auto}table{border-collapse:collapse;width:100%;text-align:left;
font-size:15px;min-width:480px;margin-bottom:20px}td,th{border-bottom:1px solid #d8e4df;padding:12px 8px 12px 0}th{font-weight:660}
footer{font-size:14px;margin-top:28px;color:#405b53}code{font-size:.9em}footer code{overflow-wrap:anywhere}
@media print{main{padding:0}section{border-radius:0}body{background:white;font-size:11pt}div{overflow:visible}}
"""
