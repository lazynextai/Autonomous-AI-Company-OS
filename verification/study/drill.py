"""A shuffled practice set from disposable forms. No field data, names or model calls."""
from __future__ import annotations

import html
import json
import secrets
from pathlib import Path

from .. import RECEIPT_POLICY, WIDTHS
from ..browser import launch, run_browser
from ..fixtures import fixture
from ..receipts import observe
from ..transport import Stopped
from .fieldbook import _page

# These are fixed, independently described exercises. Never substitute a study input.
CASES = {
    "redesign": ("verified", "The new layout preserved both confirmations and matching records."),
    "nested_button": ("verified", "The extra styling inside the button did not change delivery."),
    "retry_notification": ("verified", "Two notices for the same saved record still count as one record."),
    "new_layout": ("verified", "The changed grouping still worked at both tested sizes."),
    "control": ("verified", "Both confirmations and both records match."),
    "inbox_offline": ("unknown", "The list was unavailable. A missing observation cannot prove a missing signup."),
    "silent_drop": ("blocked", "Both screens said success. The list was readable and empty."),
    "duplicate": ("blocked", "Each submission made two different records. One is allowed."),
    "misroute": ("blocked", "A record reached a different list."),
    "confirmation_delay": ("blocked", "A success message changed to an error."),
    "removed_from_tab": ("blocked", "The keyboard skipped the field. The check stopped before submission."),
    "wrong_form": ("blocked", "The form pointed at a different action. The check stopped before submission."),
}
SIGNS = {
    "confirmed": "Success appeared and stayed visible",
    "confirmation_changed": "Success changed to an error",
    "unreachable": "Keyboard could not reach the field",
    "wrong_form": "Form pointed at a different action",
}


def measure():
    from playwright.sync_api import sync_playwright

    results = []
    with sync_playwright() as api:
        browser = launch(api)
        try:
            with fixture(limit=len(CASES)) as f:
                for idx, (case, (target, reason)) in enumerate(CASES.items()):
                    issue = f"Practice-{idx}"
                    f.site.scenario = case
                    f.site.release = f"build-{idx}"
                    f.site.inbox_online = case != "inbox_offline"
                    f.propose(issue)
                    f.approve(issue, 1)
                    run_browser(f.client("browser"), issue, f.preview, browser)
                    observe(f.client("receiver"), issue, f.inbox, f.site.sink_key, "qa-list")
                    review = f.client("reviewer").get("review", issue)
                    if (review["status"] != target or review["receiptPolicy"] != RECEIPT_POLICY
                            or [p["width"] for p in review["probes"]] != list(WIDTHS)):
                        raise Stopped("Check the built-in practice cases against the local reviewer.")
                    cards = []
                    for p in review["probes"]:
                        signal, r = p["browser"]["signal"], p["receipt"]
                        if signal not in SIGNS:
                            raise Stopped("Review this new browser observation privately.")
                        screen = SIGNS[signal]
                        count = (f'{r["matches"]} matching · {r["other"]} elsewhere'
                                 if r["available"] else "List unavailable")
                        cards.append(f'{p["width"]} px · {screen} · {count}')
                    results.append((cards, target, reason))
        finally:
            browser.close()
    return results


def pages(results):
    if len(results) != len(CASES) or [(k, r) for _, k, r in results] != list(CASES.values()):
        raise Stopped("Regenerate the complete set of practice cases.")
    deck = list(results)
    secrets.SystemRandom().shuffle(deck)
    tag = secrets.token_hex(16)
    cards = []
    key = []
    for i, (steps, answer, reason) in enumerate(deck, 1):
        key.append([answer, reason])
        cards.append(f"""<article class="panel" data-card hidden>
<h2 tabindex="-1">Repair {i} of {len(deck)}</h2>
<ul>{"".join("<li>" + html.escape(s) + "</li>" for s in steps)}</ul>
<div class="row"><button data-answer="verified">Ready for review</button>
<button data-answer="blocked">Needs repair</button>
<button data-answer="unknown">Missing evidence</button></div></article>""")
    top = f'<header class="top"><strong>Private practice · Invented forms</strong><span>{len(deck)} repairs</span></header>'
    page = _page("Your first look", f"""{top}<main id="main" tabindex="-1">
<p class="kicker">Independent practice</p><h1>Would you hand this back?</h1>
<p class="lead">Check both sizes. Look for a steady success message and exactly one matching signup at each size. A signup elsewhere, an unusable form or a changing message needs repair. An unreadable list leaves the result open.</p>
<section class="panel" id="intro"><h2>Make your own decision</h2>
<p>Each choice is final for this round. You’ll see no product names or suggested answers. Allow a few minutes. Nothing you choose can approve real work.</p>
<button id="begin" class="primary">Start practice</button></section>
{"".join(cards)}
<section class="panel" id="finish" hidden><h2 tabindex="-1">Keep your answers</h2>
<p>Save your file. The person holding the separate answer sheet can check it on this device. Only the round number, choices and elapsed time are included. Nothing is uploaded.</p>
<button id="save" class="primary">Save practice choices</button></section>
<noscript>Open in a browser with JavaScript to try the practice.</noscript></main>""", _script("drill.js", tag))
    score = _page("Check practice choices", f"""{top}<main id="main" tabindex="-1">
<p class="kicker">Coordinator only</p><h1>Check the review</h1>
<p class="lead">Keep this page separate until the reviewer has finished. Use only the practice choices saved from the matching round.</p>
<section class="panel"><h2>Open one result</h2>
<label>Practice choices<input id="choices" type="file" accept=".json"></label>
<p id="feedback" role="status" aria-atomic="true"></p></section>
<section class="panel" id="results" hidden><h2 id="title" tabindex="-1"></h2>
<p id="numbers"></p><ol id="explain"></ol></section>
<p>The cases come from a teaching set. This cannot measure customer demand, certify an independent study or authorize work.</p>
</main>""", _script("grade.js", tag, key))
    return page, score


def _script(filename, tag, key=None):
    script = Path(__file__).with_name(filename).read_text()
    config = json.dumps({"id": tag, "answers": key}, ensure_ascii=True).replace("<", "\\u003c")
    return f'<script id="round" type="application/json">{config}</script><script>{script}</script>'
