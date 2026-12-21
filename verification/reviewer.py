"""Prepare a local review sheet. A downloaded choice has no signing authority."""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import secrets
from pathlib import Path

from . import PROTOCOL, RUNNER_VERSION, WIDTHS, receipt_policy
from .report import STYLE, browser_summary, current_display, decision, esc, human, mapping_text, private_file, stamp
from .transport import Client, Stopped, code, token

DRAFT = "review-draft/1"
CHOICES = {
    "verified": (
        ("accept", "Accept this test result"),
        ("reject", "Decline and keep the issue open"),
    ),
    "accepted": (("reopen", "Reopen this issue for investigation"),),
}
CSS = """
fieldset{border:0;margin:0;padding:0;min-width:0}legend{font-weight:700;margin-bottom:8px}
label{display:flex;gap:.7em;align-items:center;padding:10px 0}input,button{font:inherit}
input[type=radio]{accent-color:#07523e;width:20px;height:20px;flex-shrink:0}
input[type=text]{width:100%;padding:.65em .8em;border:1px solid #52645d;border-radius:7px}
button{display:block;color:white;background:#085641;border:0;border-radius:8px;padding:.75em 1.2em;
font-weight:650;cursor:pointer;margin-top:20px;max-width:100%}
:focus-visible{outline:3px solid #1257bc;outline-offset:4px}#result{font-weight:650}
@media print{button{display:none}}
"""
SCRIPT = """(() => {
  const button = document.getElementById("save");
  if (!button) return;
  const result = document.getElementById("result");
  button.addEventListener("click", () => {
    const choice = document.querySelector('input[name="choice"]:checked');
    const ref = document.getElementById("reference");
    if (!choice) {
      result.textContent = "Choose a decision first.";
      document.querySelector('input[name="choice"]').focus();
      return;
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(ref.value)) {
      result.textContent = "Enter a short reference code without spaces or personal details.";
      ref.focus();
      return;
    }
    const draft = {...JSON.parse(button.dataset.review), action: choice.value, reference: ref.value};
    if (draft.mode === "pilot" && choice.value === "accept") {
      const visual = document.getElementById("visual");
      if (!visual?.checked) {
        result.textContent = "Check the visible form and reply on this release before accepting.";
        visual?.focus();
        return;
      }
      draft.visualReview = true;
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], {type: "application/json"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = "decision-" + draft.issue + "-r" + draft.revision + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    result.textContent = "Draft prepared locally. No decision has been recorded or sent.";
  });
  document.querySelectorAll("input").forEach(input => input.addEventListener("input", () => {
    result.textContent = "";
  }));
  button.hidden = false;
})();"""


def identity(review: dict) -> dict:
    scope = review["scope"]
    if (
        review["protocol"] != PROTOCOL
        or scope["mode"] not in {"fixture", "pilot"}
        or not re.fullmatch(r"[0-9a-f]{64}", review["digest"])
        or type(review["revision"]) is not int
        or not 1 <= review["revision"] <= 501
    ):
        raise Stopped("Review scope or digest is invalid.")
    return {
        "protocol": DRAFT,
        "mode": scope["mode"],
        "space": code(scope["space"]),
        "issue": code(review["id"]),
        "reviewer": code(scope["reviewer"]),
        "run": code(review["run"]),
        "release": code(review["release"]),
        "digest": review["digest"],
        "revision": review["revision"],
    }


def options(review: dict):
    choices = CHOICES.get(review["status"], ())
    if not choices:
        return ()
    probes = review.get("probes") or []
    if review["status"] == "verified" and review.get("receiptPolicy") != receipt_policy(review["scope"]["mode"]):
        raise Stopped("Check both widths in one current observation before accepting.")
    if review["status"] == "verified" and (
        review.get("tool", {}).get("runner") != RUNNER_VERSION or
        not all(current_display(p.get("browser", {})) for p in probes)
    ):
        raise Stopped("Request a new display and reply check before accepting.")
    if (
        [p["width"] for p in probes] != list(WIDTHS)
        or not review.get("observedAt")
        or not review.get("reportedAt")
        or any(
            p["browser"]["signal"] != "confirmed"
            or p["browser"]["release"] != review["release"]
            or p["receipt"]["available"] is not True
            or p["receipt"].get("conflict")
            or p["receipt"].get("reused")
            or p["receipt"].get("retryConflict")
            or (review["scope"]["mode"] == "pilot" and p["receipt"].get("mapping") != "matched")
            or p["receipt"]["matches"] != 1
            or p["receipt"]["other"] != 0
            for p in probes
        )
    ):
        raise Stopped(
            "The observations do not support this state. Request a new review."
        )
    return choices


def sheet(review: dict) -> str:
    """No network, live controls, credentials, service URLs, raw traces or cost data."""
    scope = review["scope"]
    sample = scope["mode"] == "fixture"
    supplied = "Synthetic example" if sample else "Private copy"
    title = {
        "verified": "Review the test result",
        "accepted": "This result was accepted",
        "blocked": "Keep the issue open",
        "reopened": "Investigate the new evidence",
    }.get(review["status"], "Review is pending")
    choices = options(review)
    panels = []
    for p in review.get("probes", []):
        observed = p.get("browser", {})
        receipt = p.get("receipt", {})
        label = observed.get("labelIndex")
        name = (
            scope["labels"][label]
            if type(label) is int and 0 <= label < len(scope["labels"])
            else "Unconfirmed"
        )
        count = (
            f"{receipt['matches']} matching · {receipt['other']} other"
            if receipt.get("available")
            else "Unknown"
        )
        if not sample:
            count += " · " + mapping_text(receipt)
        if receipt.get("conflict"):
            count += " · Previous evidence changed"
        panels.append(
            f'<tr><th scope="row">{p["width"]} px</th><td>{esc(name)}</td>'
            f"<td>{browser_summary(observed)}</td><td>{esc(count)}</td></tr>"
        )
    table = (
        (
            '<div role="region" tabindex="0" aria-label="Test results at both widths"><table>'
            '<thead><tr><th scope="col">Width</th><th scope="col">Field label</th>'
            '<th scope="col">Keyboard test</th><th scope="col">Test inbox</th></tr></thead>'
            "<tbody>" + "".join(panels) + "</tbody></table></div>"
        )
        if panels
        else "<p>No browser result yet.</p>"
    )
    action = "<p>There is no decision to record on this copy.</p>"
    if choices:
        metadata = esc(json.dumps(identity(review), separators=(",", ":")))
        radios = "".join(
            f'<label><input type="radio" name="choice" value="{key}">{text}</label>'
            for key, text in choices
        )
        warning = (
            "This is a practice decision. Its file cannot be recorded on a pilot."
            if sample
            else "Only the named reviewer can record a decision using a separate credential and the current evidence digest."
        )
        visual = ""
        if not sample and review["status"] == "verified":
            visual = ('<label><input type="checkbox" id="visual">To accept, I checked the visible label, '
                      'typed text, button and reply on this exact version using approved evidence. '
                      'I found no conflicting message.</label>')
        action = f"""<p>{warning} Keep the draft private and delete it by the agreed date.</p>
<fieldset><legend>Choose one response</legend>{radios}</fieldset>{visual}
<label for="reference">Decision reference</label>
<input id="reference" type="text" autocomplete="off" maxlength="63" spellcheck="false" aria-describedby="hint">
<p id="hint">Use a separate record ID such as <code>decision-18</code>. Leave out personal details and secrets.</p>
<button id="save" type="button" hidden data-review="{metadata}">Save a local draft</button>
<p role="status" id="result"></p><noscript>Use the reviewer command to record your decision. A local draft needs JavaScript.</noscript>"""
    note = (
        "All evidence is simulated. This example has no client or live subscription."
        if sample
        else "Check the agreed preview and release with its owner. This private file cannot refresh itself."
    )
    script_hash = base64.b64encode(hashlib.sha256(SCRIPT.encode()).digest()).decode()
    site = "Local preview" if sample else scope["origin"]
    review_ref = (review.get("review") or {}).get("reference", "Pending")
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-{script_hash}'; base-uri 'none'; form-action 'none'">
<title>{title} · {esc(review["id"])} | Lazynext</title><style>{STYLE}{CSS}button[hidden]{{display:none}}</style></head><body>
<main><header><strong>Lazynext</strong><span>{supplied}</span></header>
<p class="eyebrow">{esc(review["id"])} · {esc(review.get("release", "Pending"))} · Revision {esc(review["revision"])}</p>
<h1>{title}</h1><p class="lead">{note}</p>
<section class="tint"><h2>{human(review["status"])} <span>· {esc(review["title"])}</span></h2>
<p>{esc(review["next"])}</p><p>Reviewer <strong>{esc(scope["reviewer"])}</strong> · Prior decision {esc(review_ref)}</p></section>
<section><h2>What was agreed</h2><p>{esc(site)}{esc(scope["path"])} · Form {esc(scope["form"])} · Ticket {esc(scope["task"])}</p>
<p>Tab to {esc(" or ".join(scope["labels"]))}, enter a synthetic address, then use Enter on {esc(scope["button"])}.
Look for “{esc(scope["confirmation"])}” and one matching record per width in <b>{esc(scope["destination"])}</b>.</p>
{table}<p>Browser result {stamp(review.get("reportedAt"))} · Inbox result {stamp(review.get("observedAt"))} · Observation window {scope["windowSeconds"]} s.</p>
<p>Only 390 and 1280 px allow a submission. Extra display samples use the same page. Real phones, other browsers, later changes and email delivery need separate checks.</p>
<p>Run permission ends {stamp(review.get("expiresAt"))}. Check the current version before acting. Do not submit again to make your decision.</p></section>
<section><h2>Your decision</h2>
<p>Review any later events, assistive technology findings and other required paths. A decision covers this test only. It cannot deploy a release, authorize a payment or establish compliance.</p>
{action}</section><footer>Evidence digest <code>{esc(review["digest"])}</code>
<p>Retention ends {stamp(review.get("retainUntil"))}. Close this page and delete local copies when required.</p></footer></main>
<script>{SCRIPT}</script></body></html>"""


def record(
    client: Client,
    draft: dict,
    head: str,
    confirm: str,
    reviewer: str,
    *,
    reference: str,
) -> dict:
    """The reviewer supplies separate, trusted values before any action can be written."""
    if (
        not isinstance(draft, dict)
        or draft.get("protocol") != DRAFT
        or draft.get("mode") != client.mode
    ):
        raise Stopped("Incorrect draft type or environment.")
    if (
        not re.fullmatch(r"[0-9a-f]{64}", head)
        or draft.get("digest") != head
        or type(draft.get("revision")) is not int
        or draft.get("action") != confirm
        or draft.get("reviewer") != code(reviewer)
        or draft.get("reference") != code(reference)
        or client.space != draft.get("space")
    ):
        raise Stopped(
            "The independent digest, reviewer, space or intended decision differs."
        )
    current = client.get("review", code(draft.get("issue")))
    visual = client.mode == "pilot" and confirm == "accept"
    if visual and draft.get("visualReview") is not True:
        raise Stopped("Visual review is required before pilot acceptance.")
    expected = identity(current) | {"action": confirm, "reference": reference}
    if visual:
        expected["visualReview"] = True
    if (
        draft != expected
        or not secrets.compare_digest(current["digest"], head)
        or confirm not in dict(options(current))
    ):
        raise Stopped("Evidence changed. Inspect a fresh copy before deciding.")
    return decision(
        client,
        current["id"],
        confirm,
        run=current["run"],
        revision=current["revision"],
        reviewer=reviewer,
        reference=reference,
        visual_review=visual,
    )


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest="command", required=True)
    demo = commands.add_parser("demo", help="Prepare an isolated example")
    prepare = commands.add_parser(
        "prepare", help="Read one review and prepare a private local page"
    )
    prepare.add_argument("issue")
    for cmd in (demo, prepare):
        cmd.add_argument("--out", required=True, type=Path)
    save = commands.add_parser(
        "record",
        help="Check a pilot draft and record the current reviewer's explicit choice",
    )
    save.add_argument("file", type=Path)
    for name in ("head", "reference", "reviewer"):
        save.add_argument("--" + name, required=True)
    save.add_argument(
        "--confirm", required=True, choices=["accept", "reject", "reopen"]
    )
    args = cli.parse_args()
    try:
        if args.command == "demo":
            from .browser import run_browser
            from .fixtures import fixture
            from .receipts import observe

            with fixture(stored=True) as f:
                issue = "WEB-41"
                f.propose(issue)
                f.approve(issue, 1)
                run_browser(f.client("browser"), issue, f.preview)
                observe(
                    f.client("receiver"), issue, f.inbox, f.site.sink_key, "qa-list"
                )
                private_file(args.out, sheet(f.client("reviewer").get("review", issue)))
                print("Practice page saved. No reviewer decision recorded.")
            return
        client = Client(
            os.environ.get("DELIVERY_URL", ""),
            "pilot",
            os.environ.get("DELIVERY_SPACE", ""),
            token(os.environ.get("DELIVERY_REVIEWER_TOKEN", "")),
        )
        if args.command == "prepare":
            current = client.get("review", code(args.issue))
            private_file(args.out, sheet(current))
            print(
                "Private snapshot saved. Keep an independent reference to this digest."
            )
            print(current["digest"])
            return
        if args.file.stat().st_size > 4096:
            raise Stopped("Oversized draft.")
        draft = json.loads(args.file.read_bytes())
        result = record(
            client,
            draft,
            args.head,
            args.confirm,
            args.reviewer,
            reference=args.reference,
        )
        print(json.dumps(result))
    except Stopped as exc:
        cli.exit(2, f"Stopped. {exc}\n")
    except (
        ValueError,
        OSError,
        KeyError,
        TypeError,
        IndexError,
        AttributeError,
        RecursionError,
        OverflowError,
    ):
        cli.exit(
            2,
            "Stopped. Check the private input, environment and fresh output location.\n",
        )


if __name__ == "__main__":
    main()
