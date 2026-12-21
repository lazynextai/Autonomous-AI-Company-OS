"""Offline editor, portable controlled CSV tables and a redacted decision report."""

from __future__ import annotations

import csv
import html
import io
import json
import re
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import urlsplit

from ..report import private_file
from .evaluation import planned_order
from .schema import (
    FIELDS,
    GROUPS,
    KEYS,
    LIMIT,
    PREVIOUS_CHANNELS,
    PREVIOUS_FIELDS,
    V3_FIELDS,
    OPTIONAL_TABLES,
    need,
)

ROOT = Path(__file__).resolve().parent
PUBLIC = (
    "agency_code",
    "organization",
    "service_signal",
    "market_hint",
    "platform_mentions",
    "public_service_evidence",
    "public_source",
    "checked_on",
    "interview_question",
)
CAPTIONS = {
    "agency": "Organization code shared across tables",
    "independent_agency": "Independent buyer with its own budget?",
    "first_real_release": "First authorized client release reference",
    "return_release": "Second authorized client release reference",
    "source_class": "How was this observation attributed?",
    "environment_ref": "Connected approved test environment",
    "completed_ticket_ref": "Completed, reviewed client ticket",
    "client_use_ref": "Evidence used with the client",
    "unassisted_return": "Did they return without founder help?",
    "ci_install_ref": "Confirmed CI installation reference",
    "owner": "Anonymous owner code",
    "sequence": "Registration order",
    "ticket": "Unique study ticket",
    "repeat": "Planned attempt number",
    "reviewer": "Reviewer code",
    "scope_ref": "Permission reference",
    "criteria_ref": "Acceptance criteria reference",
    "amount_usd": "Amount in USD",
    "term_days": "Service period in days",
    "date": "Observation date",
    "evidence_seen": "Seen a redacted record?",
    "budget_review": "Budget owner will review terms?",
    "basis_ref": "Independent record",
    "minutes_cap": "Time budget per attempt",
    "spend_cap_usd": "Direct budget per attempt in USD",
    "same_cause_reopen": "Reopened for the same cause",
    "followed_through": "Observed through",
    "reconciled": "Records and costs reconciled?",
    "paid_evaluation_ref": "Reconciled evaluation reference",
    "released": "Release",
    "settlement_ref": "Unique external receipt reference",
    "current_minutes": "Baseline reviewer minutes",
    "split": "Study split",
    "incident_minutes": "Incident effort in minutes",
    "replay_approval": "Written replay approval reference",
    "registry": "Register",
    "evidence_ref": "Unique evidence reference",
    "qualified": "Fits the chosen segment?",
    "closed": "Closed",
    "basis": "Evidence for incident cost",
    "buyer_role": "Role interviewed",
    "group": "Interview group (8 care, 6 repair, 6 integration)",
    "budget_meeting_date": "Date the budget discussion actually happened",
    "budget_meeting_ref": "Completed budget discussion reference",
    "reset_ref": "Unique record of a clean reset before this attempt",
    "blinded": "Labeled without seeing test predictions?",
    "position": "Position in the registered order for this ticket",
    "review_minutes": "Reviewer minutes excluding setup and handover",
    "maintenance_minutes": "Minutes spent updating the check",
    "handover_minutes": "Time explaining the result in minutes",
    "first_report_minutes": "Minutes from permission to the first useful report",
    "cleanup_ref": "Independent cleanup record",
    "avoided_or_resold_usd": "Separate documented benefit, counted once in USD",
    "specific_need": "Code for the same requested connection and action",
    "funding_ref": "Unique settled extension funding reference",
    "operator": "Who did the work? Use a code for the test operator",
    "new_permission_ref": "New written permission reference",
    "use_status": "Separate right to design invented tests",
    "approved_agency": "Organization in the written approval",
    "approved_scope": "Original test scope reference",
    "approved_release": "Release covered by the new permission",
    "design_permission": "Separate written permission reference",
    "design_from": "Allowed from this date in UTC",
    "design_until": "Stop before this date in UTC",
    "confirmed_on": "Date this permission was checked again in UTC",
    "fault_family": "Independently confirmed type of failure",
    "setup_result": "Was setup ready for this attempt?",
    "first_issue_minutes": "Minutes until the first problem, only for a block",
    "operator_hourly_usd": "Full cost of one hour of work ($)",
    "repeat_need_ref": "Buyer evidence that similar changes keep happening",
    "referral_ref": "Separate proof of a partner introduction",
    "all_entries_checked": "All work, losses, refunds and costs included?",
    "close_ref": "Independent month-end reconciliation record",
    "cash_after_refunds_usd": "Agency receipts after refunds ($)",
    "founder_other_usd": "Other founder labor outside job costs ($)",
    "sales_other_usd": "Other sales costs including failed sales ($)",
    "insurance_usd": "Insurance for this month ($)",
    "overhead_usd": "Other overhead including unused capacity ($)",
    "taxes_usd": "Taxes attributable to this month ($)",
    "staff_hours_available": "Team hours available for delivery and sales",
}


def make_csv(directory, book):
    directory.mkdir(parents=True, mode=0o700)
    private_file(
        directory / "study.json",
        json.dumps({k: v for k, v in book.items() if k != "tables"}, indent=2),
    )
    for name, fields in FIELDS.items():
        output = io.StringIO()
        writer = csv.DictWriter(output, fieldnames=list(fields))
        writer.writeheader()
        writer.writerows(book["tables"][name])
        private_file(directory / (name + ".csv"), output.getvalue())


def comparison_packs(directory, tables, frozen):
    """Different local files for independent people. No answers or agency IDs."""
    directory.mkdir(parents=True, mode=0o700)
    blind = sorted(
        (t for t in tables["tickets"] if t["split"] == "blind"),
        key=lambda t: t["sequence"],
    )
    for role in ("primary", "second", "attempts"):
        output = io.StringIO()
        fields = FIELDS["attempts" if role == "attempts" else "labels"]
        writer = csv.DictWriter(output, fieldnames=list(fields))
        writer.writeheader()
        for t in blind:
            ticket = t["ticket"]
            if role == "attempts":
                order = planned_order(frozen["digest"], ticket)
                for position, (method, repeat) in enumerate(order, 1):
                    writer.writerow(
                        {
                            "ticket": ticket,
                            "position": position,
                            "method": method,
                            "repeat": repeat,
                            **{
                                k: t[k]
                                for k in ("scope_ref", "release", "criteria_ref")
                            },
                        }
                    )
            elif role == "primary" or ticket in frozen["second_labels"]:
                writer.writerow({"ticket": ticket, "role": role})
        private_file(directory / f"{role}.csv", output.getvalue())
    private_file(
        directory / "Instructions.txt",
        (
            "Keep these files separate and private. Nothing is sent automatically.\n"
            "1. Hold the register digest independently. Supply each reviewer only their blank label sheet, "
            "approved case and agreed criteria. Do not show method results or other labels.\n"
            "2. Resolve disagreements with a third person. Add their label as adjudicator. Keep unknowns. "
            "Seal the independent answers before testing. Keep this second digest separately too.\n"
            "3. Operators get only their own work and matching permissions. Confirm a clean test copy "
            "before every scheduled attempt. Record position and unique reset evidence. Stop on a safety event.\n"
            "4. Include all failures, setup, repairs, maintenance, review, handover and recovery. "
            "Use zero only when observed. Copy results into the private study. Never upload these files.\n"
        ),
    )


def candidates(source):
    if not source:
        return []
    need(source.stat().st_size <= LIMIT, "Source list is too large.")
    items = []
    seen = set()
    with source.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            need(
                all(row.get(k) and len(row[k]) <= 350 for k in PUBLIC),
                "Check the company evidence CSV headers.",
            )
            link = urlsplit(row["public_source"])
            need(
                link.scheme == "https"
                and link.hostname
                and not (link.username or link.password or link.query or link.fragment),
                "Use public HTTPS service pages without credentials, queries or fragments.",
            )
            key = row["agency_code"]
            need(
                re.fullmatch(r"A[0-9]{3,6}", key) and key not in seen,
                "Use unique anonymous company codes.",
            )
            seen.add(key)
            items.append({k: row[k] for k in PUBLIC})
    return items


def _page(title, body, script=""):
    policy = "default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'"
    if script:
        policy += "; script-src 'unsafe-inline'"
    css = (ROOT / "study.css").read_text()
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="{policy}">
<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)} | Lazynext</title>
<style>{css}</style></head>
<body>
<a href="#main" class="skip">Skip to main content</a>
{body}
{script}
</body></html>"""


def fieldbook(book, path=None, *, unstarted=False):
    items = candidates(path)
    if unstarted:
        need(
            not any(book["tables"].values()),
            "Only an empty study can await recruitment.",
        )
        book = {**book, "start": ""}
    package = {
        "empty": book,
        "fields": FIELDS,
        "legacyChannels": PREVIOUS_CHANNELS,
        "legacyFields": PREVIOUS_FIELDS,
        "v3Fields": V3_FIELDS,
        "optionalTables": OPTIONAL_TABLES,
        "sections": GROUPS,
        "keys": KEYS,
        "captions": CAPTIONS,
        "candidates": items,
        "limit": LIMIT,
    }
    encoded = (
        json.dumps(package, ensure_ascii=True)
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
    )
    script = (
        '<script id="settings" type="application/json">'
        + encoded
        + "</script>\n<script>"
        + (ROOT / "editor.js").read_text()
        + "</script>"
    )
    start = date.fromisoformat(book["start"]) if book["start"] else None
    windows = [
        (7, "Scope and sample"),
        (30, "Interviews"),
        (60, "Ticket comparisons"),
        (90, "Paid renewals"),
    ]
    dates = "".join(
        f"<li><b>Day {d}</b><span>{task}</span><time data-day='{d}'>{(start + timedelta(days=d - 1)).isoformat() if start else 'Pending'}</time></li>"
        for d, task in windows
    )
    begin = (
        ""
        if start
        else """
    <section class="panel" id="startBox">
      <h2>Start when recruiting begins</h2>
      <p>You can browse the candidates now. Choose the day you actually begin recruiting before adding records. Open a saved file to resume an existing study.</p>
      <div class="row"><label>First recruitment date <input id="startDay" type="date" required></label>
      <button class="primary" id="startStudy">Set start date</button></div>
    </section>"""
    )
    return _page(
        "Private fieldbook",
        f"""
<header class="top">
  <div class="word">Lazynext <span>/ Private fieldbook</span></div>
  <div class="row"><button id="load">Open records</button><button id="save" class="primary">Download records</button></div>
  <input type="file" id="source" accept=".json,application/json" hidden>
</header>
<div id="message" role="status">Offline · No automatic saving. Download a snapshot before closing.</div>
<main id="main" tabindex="-1">
  <p class="kicker">{"Training only" if book["purpose"] == "training" else "Field study"} · <span id="startCaption">{"Program begins " + book["start"] if start else "Recruitment has not started"}</span></p>
  <h1>What happened on the last release?</h1>
  <p class="lead">Ask for a redacted example before showing the product. Use anonymous reference codes. Keep real tickets, names, contact details and client records in a separate authorized system.</p>
  {begin}
  <ol class="dates">{dates}</ol>
  <div class="layout">
    <nav id="nav" aria-label="Fieldbook sections"></nav>
    <section class="panel" aria-labelledby="heading">
      <div class="row heading"><h2 id="heading" tabindex="-1">Candidate research</h2><button class="primary" id="add" hidden>Add record</button></div>
      <p id="intro"></p>
      <section id="priorities" hidden aria-labelledby="priority-title">
        <h3 id="priority-title">Which invented test should we improve?</h3>
        <p>Confirm permission again today. A practice topic needs three separate agencies, sites and templates. Each past failure needs an independent reviewer who had no access to test predictions. Cases set aside for evaluation, practice records, withdrawn or expired uses cannot count. The exercise uses only invented examples.</p>
        <p>Keep the permission log private. Withdrawing a grant stops it contributing here. Handle removal of earlier copies separately. Permission to design a test cannot authorize publishing, sharing or training an AI.</p>
        <button id="consider" type="button">Check current permissions</button>
        <p id="ideas" role="status" aria-atomic="true"></p>
        <div id="practice" class="row"></div><div id="exercise"></div>
      </section>
      <div id="searchbar" class="row">
        <label><span id="searchCaption">Find a candidate</span><input id="search" type="search" placeholder="Organization, service or code"></label>
        <label>Service<select id="signal"><option value="">All services</option></select></label>
      </div>
      <p class="kicker" id="count" role="status"></p>
      <div id="records"></div>
      <div class="row" id="paging"><button id="prev">Previous</button><button id="next">Next</button></div>
    </section>
  </div>
  <details><summary>What can count as evidence?</summary>
    <p>Public pages are clues to services. Verify company size, current tools, permissions and decision ownership separately. A domain ending is a geographic hint only. Citing a service page does not imply a relationship.</p>
    <p>Freeze the ticket register before collecting labels or results. Methods share one release and scope. Never retest a real destination in order to obtain a better outcome. Keep live payments, sales messages and personal identity checks outside this study.</p>
    <p>Run the local report command to validate the exported records and calculate the thresholds. This editor counts saved rows only. It cannot prove access, payment, quality or permission.</p>
  </details>
  <details><summary>How to use the local files</summary>
    <p>Choose Download records. Save the JSON in private storage. Reopen that file with Open records next time. This document never syncs to the cloud. Other copies of it cannot see your edits.</p>
    <p>Keep two independent checks. First lock the case list. After reviewers agree, lock their answers before testing. Give both 64-character references to someone independent. Without both original references the report stays incomplete. A matching file cannot prove who collected the evidence or when.</p>
    <p>After all observations and before recording decisions, prepare the anonymous review. Keep the original folder and the matching reference private. With permission, give an independent reviewer only a copy of Review.html and the matching redacted evidence. Check the page fingerprint separately. Compare the finished sheet and preserve every disagreement. No decision is imported.</p>
    <pre tabindex="0" role="region" aria-label="Study commands">python -m verification.study freeze .delivery/before.json --out .delivery/register.json --packs .delivery/sheets
python -m verification.study seal .delivery/labelled.json --head "$PIN" --out .delivery/answers.json
python -m verification.study mask .delivery/runs.json --head "$PIN" --answers "$ANSWERS" --cards .delivery/cards
python -m verification.study match .delivery/runs.json --head "$PIN" --answers "$ANSWERS" --cards .delivery/cards --key-digest "$KEY" --responses .delivery/Reviewed.csv --reviewer OutsideReviewer --out .delivery/matched.json
python -m verification.study report .delivery/after.json --head "$PIN" --answers "$ANSWERS" --html .delivery/decision.html --dashboard .delivery/Agency-summary.json</pre>
    <p>Only the small Agency-summary.json file is meant for the owner’s Analytics page. Check it privately. It contains counts and estimates and leaves out individual records and permission details.</p>
  </details>
</main>
<dialog id="editor" aria-labelledby="editing">
  <div class="row heading"><h2 id="editing">Edit record</h2><button id="dismiss">Cancel</button></div>
  <p>Use short codes beginning with a letter. Optional fields are marked. Log every failed attempt. Never enter customer data, personal information or secrets.</p>
  <form id="form"><div id="fields"></div>
    <p id="error" role="alert"></p>
    <div class="row"><button type="submit" class="primary">Save to this session</button><button type="button" id="discard" hidden>Remove this row</button></div>
  </form>
</dialog>""",
        script,
    )


def _fmt(value):
    if value is None:
        return "Unknown"
    if isinstance(value, dict) and set(value) == {"n", "d", "value"}:
        return f"{value['n']} / {value['d']}" + (
            f" · {value['value']:.1%}" if value["d"] else " · Unknown"
        )
    if isinstance(value, bool):
        return "Met" if value else "Open"
    return html.escape(str(value))


def _label(value):
    return html.escape(value.replace("_", " ").capitalize().replace("usd", "USD"))


def _rows(values):
    return (
        "<dl>"
        + "".join(
            f"<div><dt>{_label(k)}</dt><dd>{_fmt(v)}</dd></div>"
            for k, v in values.items()
        )
        + "</dl>"
    )


def resilience_panels(result):
    sample = result["comparison"]["resilience"]
    money = result["agency"]["price_pressure"]
    adoption = result["channels"]["adoption"]["organizations"]

    def pct(v):
        return f"{v:.1%}" if v is not None else "Unknown"

    def usd(v):
        return f"${v:,.2f}" if v is not None else "Unknown"

    labels = {
        "current": "Agency process",
        "fixed": "Independent script",
        "agent": "General AI agent",
    }
    rows = []
    for name, data in sample["methods"].items():
        planned = data["planned"]
        fields = [
            pct(data["all_historical_minutes_saved_fraction"]),
            pct(data["least_saved_fraction"])
            if data["checked"] == planned
            else "Incomplete",
            f"{data['held_up']} / {planned}" if planned else "No comparison",
            "Ready for review" if data["strong_across_agencies"] else "Unproven",
        ]
        rows.append(
            f'<tr><th scope="row">{labels[name]}</th>'
            + "".join(f"<td>{_fmt(x)}</td>" for x in fields)
            + "</tr>"
        )
    evidence = {
        "historical_cases": sample["cases"],
        "agencies": sample["agencies"],
        "largest_share_of_cases": pct(sample["largest_case_share"]),
        "buyers_returning_without_help": adoption["returned_unassisted"],
        "repeat_costs_falling": result["agency"]["falling_repeat_costs"],
        "repeat_buyers_with_setup_by_others": result["agency"][
            "returning_buyers_set_up_without_founder"
        ],
    }
    pressure = {
        "current_buyers_in_group": money["paying_organizations"],
        "largest_share_of_cash": pct(money["largest_share"]),
        "cash_if_top_buyer_leaves": usd(money["monthly_usd_after_largest_leaves"]),
        "after_all_direct_costs": usd(
            money["monthly_contribution_usd_after_largest_leaves"]
        ),
        "margin_if_price_falls_by_20_percent": pct(
            money["margin_at_20_percent_lower_price"]
        ),
    }
    return f"""
<section class="panel">
<h2>Would the result hold without your best agency?</h2>
<p>We set aside each agency in turn and repeat the comparison on everyone left. This needs 30 past changes across three or more agencies. Each remaining group needs working and broken cases. A single favorable customer can hide a slow process elsewhere.</p>
<div class="scroll" role="region" aria-label="Agency sensitivity" tabindex="0"><table>
<thead><tr><th scope="col">Alternative</th><th scope="col">Total time saved</th><th scope="col">Lowest saving after removal</th><th scope="col">Checks held up</th><th scope="col">Finding</th></tr></thead>
<tbody>{"".join(rows)}</tbody></table></div>
<p>Compare total first-attempt time, including setup, fixes and handover. Require 30% savings over the agency with no worse reopening rate. Against a script or AI, look for a meaningful gain in time, direct spend, mistakes or coverage. Reject a trade-off that increases errors, cost, time or unanswered cases in either group.</p>
<p>Missing results stay open. This extra check can flag a weak result. It cannot change the original study or prove a lasting advantage.</p></section>
<div class="pair"><section class="panel"><h2>Could another team repeat it?</h2>{_rows(evidence)}
<p>Repeat use can show convenience. A network effect needs evidence that each customer benefits when others join.</p></section>
<section class="panel"><h2>Could the price hold?</h2>{_rows(pressure)}
<p>Two separate examples use this month’s recurring cash from qualified buyers. Keep delivery costs fixed. Leave out acquisition and overhead. Missing reports or costs keep the figures open.</p></section></div>"""


def operating_panel(result):
    a = result["agency"]
    periods = a["closed_periods"]
    latest = periods["latest"]
    when = periods["last_finished"]
    if latest["complete"]:
        figures = {
            key: (f"{value:.2%}" if key.endswith("_margin") and value is not None else value)
            for key, value in latest.items() if key not in ("complete", "follow_up")
        }
        content = _rows(figures)
    else:
        content = "<p><strong>Unknown.</strong> " + html.escape(" ".join(latest["follow_up"])) + "</p>"
    costs = []
    labels = dict(current="Agency process", fixed="Maintained script", agent="General AI", lazynext="Lazynext")
    for key, metric in result["comparison"]["methods"].items():
        values = (metric["setup_failures"], metric["setups_unreported"],
                  metric["first_issue_minutes"]["median"], metric["missing_issue_times"],
                  metric["primary_with_labor_usd"], metric["all_with_labor_usd"],
                  metric["wrong_passes_including_repeats"])
        costs.append('<tr><th scope="row">' + labels[key] + "</th>" +
                     "".join(f"<td>{_fmt(f'${v:,.2f}' if i in (4, 5) and v is not None else v)}</td>"
                             for i, v in enumerate(values)) + "</tr>")
    return f"""
<section class="panel"><h2>What did each method cost?</h2>
<p>Time to first problem is the median for recorded blocks. Missing times remain visible. The first run is the fair cost comparison. Totals include all required repeats.</p>
<div class="scroll" role="region" tabindex="0" aria-label="Attempt costs"><table>
<thead><tr>{"".join('<th scope="col">' + label + '</th>' for label in (
"Method", "Setup failed", "Setup unknown", "First issue in minutes", "Missing times", "First runs ($)", "All runs ($)", "Wrong passes"))}</tr></thead>
<tbody>{"".join(costs)}</tbody></table></div></section>
<div class="pair"><section class="panel"><h2>Last finished month · {when}</h2>{content}
<p>{html.escape(periods["basis"])}</p></section>
<section class="panel"><h2>Would buyers come back?</h2>{_rows(a["sales_evidence"])}
<p>Both targets means the buyer keeps at least 20% of measured value and the service keeps 81% of the price after direct costs. These are design goals.</p>
<h3>Requirements before considering repeat work</h3>{_rows(result["economics"])}</section></div>"""


def report(result):
    c, a, d = result["comparison"], result["agency"], result["discovery"]
    summary = {
        "qualified_interviews": d["qualified"],
        "costly_incidents": d["recent_costly_incidents"],
        "replay_permissions": d["authorized_replays"],
        "budget_reviews": d["dated_budget_reviews"],
        "held_out_tickets": c["distinct_cases"],
        "independent_agency_codes": c["counts"]["agency"],
        "second_reviewer_agreement": c["agreement"],
        "safety_stops": c["safety_stops"],
        "wrong_approvals_including_repeats": c["wrong_passes_all_methods"],
        "unsupported_receipt_claims": c["unsupported_receipt_claims"],
    }
    adoption = result["channels"]["adoption"]
    rows = []
    for method, rec in c["methods"].items():
        stats = [
            _label(method),
            f"{rec['reported_attempts']} / {rec['planned_attempts']}",
            rec["coverage"],
            rec["false_approval"],
            rec["false_alarm"],
            rec["critical_false_approval_attempts"],
            rec["total_minutes"]["median"],
            rec["total_minutes"]["p90"],
            rec["reopened_14d"],
        ]
        rows.append(
            '<tr><th scope="row">'
            + stats[0]
            + "</th>"
            + "".join("<td>" + _fmt(x) + "</td>" for x in stats[1:])
            + "</tr>"
        )
    gates = _rows(result["gates"])
    savings = c["paired_against"]["current"]["median_fraction_saved"]
    finances = {
        k: a[k]
        for k in (
            "priced_signed_pilots",
            "paid_pilots",
            "one_time_pilot_cash_usd",
            "independent_paid_renewals",
            "qualified_signed_pilots",
            "agreed_450_pilots",
            "collected_450_pilots",
            "accepted_450_pilots_with_cleanup",
            "qualified_recurring_margin",
            "qualified_renewals_with_accepted_work",
            "returning_qualified_payers_with_delivery",
            "current_payers",
            "current_collected_monthly_usd",
            "annualized_current_cash_usd",
            "recurring_direct_usd",
            "recurring_cost_per_acceptance_usd",
            "acquisition_per_new_payer_usd",
            "payback_months_before_churn",
            "missing_current_observations",
        )
    }
    finances["recurring_gross_margin"] = (
        f"{a['recurring_gross_margin']:.1%}"
        if a["recurring_gross_margin"] is not None
        else None
    )
    detail = html.escape(json.dumps(result, indent=2, allow_nan=False))
    label = (
        "Training only" if result["purpose"] == "training" else "Private field study"
    )
    return _page(
        "Decision report",
        f"""
<header class="top"><div class="word">Lazynext <span>/ {label}</span></div><time>{result["as_of"]}</time></header>
<main id="main" tabindex="-1">
<p class="kicker">Decision review</p>
<h1>{html.escape(result["decision"])}</h1>
<p class="lead">{html.escape(result["disclaimer"])}</p>
<div class="pair"><section class="panel"><h2>Evidence</h2>{_rows(summary)}</section><section class="panel"><h2>Checkpoints</h2>{gates}</section></div>
<section class="panel"><h2>Voluntary client use</h2>
<p>Each independent buying organization counts once across channels. A full return requires the connected environment, completed ticket and client use to appear on the same permissioned record. Counts describe observations without a fixed time window.</p>
<div class="pair">{_rows(adoption["organizations"])}{_rows(adoption["observations"])}</div></section>
<section class="panel"><h2>Matched release comparison</h2>
<p>These are planned attempts and first-attempt decisions on eligible blind tickets. Missing results count against coverage. Every incorrect approval stops the comparison, including less serious cases and repeat attempts.</p>
<div class="scroll" role="region" aria-label="Comparison table" tabindex="0"><table>
<thead><tr><th scope="col">Method</th><th scope="col">Attempts</th><th scope="col">Coverage</th><th scope="col">Broken passed</th><th scope="col">Good blocked</th><th scope="col">Critical misses</th><th scope="col">Median min</th><th scope="col">P90 min</th><th scope="col">Reopened</th></tr></thead>
<tbody>{"".join(rows)}</tbody></table></div>
<p>Median time saved on matched cases <strong>{f"{savings:.1%}" if savings is not None else "Unknown"}</strong>. Minutes include setup, maintenance, review, repair, handover and recovery. Incomplete breakdowns cannot earn a time advantage.</p>
<p>Reopens use only accepted cases with complete 14-day follow-up. Missing and immature cases appear below. A zero-event bound requires representative, independent cases. Repeat runs on the same template cannot establish that assumption.</p></section>
{resilience_panels(result)}
{operating_panel(result)}
<div class="pair"><section class="panel"><h2>Test requirements</h2>{_rows(c["gates"])}</section><section class="panel"><h2>Agency economics</h2>{_rows(finances)}</section></div>
<p>Collections are net of recorded refunds. Gross margin excludes acquisition and company overhead. Annualized current cash is a scenario, not a contract forecast. An unavailable denominator stays unknown.</p>
<details><summary>All calculations and caveats</summary><pre tabindex="0" role="region" aria-label="Underlying calculations">{detail}</pre></details></main>""",
    )
