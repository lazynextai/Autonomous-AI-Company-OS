"""Prepare a private, disconnected founder kit using only built-in exercises."""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import re
from collections import Counter
from datetime import date
from pathlib import Path

from . import RUNNER_VERSION
from .closeout import check, report
from .demo import through_removal
from .history import history, render as history_page
from .experiment import write_exercise
from .fixtures import ROOT
from .outcome_tools import outcome_tool
from .report import handover, private_file, verify
from .study.fieldbook import _page, candidates, fieldbook
from .study import drill
from .study.schema import Invalid, empty
from .transport import Stopped
from .work import work_record


def guide(title, intro, body, script=""):
    return _page(
        title,
        f"""
    <header class="top"><div class="word">Lazynext <span>/ Founder guide</span></div>
    <strong>Private · Offline</strong></header><main id="main" tabindex="-1">
    <p class="kicker">Supervised release reviews</p>
    <h1>{html.escape(title)}</h1><p class="lead">{html.escape(intro)}</p>{body}
    <p>These files make no automatic contact. Store your work privately. Protect downloaded copies and observe the agreed deletion date.</p>
    </main>""",
        script,
    )


def owner_trial(entries):
    """A clean practice decision with one timed attempt and no external effect."""
    attempts = {}
    for e in entries:
        if e.get("run", {}).get("observedAt"):
            attempts[e["run"]["id"]] = e
    if len(attempts) != 2 or entries[-1]["spec"]["mode"] != "fixture":
        raise Stopped("This exercise requires the two built-in preview examples.")
    cards = []
    for i, e in enumerate(attempts.values(), 1):
        points = e["run"]["probes"]
        if [p["browser"]["signal"] for p in points] != ["confirmed"] * 2 or [
            p["receipt"]["matches"] for p in points
        ] != [i - 1] * 2:
            raise Stopped("The example observations changed.")
        label = html.escape(e["run"]["release"])
        rows = "".join(
            f"<li>{p['width']} px · Page said subscribed · {p['receipt']['matches']} matching test records</li>"
            for p in points
        )
        cards.append(
            f'<section class="panel"><h3>Version {label}</h3><ul>{rows}</ul></section>'
        )
    return guide(
        "Which repair is ready for a person to review?",
        "Try one decision without help. Only two versions of an invented signup are in scope. This exercise creates no new submissions.",
        f"""
<section class="panel"><h2>What the owner agreed</h2>
<p>Look for one and only one record at each tested size in the separate test list. Keep a change on hold if any record is missing. Never release the website from this exercise.</p>
<button type="button" id="begin" class="primary">Start the task</button></section>
<div id="trial" hidden><div class="pair">{"".join(cards)}</div>
<form id="decision" class="panel"><h2 tabindex="-1" id="question">What would you do?</h2>
<label>Version to send for independent review<select id="which" required>
<option value="">Choose an answer</option><option value="a">First only</option>
<option value="b">Second only</option><option value="both">Both</option><option value="neither">Neither</option></select></label>
<label>What does this establish?<select id="scope" required>
<option value="">Choose an answer</option><option value="sale">A sale was saved</option>
<option value="email">Someone received an email</option><option value="preview">Only the approved test route matched</option></select></label>
<button type="submit" class="primary">Record my practice decision</button></form></div>
<section class="panel" aria-live="polite" id="outcome" hidden><h2 id="result" tabindex="-1"></h2><p id="elapsed"></p>
<p>Both versions displayed success. The first produced no matching records. Only the second produced one record at each width.
A person still needs to consider the visual checks, the limits and any later evidence. Nothing was sent, released or charged.</p>
<p>Record the first attempt, help received, any errors and the time in the owner study. This task alone cannot count as a return or payment.</p></section>
""",
        """<script>
const byId = id => document.getElementById(id)
let start
byId('begin').onclick = () => {
  if (start !== undefined) return
  start = performance.now()
  byId('begin').hidden = true
  byId('trial').hidden = false
  byId('question').focus()
}
byId('decision').onsubmit = event => {
  event.preventDefault()
  if (start === undefined || byId('decision').hidden) return
  const seconds = Math.ceil((performance.now()-start)/1000)
  const correct = byId('which').value === 'b' && byId('scope').value === 'preview'
  byId('result').textContent = correct ? 'You matched the observed evidence.' : 'Review the two test records again.'
  byId('elapsed').textContent = 'Decision time on this page was ' + seconds + ' seconds. Include setup and review when measuring the whole task.'
  byId('decision').hidden = true
  byId('outcome').hidden = false
  byId('result').focus()
}
</script>""",
    )


def opportunity():
    return guide(
        "What would make an agency buy?",
        "Ask about the last repair before showing our example. Count one agency once, even when a reviewer and a budget owner both join.",
        """
<section class="panel"><h2>Choose the first 20 conversations</h2>
<ul><li>Eight agencies on a care plan. Ask which regular check still needs a person.</li>
<li>Six teams doing difficult repairs. Ask who settles a disputed fix.</li>
<li>Six integration or migration teams. Ask which record should change and where.</li></ul>
<p>Start with agencies caring for 20 to 100 sites, at least ten similar forms and weekly or monthly changes.
Look for a fixed maintenance fee, recent unpaid rework, one email-only signup, a private preview and a separate test list.
Include teams that already have good tools. Record refusals and no-incident replies.</p></section>
<section class="panel"><h2>Questions for the reviewer</h2>
<ol><li>When did a form look fixed but need a second check? What happened? “Never” is a useful answer.</li>
<li>Who noticed? What did you have to redo for free? Which tool did you already use? What did the work cost?</li>
<li>Can the client approve a private copy with invented signups and no real contact? Who could stop the test? Who would decide and confirm removal?</li>
<li>After their story, show <a href="Example.html">the two-version example</a>. Ask what it leaves unanswered.</li>
<li>Would you pay $450 for two supervised reviews? Who controls that budget? When could they decide? What would make you pay again?</li></ol></section>
<section class="panel"><h2>Suggested company description</h2>
<p>We help web agencies check a repaired signup before release. We check an approved preview at two screen sizes. Your reviewer can see whether the separate test list saved a different record for each attempt with the right address. We need separate written permission to recheck those records together during the agreed review window.</p>
<h2>Offer for discussion</h2><p>One agency, one private preview and one isolated test list. Up to three email-only signup forms. Two reviews in 30 days and a closing conversation for a proposed $450. Checking a repair uses a review. Each version needs written permission. Your reviewer decides.</p>
<p>No customer messages, live contacts, automatic renewal or deployment. If your existing tool does the same job well, keep it. Without an isolated destination, offer only a separate, read-only keyboard review with delivery unverified.</p>
<p>Adapt this draft only for an approved channel. The workbook never contacts a prospect.</p></section>
<section class="panel"><h2>When to stop</h2>
<ul><li>Fewer than eight recent costly incidents among 20 qualified agencies. Pause feature work and look for a different costly problem.</li>
<li>Fewer than five written permissions. Test a customer-run, read-only check. Do not claim delivery.</li>
<li>A cheaper method performs equally well. Use it and charge only for exceptional work buyers value.</li>
<li>One-off orders only. Treat sales as project work. Ask what could trigger a repeat order.</li>
<li>Three paying buyers fund the same next step. Consider one new isolated experiment, subject to fresh permission.</li>
<li>Ten buyers return and delivery costs fall. Check retention, sales costs and independent setups before trying a portfolio price.</li></ul></section>
""",
    )


def trust():
    return guide(
        "Before using any client material",
        "Stop if there is an unresolved privacy issue, missing authority or any uncertainty about who owns the work.",
        """
<section class="panel"><h2>Check earlier payments privately</h2>
<p>A blank study does not show whether anyone has paid. Use the company's approved financial records.
Match each signed agreement to a real company receipt and cleared funds. Subtract refunds. Exclude tests, letters, internal transfers and conditional amounts.
Keep bank statements and invoices out of this folder. Enter only the amounts and short private references in the ledger. Leave uncertain figures blank.</p>
<h2>Before access</h2>
<ul><li>Confirm the incident and access review with the authorized owner. Keep the reporting decision and record private. Resolve service ownership, software rights and contributor terms before distribution.</li>
<li>Agree on the affected version, exact form, permitted actions, access dates, owner, independent reviewer, emergency stop, cost limits and deletion deadline. Confirm where work runs. A sleeping computer may pause a check.</li>
<li>Get separate written approval for repeat checks. Opening, refreshing or downloading an approved job can read all expected entries again. Agree on the version, list, roles, deadline and stop procedure. These checks submit nothing.</li>
<li>Require a separate client workspace. Use the actual routing decision on an isolated preview. Verify the final saved address comes from the subscriber. A copy of the input could hide an error. Replace only the final action. Disable every real send, analytics event, billing action and downstream workflow.</li>
<li>Rehearse interruption, export, revoked access, erasure and a disconnected restore with invented data. Check another organization cannot read the workspace. No private URL goes into the public scanner.</li></ul></section>
<section class="panel"><h2>At the decision</h2>
<p>Check the visible label, field, button and final reply. Look at the layout on narrow and large screens. Check the exact build, time window, destination and one distinct record per attempt in the same reading. Check each saved test address. If it is wrong, hold for a fix. If the comparison is missing, ask for evidence. If later evidence changes, reopen the handover. Stop after an unexpected effect, a conflicting result, an unproved pass or a critical error. Never replay an uncertain action just to get a pass.</p>
<p>Review accepted fixes again after 14 days without extending retention. Obtain new authority for a repair. Confirm no access remains, remove test records and private copies on time, and account for logs, backups and exports separately.</p></section>
<section class="panel"><h2>Before expanding</h2>
<p>Arrange an independent review of access, retention, incident handling, restore evidence, service commitments and source rights before promising them. Require an accountable sponsor and paid evaluation before offering enterprise access. Pay relevant accessibility specialists and people with disabilities for approved participation. Never present an automated score as a certification.</p>
<p>Keep automatic sending, new integrations, advertising, new AI roles and additional dashboards outside this experiment.</p></section>
""",
    )


def worksheet():
    """Render the controlled local worksheet as plain text, lists and tables."""
    source = (ROOT / "docs/delivery/pilot-scope.md").read_text()
    body = [
        '<button type="button" class="primary" id="print">Print a private copy</button>'
    ]
    section = table = False
    table_count = 0
    for line in source.splitlines()[1:]:
        text = (
            html.escape(re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", line))
            .replace("**", "")
            .replace("`", "")
        )
        if table and not text.startswith("|"):
            body.append("</tbody></table></div>")
            table = False
        if text.startswith("## "):
            if section:
                body.append("</section>")
            section = True
            body.append(f'<section class="panel"><h2>{text[3:]}</h2>')
        elif text.startswith("- [ ] "):
            body.append(
                f'<p><label style="display:block"><input type="checkbox" style="min-height:1rem;margin-right:.7rem">{text[6:]}</label></p>'
            )
        elif text.startswith("|"):
            cells = [s.strip() for s in text.split("|")[1:-1]]
            if all(re.fullmatch("-+", s) for s in cells):
                continue
            if not table:
                table_count += 1
                body.append(
                    f'<div class="scroll" role="region" aria-label="Worksheet table {table_count}" tabindex="0"><table><thead><tr>'
                )
                body.extend(f'<th scope="col">{value}</th>' for value in cells)
                body.append("</tr></thead><tbody>")
                table = True
            else:
                body.append(f'<tr><th scope="row">{cells[0]}</th>')
                body.extend("<td>" + (v or "____________") + "</td>" for v in cells[1:])
                body.append("</tr>")
        elif text:
            body.append(f"<p>{text}</p>")
    if table:
        body.append("</tbody></table></div>")
    if section:
        body.append("</section>")
    return guide(
        "Agree on the work before access",
        "Print this blank worksheet for an authorized discussion. Check marks stay on this page only. A mark cannot authorize a test or a charge.",
        "".join(body),
        """<script>document.getElementById('print').onclick = () => window.print()</script>""",
    )


def handover_practice():
    """Keep the invented decision exercise usable on a disconnected laptop."""
    directory = ROOT / "marketing/public"
    source = (directory / "handover.html").read_text()
    sections = re.findall(r'<main class="wrap" id="main" tabindex="-1">.*?</main>', source, re.S)
    if len(sections) != 1 or sections[0].count('id="address-check"') != 1:
        raise Stopped("Regenerate the public practice examples before building the kit.")
    main = (sections[0].replace('href="/retry"', 'href="Retry.html"')
            .replace('href="/pilot"', 'href="Scope.html"')
            .replace('href="/benchmark#whole-set"', 'href="Checks.html"')
            .replace('href="/benchmark#addresses"', 'href="Checks.html#addresses"'))
    if re.search(r'\b(?:src|action)=|href="(?:/|https?:)|<(?:iframe|script|form)\b', main, re.I):
        raise Stopped("The handover practice copy must work offline.")
    css = "\n".join((directory / name).read_text() for name in ("site.css", "handover.css"))
    script = (directory / "handover.js").read_text()
    if re.search(r"</script|\bfetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|sendBeacon", script, re.I):
        raise Stopped("Check the handover practice script before packaging.")
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Handover practice | Lazynext</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>{css}</style></head><body><a class="skip" href="#main">Skip to practice</a>
<header class="wrap top"><a href="Start.html">Founder guide</a>
<a href="#address-check">Try a mix-up</a></header>
{main}
<script>{script}</script></body></html>"""


def retry_practice():
    """Assemble the same lab with no external scripts or network capability."""
    directory = ROOT / "marketing/public"
    source = (directory / "retry.html").read_text()
    sections = re.findall(r'<main class="wrap" id="main" tabindex="-1">.*?</main>', source, re.S)
    if len(sections) != 1 or sections[0].count('id="retry-lab"') != 1:
        raise Stopped("Regenerate the retry example before building the kit.")
    main = (sections[0].replace('href="/handover"', 'href="Handover.html"')
            .replace('href="/benchmark#retry-evidence"', 'href="Checks.html#retry-evidence"')
            .replace('href="https://github.com/lazynextai/Autonomous-AI-Company-OS/blob/main/docs/delivery/order-check.md"',
                     'href="Checks.html#retry-guide"'))
    if re.search(r'\b(?:src|action)=|href="(?:/|https?:)|<(?:iframe|script|form)\b', main, re.I):
        raise Stopped("The signup order example must work offline.")
    css = "\n".join((directory / name).read_text() for name in ("site.css", "retry.css"))
    parts = []
    for name in ("order-engine.js", "order-examples.js", "order-overlap.js", "retry.js"):
        part = (directory / name).read_text()
        part = re.sub(r"^import \{[^{}]+\} from '\./order-(?:engine|examples|overlap)\.js';$", "", part, flags=re.M)
        parts.append(re.sub("^export ", "", part, flags=re.M))
    script = "\n".join(parts)
    if re.search(r"</script|\b(?:import|export|fetch|XMLHttpRequest|localStorage|sessionStorage|sendBeacon)\b", script, re.I):
        raise Stopped("Check the signup order scripts before packaging.")
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Retry a signup | Lazynext</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>{css}</style></head><body><a class="skip" href="#main">Skip to practice</a>
<header class="wrap top"><a href="Start.html">Founder guide</a>
<a href="#retry-lab">Try the repair</a></header>
{main}
<script type="module">{script}</script></body></html>"""


def regression():
    data = json.loads((ROOT / "marketing/public/benchmark.json").read_text())
    if (
        data["runner"] != RUNNER_VERSION
        or data["external_clients"]
        or data["human_reviews"]
    ):
        raise Stopped("Refresh the isolated comparison before creating a kit.")
    samples = {row["case"]: row for row in data["one_run"]}
    names = {
        "control": "Original signup",
        "button_colour": "Button text blends into its background",
        "label_colour": "Field label blends in",
        "confirmation_colour": "Unreadable reply",
        "confirmation_delay": "Error after 1.8 seconds",
        "temporary_error": "An error appears briefly",
        "thin_contact": "Form hidden at 768 pixels",
        "small_phone": "Button hidden at 340 pixels",
        "desktop_menu": "Form hidden at 1440 pixels",
        "complex_button": "Button over an image",
        "consent_field": "A required extra checkbox",
        "silent_drop": "Confirmation without a test record",
        "retry_notification": "Repeated receipt for one action",
        "renamed": "An approved alternative label",
        "moved": "Control moved",
        "ambiguous_button": "Two similar buttons",
        "wrong_form": "A different form",
    }
    counts = Counter(row["decision"]["journey"] for row in samples.values())
    outcomes = {
        "blocked": "Blocked",
        "unknown": "Needs review",
        "verified": "Test matched",
    }
    rows = []
    for name, label in names.items():
        row = samples[name]
        result = outcomes[row["decision"]["journey"]]
        rows.append(
            f"<tr><th scope='row'>{label}</th><td>{result}</td><td>{int(row['submissions'])}</td></tr>"
        )
    return guide(
        "What the checks can catch",
        "The examples are deliberately constructed. They help us find mistakes in our own software. No real agency or client was tested.",
        f"""
<ol class="dates"><li><b>{len(samples)}</b>Examples per round</li><li><b>{counts["verified"]}</b>Matched</li>
<li><b>{counts["blocked"]}</b>Blocked</li><li><b>{counts["unknown"]}</b>Need review</li></ol>
<section class="panel"><h2>Selected examples</h2>
<p>Each of {int(data["repeats"])} rounds used the same cases. Only two sizes may submit invented signups. The three extra sizes check the display without another submission. Confirmations are observed for {int(data["confirmation_ms"]) / 1000:g} seconds.</p>
<div class="scroll" role="region" aria-label="Examples" tabindex="0"><table>
<thead><tr><th scope="col">What changed</th><th scope="col">Decision</th><th scope="col">Test submissions</th></tr></thead>
<tbody>{"".join(rows)}</tbody></table></div>
<p>The combined checklist also passed no known broken examples. Compare against a separately written check on unfamiliar, permitted sites before claiming an advantage.</p>
<p>Physical phones, assistive technology, later failures, real email and sales remain separate questions. The reviewer makes the final decision.</p></section>
<section class="panel" id="retry-evidence"><h2>When a retry is refused</h2>
<p>The <a href="Retry.html">signup lab</a> tests the order of two, four or six invented signups with up to one retry. With six signups, 10,800 of 15,840 orders in the first example try the wrong list. The final records still match in all of them. The partial fix causes 4,320 different orders to fail. These are examples we designed. An independent check of every attempt could catch them too.</p>
<p id="retry-guide"><strong>For developers.</strong> Save an order on your device. In a trusted copy of the project use <code>node worker/scripts/order-check.mjs order.json</code> to replay it against the sample. Read <code>docs/delivery/order-check.md</code> before replacing the sample with your own offline function. The test file contains no site, email address or real record. It cannot approve a handover.</p></section>
<section class="panel" id="addresses"><h2>When the counts look right</h2>
<p>We rearranged the addresses across two, four or six invented entries in all 746 possible ways. Just three kept every address in place. A direct comparison and the Lazynext check both held all 743 mix-ups. A count or record number alone missed them all.</p>
<p>Each agency needs to check the final saved test address. If its connection just repeats the input, it can hide the mistake. Ask the owner to show that a deliberate change reaches the check before relying on it.</p>
<p><a href="Handover.html#address-check">Compare the letters</a> or <a href="Handover.html">try the seven review decisions</a>. No real signup, approval or message.</p></section>
""",
    )


def price_sheet():
    """Work out where buyer value, realistic service capacity and costs overlap."""
    def inputs(group):
        return "".join(
            f'<label>{title}<input id="{key}" type="number" min="{low}" max="{high}" '
            f'step="{step}" required autocomplete="off"></label>'
            for key, title, low, high, step in group
        )

    def terms(group):
        return "<dl>" + "".join(
            f'<div><dt>{title}</dt><dd id="out-{key}"></dd></div>' for key, title in group
        ) + "</dl>"

    def bar(key, label, color):
        return f"""<div class="price-bar">
        <div class="row"><span>{label}</span><b id="num-{key}"></b></div>
        <div class="scale" aria-hidden="true"><div id="bar-{key}" style="background:{color}"></div></div></div>"""

    buyer = inputs([
        ("fee", "Fee for both reviews ($)", .01, 1000000, .01),
        ("rate", "Agency cost per hour ($)", 0, 100000, .01),
        ("saved", "Total agency minutes saved after setup", 0, 60000, 1),
        ("benefit", "Other proven savings ($)", 0, 1000000, .01),
        ("share", "Share the agency keeps (%)", 0, 100, .01),
    ])
    company = inputs([
        ("effort", "Our minutes per package, including follow-up", 1, 60000, 1),
        ("cost", "Our full cost per hour ($)", 0, 100000, .01),
        ("other", "Other direct cost per package ($)", 0, 1000000, .01),
        ("card", "Fee for processing payments (%)", 0, 100, .01),
        ("refund", "Share of sales refunded (%)", 0, 100, .01),
        ("gross", "Gross margin target (%)", 0, 100, .01),
    ])
    month = inputs([
        ("sales", "Packages ordered this month", 0, 100000, 1),
        ("available", "Delivery hours available this month", 0, 10000000, 1),
        ("win", "Cost to win one sale ($)", 0, 1000000, .01),
        ("overhead", "Monthly overhead ($)", 0, 100000000, .01),
        ("operating", "Operating margin target (%)", 0, 100, .01),
    ])
    prices = terms([
        ("value", "Agency savings before paying"),
        ("buyerLeft", "Agency savings after paying"),
        ("extra", "More value needed to leave the agency its share"),
        ("ceiling", "Maximum price for the agency"),
        ("grossFloor", "Minimum for gross margin"),
        ("operatingFloor", "Minimum for operating margin"),
        ("floor", "Minimum for both goals"),
    ])
    operations = terms([
        ("direct", "Direct cost before payment fees"),
        ("minutes", "Maximum time at the gross margin target"),
        ("capacity", "Packages the team could deliver"),
        ("volume", "Packages delivered out of orders"),
        ("grossMargin", "Gross margin after delivery costs"),
        ("operatingMargin", "Operating margin after sales and overhead"),
        ("monthly", "Operating profit or loss for the month"),
        ("breakeven", "Packages to cover all monthly costs"),
    ])
    directory = ROOT / "verification/study"
    script = (directory / "price-window.js").read_text().replace("export function ", "function ")
    script += "\n" + (directory / "price-sheet.js").read_text()
    return guide(
        "Can this price work for both sides?",
        "Try a month of one-off review packages. These are made-up examples. Nothing here records a sale, changes a price or predicts profit.",
        f"""
<div class="row price-options" role="group" aria-label="Example assumptions">
  <button data-preset="sample">Proposed $450 fee</button>
  <button data-preset="faster">Less work, bigger saving</button>
  <button data-preset="difficult">Extra work and refunds</button>
  <button data-preset="quiet">Zero orders</button>
</div>
<p id="problem" hidden role="alert">Check the figures below. Use whole minutes, whole packages and whole available hours. Enter no more than two decimal places for money and percentages.</p>
<noscript><p>Turn on JavaScript to compare the limits on this device.</p></noscript>
<div id="answers" hidden>
  <section class="panel" aria-labelledby="out-answer">
    <p class="kicker">Price for both reviews</p>
    <h2 id="out-answer" aria-live="polite" aria-atomic="true"></h2>
    <div class="pair price-range">
      <div>
        <p>Range that would meet both targets</p>
        <strong id="out-range"></strong>
        <p>One end protects the agency’s saving. The other pays for delivery, finding buyers and running the business. If they do not meet, check the buyer’s problem and your costs before offering a lower fee.</p>
      </div>
      <div>
        {bar("minimum", "Company needs at least", "#a44712")}
        {bar("ask", "Proposed fee", "#1244ad")}
        {bar("maximum", "Agency can spend up to", "#006351")}
      </div>
    </div>
  </section>
  <div class="pair">
    <section class="panel"><h2>Price limits per sale</h2>{prices}</section>
    <section class="panel"><h2>Can the team deliver?</h2>{operations}</section>
  </div>
</div>
<section class="panel" id="assumptions"><h2>Change any assumption</h2>
<p>Use US dollars. Count only savings compared with the best alternative for the same work. Leave extra savings at zero unless you can show what was avoided. Count each cost once.</p>
<div class="pair">
<div><h3>The agency</h3>{buyer}<h3>One month</h3>{month}</div>
<div><h3>Lazynext’s work</h3>{company}
<p>Count preparation, all checks, repeat attempts, review, support and removal. Include paid time for the founder. Count sales time even on lost deals. Count engineering, downtime and fixed costs under overhead if excluded elsewhere.</p>
<p>The gross margin goal starts at 81%. <a rel="noreferrer" href="https://www.benchmarkit.ai/2026-saas-ai-native-metrics">Benchmarkit’s 2026 study</a> reports 80% for the median software business. Human review changes the comparison. The operating target is an example.</p>
</div></div></section>
<details><summary>How to read the result</summary>
<p>The agency’s limit is its time saved times staff cost, plus other proven savings, less the share it should keep. Its budget may be lower. No refund is assumed for that decision.</p>
<p>Only completed packages bring in sales. We deduct refunds, payment fees on the original price, delivery time and other direct costs. That gives gross profit. We subtract the cost of winning completed sales and monthly overhead for operating profit. Both margins use sales after refunds. This is before tax, interest and exceptional costs.</p>
<p>The model assumes qualifying orders arrive steadily and work can be divided into whole packages. It excludes revenue and sales costs for excess demand. The price floor applies to delivered volume. Do not promise more packages than the team can handle. Zero orders give no measured margin.</p>
<p>Price limits round conservatively to cents. Time limits round down to complete minutes. They do not justify skipping checks. Reopening this sheet resets all examples.</p>
</details>
<p><a href="Calculator.html">Explore repeat sales separately</a> · <a href="Alternatives.html">Compare alternatives</a> · <a href="Start.html">Founder guide</a></p>
<button id="print" type="button">Print a private copy</button>""",
        "<script>" + script + "</script>",
    )


def alternatives():
    """Make a fair price comparison without assuming equivalent scope."""
    offers = [
        ("current", "Current process", 0, 0, 600),
        ("script", "Maintained script", 0, 420, 120),
        ("monitor", "Managed service", 50, 120, 200),
        ("ours", "Lazynext", 450, 60, 60),
    ]
    cards = []
    for key, label, fee, setup, minutes in offers:
        cards.append(f"""
        <section class="panel" aria-labelledby="{key}-title">
          <div class="row heading"><h2 id="{key}-title">{label}</h2>
          <strong id="view-{key}">Unknown</strong></div>
          <p><label>Can it handle the agreed work?
            <select id="{key}-scope">
              <option value="unknown">Still checking</option>
              <option value="same">Comparable outcome</option>
              <option value="different">Different scope</option>
            </select></label></p>
          <div class="pair">
            <label>Fee per package ($)<input type="number" id="{key}-fee" required min="0" max="1000000" step="0.01" value="{fee}"></label>
            <label>Initial setup (minutes)<input type="number" id="{key}-setup" required min="0" max="100000" value="{setup}"></label>
          </div>
          <p><label>Agency work per package (minutes)<input type="number" id="{key}-minutes" required min="0" max="100000" value="{minutes}"></label></p>
        </section>""")
    return guide(
        "Would a careful agency switch?",
        "Compare the cost to the buyer for two reviews of the same repair. All inputs are examples. Nothing here authorizes a test or changes a price.",
        """
<section class="panel">
  <span class="tag">Private exercise</span>
  <h2>Agree on the result first</h2>
  <p>Can each option check the keyboard, look in the right test list, spot replaced records, rerun the repair and supply a review the client accepts? Include an agency workaround if it closes a gap. Record why you excluded anything.</p>
  <div class="pair">
    <label>Agency cost per hour ($)<input id="agencyRate" type="number" required min="0" max="10000" step="0.01" value="60"></label>
    <label>Packages using the same setup<input id="units" type="number" required min="1" max="1000" value="1"></label>
  </div>
  <p>Start at one until the same setup really works again. Count permissions, repair, review and follow-up time. Include only the share of a subscription this work requires. Keep setup time separate. Use US dollars throughout.</p>
  <div class="row"><button id="sameScope" type="button" class="primary">Try equal coverage for all four</button>
    <button id="restore" type="button">Reset examples</button></div>
</section>
<section class="panel" aria-live="polite" aria-atomic="true">
  <h2>What the buyer would pay</h2>
  <p class="prompt" id="finding">Use a browser with scripts enabled for the calculations.</p>
  <dl><div><dt>Lowest comparable alternative</dt><dd id="view-alternative">Unknown</dd></div>
  <div><dt>Highest Lazynext fee for a tie</dt><dd id="view-ceiling">Unknown</dd></div>
  <div><dt>Buyer savings with Lazynext</dt><dd id="view-room">Unknown</dd></div></dl>
  <p>Each total includes the fee, agency time and a share of setup. The fee for a tie subtracts the agency’s remaining labor with Lazynext from the best competing total. A negative saving means extra cost.</p>
</section>
<div class="pair">""" + "".join(cards) + """</div>
<section class="panel">
  <h2>What would still matter after a competitor copied the feature?</h2>
  <p><strong>Fewer mistakes.</strong> Test independent changes that the team has never seen. Repeat without each agency. Keep ties visible.</p>
  <p><strong>Less repeat work.</strong> Compare the first and second release after setup. Check again after 14 days. Ask if the agency can run it without the founder.</p>
  <p><strong>A reason to return.</strong> Let the buyer keep the report and leave. Track accepted work, refunds and the next paid release. Compare the cost to find another buyer with the money left after delivery.</p>
  <p><strong>Better tests with permission.</strong> Use the optional reuse check in the workbook. Never put customer material into shared examples. An invented exercise must improve a separate comparison to count as progress.</p>
  <p><a href="Calculator.html">Check Lazynext’s own costs</a> · <a href="Fieldbook.html">Record independent results</a> · <a href="Start.html">Founder guide</a></p>
  <button id="print" type="button">Print a private copy</button>
  <p>Reloading clears your entries. Verify every price and scope directly before making a buying decision.</p>
</section>""",
        "<script>" + (ROOT / "verification/study/alternatives.js").read_text() + "</script>",
    )


def index(count):
    return guide(
        "Start with one repaired signup",
        "Use the example first. Check whether the buyer has a costly problem and can safely test the repair. Keep real work on hold until the owner has approved the exact scope.",
        f"""
<ol class="dates"><li><b>Permission</b>Safety and scope</li><li><b>Buyer target</b>20 interviews</li><li><b>Test target</b>30 past changes</li><li><b>Renewal target</b>2 repeat buyers</li></ol>
<div class="pair"><section class="panel">
<h2>1. See the evidence</h2>
<p><a href="Decisions.html">Compare 12 business results with independent readings</a></p>
<p><a href="Observer.html">Record a separate observer’s findings</a></p>
<p><a href="Handover.html#address-check">Try the address mix-up offline</a></p>
<p><a href="Retry.html">Find a repair that breaks another signup</a></p>
<p><a href="Example.html">Compare the original and repaired versions</a></p>
<p><a href="History.html">Follow the same repair through review and cleanup</a></p>
<p><a href="First-look.html">Judge 12 invented repairs without seeing the answers</a></p>
<p>After saving the choices, use the separate <a href="Coordinator.html">coordinator’s answer sheet</a>.</p>
<p><a href="Checks.html">See what was blocked and what needs a person</a></p>
<p><a href="Removal.html">Check a sample removal record</a></p>
</section><section class="panel">
<h2>2. Decide whether to proceed</h2>
<p><a href="Safety.html">Review privacy, permissions and prior payments</a></p>
<p><a href="Alternatives.html">Compare four ways to do the job</a></p>
<p><a href="Price.html">Find a price that works for both sides</a></p>
<p><a href="Calculator.html">Test repeat sales and capacity</a></p>
<p><a href="Monthly.html">Plan seven monthly services and compare two months of work</a></p>
<p><a href="Scope.html">Read the blank scope worksheet</a></p>
</section></div>
<div class="pair"><section class="panel">
<h2>3. Learn from agencies</h2>
<p><a href="Buyer-guide.html">Use the questions and offer</a></p>
<p><a href="Fieldbook.html">Open the private workbook</a></p>
<p>{count} public candidates included. None counts as a customer. The clock starts when you choose the first recruitment date. Download your records and reopen them to confirm they were saved.</p>
</section><section class="panel">
<h2>4. Keep other tests separate</h2>
<p><a href="Owner-practice.html">Try an independent owner's first task</a></p>
<p><a href="Research/Enquiries.html">Explore the invented enquiry experiment</a></p>
<p>The owner exercise and future enquiry research are separate from the proposed $450 pilot. They do not count as sales.</p>
</section></div>
<section class="panel"><h2>How to decide</h2>
<p>Look for eight costly recent incidents, five written permissions and three completed budget discussions.
Compare 30 previously resolved changes across at least three unrelated agencies. Keep both working and broken cases.
Require an independent answer for each case and two reviewers for at least six.</p>
<p>Run each agency process and independent script once. Run the AI agent and Lazynext three times each. Count all 240 attempts. Record setup, repairs and failures.
Stop on any wrong approval, unauthorized effect or unsupported pass. Check every repeat, even for a minor issue.</p>
<p>Look for at least 80% conclusive answers, at most 10% of known good cases wrongly blocked and 30% median time saved.
Check accepted work again after 14 days. Do not allow more repeat faults.</p>
<p>Seek three independent $450 payments, two returning buyers and a path to keeping 75% of recurring fees after delivery costs.
Use actual evidence before expanding. These are goals for the study.</p></section>""",
    )


def build(out, candidate_source=None):
    people = candidates(candidate_source)
    if out.exists():
        raise FileExistsError
    out.mkdir(parents=True, mode=0o700)

    def put(path, data):
        private_file(out / path, data)

    # Regenerate the synthetic histories. No external files can act as a real
    # audit, payment or permission source for a kit.
    example, saved_review, closing = through_removal()
    entries = verify(example, saved_review)
    if entries[-1]["spec"]["mode"] != "fixture":
        raise Stopped("Expected a disposable exercise only.")
    put("Example.html", handover(example))
    put("Decisions.html", outcome_tool("desk"))
    put("Observer.html", outcome_tool("observer"))
    put("Monthly.html", outcome_tool("monthly"))
    put("Handover.html", handover_practice())
    put("Retry.html", retry_practice())
    put("Owner-practice.html", owner_trial(entries))
    put("Practice-work.json", json.dumps(work_record(entries, pinned=False), indent=2))
    removal = check(*closing, {})
    record = history(*closing, {}, review_head=saved_review)
    if (
        removal["mode"] != "fixture"
        or removal["problems"]
        or not removal["controlMatched"]
        or removal["expected"] != removal["checked"]
        or removal["checked"] != 4
        or removal["removedFromTestList"] != 2
        or record["as_reviewed"] != "Accepted at the time"
        or record["later_evidence"]
    ):
        raise Stopped("The practice removal check is incomplete.")
    put("Removal.html", report(removal))
    put("History.html", history_page(record))
    questions, answers = drill.pages(drill.measure())
    put("First-look.html", questions)
    put("Coordinator.html", answers)
    put("Price.html", price_sheet())
    put("Calculator.html", (ROOT / "verification/study/economics.html").read_text())
    put("Scope.html", worksheet())
    put(
        "Fieldbook.html",
        fieldbook(empty(date.today().isoformat()), candidate_source, unstarted=True),
    )
    put("Buyer-guide.html", opportunity())
    put("Safety.html", trust())
    put("Alternatives.html", alternatives())
    put("Checks.html", regression())
    write_exercise(out / "Research")
    put("Start.html", index(len(people)))
    artifacts = sorted(path for path in out.rglob("*") if path.is_file())
    put(
        "SHA256SUMS.txt",
        "".join(
            hashlib.sha256(f.read_bytes()).hexdigest()
            + "  "
            + str(f.relative_to(out))
            + "\n"
            for f in artifacts
        ),
    )
    return len(artifacts)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--candidates", type=Path)
    args = parser.parse_args()
    try:
        count = build(args.out, args.candidates)
        print(
            f"Prepared {count} private files and a checksum list. Open Start.html locally."
        )
    except (Invalid, Stopped, OSError, ValueError, KeyError, TypeError):
        parser.error(
            "Check the approved list, local test results and destination. Choose a new private folder."
        )
