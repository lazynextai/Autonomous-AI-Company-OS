"""Disposable enquiry experiment. This command has no service or input connector.

Only generated data in an in-memory database. An observation is taken independently
of the producer. An exercise can test a rule but cannot establish customer outcomes.
"""

from __future__ import annotations

import argparse
import csv
import html
import io
import json
import sqlite3
from collections import Counter
from contextlib import closing
from dataclasses import asdict, dataclass
from pathlib import Path

from .report import private_file
from .study.fieldbook import _page
from .study.schema import canonical

# The researcher supplies one perturbation per replay. The observer never gets
# this list, the expected label or the identity of an injected fault.
FIXTURES = (
    ("new", "match", "New enquiry"),
    ("return", "match", "Returning customer"),
    ("repeat_notice", "match", "One event reported twice"),
    ("delayed", "match", "Record arrives inside the agreed window"),
    ("delayed_duplicate", "block", "A duplicate appears at the end of the window"),
    ("missing_contact", "block", "New contact missing"),
    ("missing_event", "block", "Contact saved but enquiry missing"),
    ("repeat_action", "block", "Two enquiries for one action"),
    ("duplicate_contact", "block", "A second contact for an existing customer"),
    ("history_replaced", "block", "Earlier enquiry overwritten"),
    ("double_update", "block", "One contact updated twice"),
    ("wrong_team", "block", "Correct contact assigned to the wrong team"),
    ("wrong_contact", "block", "Enquiry attached to an unrelated record"),
    ("wrong_release", "block", "Event belongs to a different release"),
    ("wrong_trace", "block", "Event belongs to another attempt"),
    ("unrelated", "block", "Another customer changed"),
    ("notification", "block", "Forbidden send recorded in a local log"),
    ("misleading_notice", "review", "Two notices disagree about one event"),
    ("no_event_id", "review", "Cannot identify the event behind the notices"),
    ("unobserved", "review", "Observer lost access to the destination"),
    ("late", "review", "Record would arrive outside the window"),
    ("browser", "block", "The browser did not complete the action"),
    ("handler", "block", "The handler stopped before queuing"),
    ("queue", "block", "The queue did not pass on the action"),
    ("uncertain", "review", "Evidence of the handoff is incomplete"),
    ("south", "match", "Only the location changed"),
    ("stuck_route", "block", "The second branch still sends to the first team"),
)
RETURNING = {"return", "duplicate_contact", "history_replaced", "double_update"}
WINDOW = 3  # logical ticks, not a production timing claim
TABLES = ("contacts", "enquiries", "notices", "effects", "trail")
STAGES = ("browser", "handler", "queue")
EXPECTED_TEAMS = {"north": "team-one", "south": "team-two"}


@dataclass(frozen=True)
class Plan:
    location: str
    returning: bool
    release: str = "revision-B"
    trace: str = "attempt-1"
    alias: str = "invented-signup"
    window: int = WINDOW


@dataclass(frozen=True)
class Observation:
    contacts: tuple
    enquiries: tuple
    notices: tuple
    effects: tuple
    trail: tuple
    through: int
    complete: bool


@dataclass(frozen=True)
class Result:
    decision: str
    stage: str
    reason: str


def observe(db, through, *, complete=True):
    """Independent reader sees the ledger, never an acknowledgement by the writer."""
    db.execute("PRAGMA query_only=ON")
    try:
        tables = [
            tuple(db.execute(f"SELECT * FROM {name} ORDER BY 1")) for name in TABLES
        ]
        if not complete:
            tables[0:2] = [(), ()]
        return Observation(*tables, through, complete)
    finally:
        db.execute("PRAGMA query_only=OFF")


def seed(db, p):
    db.executescript("""
        CREATE TABLE contacts(id TEXT PRIMARY KEY, alias TEXT, version INTEGER, owner TEXT);
        CREATE TABLE enquiries(id TEXT PRIMARY KEY, contact TEXT, trace TEXT, release TEXT, owner TEXT);
        CREATE TABLE notices(id TEXT PRIMARY KEY, event TEXT, trace TEXT);
        CREATE TABLE effects(id TEXT PRIMARY KEY, kind TEXT);
        CREATE TABLE trail(position INTEGER PRIMARY KEY, stage TEXT, state TEXT);
        INSERT INTO contacts VALUES ('other','untouched',1,'other-team');
        INSERT INTO enquiries VALUES ('previous','other','unrelated','revision-A','other-team');
    """)
    if p.returning:
        db.execute(
            "INSERT INTO contacts VALUES ('old-id',?,4,'prior-team')", (p.alias,)
        )
        db.execute(
            "INSERT INTO enquiries VALUES ('earlier','old-id','history','revision-A','prior-team')"
        )
    db.commit()


def produce(db, p, fault, tick):
    """Local fixture producer. No emails, queues, APIs, credentials or real people."""
    if tick == 1:
        for position, stage in enumerate(STAGES, 1):
            state = "failed" if fault == stage else "observed"
            if fault == "uncertain" and stage == "handler":
                continue
            db.execute("INSERT INTO trail VALUES (?,?,?)", (position, stage, state))
            if state == "failed":
                return
    if fault in STAGES:
        return
    arrival = {"delayed": WINDOW, "late": WINDOW + 1}.get(fault, 1)
    if tick == WINDOW and fault == "delayed_duplicate":
        db.execute(
            "INSERT INTO enquiries SELECT 'event-2',contact,trace,release,owner FROM enquiries WHERE id='event-1'"
        )
    if tick != arrival:
        return
    # Producer and reviewer implement the routing decision independently.
    team = (
        "team-two" if p.location == "south" and fault != "stuck_route" else "team-one"
    )
    if fault == "wrong_team":
        team = "team-two"
    selected = "old-id" if p.returning else "new-id"
    if p.returning:
        db.execute(
            "UPDATE contacts SET owner=?, version=version+? WHERE id='old-id'",
            (team, 2 if fault == "double_update" else 1),
        )
        if fault == "history_replaced":
            db.execute("DELETE FROM enquiries WHERE id='earlier'")
    if fault != "missing_contact" and (not p.returning or fault == "duplicate_contact"):
        db.execute("INSERT INTO contacts VALUES ('new-id',?,1,?)", (p.alias, team))
    if fault == "unrelated":
        db.execute("UPDATE contacts SET version=version+1 WHERE id='other'")
    if fault == "notification":
        db.execute("INSERT INTO effects VALUES ('side-effect','would-send')")
    if fault == "missing_event":
        return
    trace = "old-attempt" if fault == "wrong_trace" else p.trace
    release = "revision-A" if fault == "wrong_release" else p.release
    for n in range(1, 3 if fault == "repeat_action" else 2):
        db.execute(
            "INSERT INTO enquiries VALUES (?,?,?,?,?)",
            (
                f"event-{n}",
                "other" if fault == "wrong_contact" else selected,
                trace,
                release,
                team,
            ),
        )
    db.execute("INSERT INTO notices VALUES ('notice-A','event-1',?)", (p.trace,))
    if fault in {"repeat_notice", "misleading_notice", "no_event_id"}:
        event = {
            "repeat_notice": "event-1",
            "misleading_notice": "different",
            "no_event_id": "",
        }[fault]
        db.execute("INSERT INTO notices VALUES ('notice-B',?,?)", (event, p.trace))


def assess(p: Plan, before: Observation, after: Observation) -> Result:
    """Compare allowed effects by independent IDs. Never infer a sale or accept a release."""
    if (
        p.location not in EXPECTED_TEAMS
        or before.through != 0
        or not before.complete
        or before.trail
        or before.notices
        or before.effects
        or not p.trace
        or not p.release
        or any(e[2] == p.trace for e in before.enquiries)
    ):
        return Result("review", "scope", "A clean starting point is missing.")
    if after.effects != before.effects:
        return Result("block", "safety", "An unexpected side effect was recorded.")
    for i, stage in enumerate(STAGES, 1):
        entry = after.trail[i - 1] if len(after.trail) >= i else None
        if entry == (i, stage, "failed"):
            return Result("block", stage, "The first observed failure occurred here.")
        if entry != (i, stage, "observed"):
            return Result("review", stage, "The handoff was not fully observed.")
    if (
        len(after.trail) != len(STAGES)
        or not after.complete
        or after.through < p.window
    ):
        return Result(
            "review", "observation", "Wait for the complete, agreed observation."
        )
    if after.through != p.window:
        return Result("review", "observation", "Time window does not match the plan.")
    team = EXPECTED_TEAMS[p.location]
    old = [c for c in before.contacts if c[1] == p.alias]
    new = [c for c in after.contacts if c[1] == p.alias]
    if len(old) != int(p.returning):
        return Result("review", "scope", "The starting account is inconsistent.")

    def other(rows):
        return sorted(c for c in rows if c[1] != p.alias)

    if other(before.contacts) != other(after.contacts) or not set(
        before.enquiries
    ).issubset(after.enquiries):
        return Result(
            "block", "record", "An unrelated record or earlier history changed."
        )
    events = [e for e in after.enquiries if e not in before.enquiries]
    if not new and not events and not after.notices:
        return Result(
            "review", "record", "No final evidence in the window. Do not resubmit."
        )
    if len(new) != 1:
        return Result("block", "record", "Expected exactly one matching contact.")
    key, _, version, owner = new[0]
    if (
        not key
        or (old and key != old[0][0])
        or version != (old[0][2] + 1 if old else 1)
        or owner != team
    ):
        return Result(
            "block", "record", "Contact identity, update count or owner differs."
        )
    if (
        len(events) != 1
        or not events[0][0]
        or events[0][1:] != (key, p.trace, p.release, team)
    ):
        return Result(
            "block",
            "record",
            "Expected one new enquiry for this contact, version, attempt and team.",
        )
    if not after.notices or any(
        n[1:] != (events[0][0], p.trace) for n in after.notices
    ):
        return Result(
            "review", "notice", "Cannot reconcile each notice with the same event."
        )
    return Result(
        "match",
        "complete",
        "One intended change. Earlier history and other records stayed intact.",
    )


def exercise(case):
    if case not in {name for name, _, _ in FIXTURES}:
        raise ValueError("Only built-in examples are permitted.")
    p = Plan(
        "south" if case in {"south", "stuck_route"} else "north", case in RETURNING
    )
    with closing(sqlite3.connect(":memory:")) as db:
        seed(db, p)
        before = observe(db, 0)
        records = []
        for tick in range(1, p.window + 1):
            with db:
                produce(db, p, case, tick)
            records.append(observe(db, tick, complete=case != "unobserved"))
    return p, before, tuple(records)


def contrast(
    p: Plan,
    base: Observation,
    left: Observation,
    q: Plan,
    comparison_base: Observation,
    right: Observation,
) -> Result:
    """Only location may differ. Never infer routing from two status messages."""
    if (
        p.location == q.location
        or {p.location, q.location} != set(EXPECTED_TEAMS)
        or asdict(p) | {"location": q.location} != asdict(q)
        or base != comparison_base
        or not left.complete
        or not right.complete
    ):
        return Result(
            "review", "scope", "The pair does not isolate one approved change."
        )
    for plan, result in ((p, left), (q, right)):
        check = assess(plan, base, result)
        if check.decision != "match":
            return check

    def target(state):
        return [(c[0], c[1], c[2], c[3]) for c in state.contacts if c[1] == p.alias]

    a, b = target(left), target(right)
    if not (
        len(a) == len(b) == 1
        and a[0][:3] == b[0][:3]
        and a[0][3] == EXPECTED_TEAMS[p.location]
        and b[0][3] == EXPECTED_TEAMS[q.location]
    ):
        return Result(
            "block", "record", "The owner did not follow the approved location change."
        )
    return Result(
        "match", "complete", "The location change selected the other approved team."
    )


def run():
    examples = []
    packets = {}
    for case, expected, title in FIXTURES:
        plan, before, history = exercise(case)
        final = history[-1]
        answer = assess(plan, before, final)
        if answer.decision != expected:
            raise ValueError("Unexpected outcome for built-in case " + case)
        count_rule = (
            "review"
            if not final.complete
            else "match"
            if len(final.contacts) - len(before.contacts) == 1
            else "block"
        )
        data = {
            "agreed_change": asdict(plan),
            "starting_records": asdict(before),
            "observations": [asdict(f) for f in history],
        }
        code = "F" + canonical(data)[:12]
        if code in packets:
            raise ValueError("Duplicate exercise. Change the fixture.")
        packets[code] = data
        examples.append(
            {
                "code": code,
                "title": title,
                "decision": answer.decision,
                "count_only": count_rule,
                "first_signal": answer.stage,
                "reason": answer.reason,
            }
        )
    original, start, north = exercise("new")
    for case, decision in (("south", "match"), ("stuck_route", "block")):
        revised, base, south = exercise(case)
        if (
            contrast(original, start, north[-1], revised, base, south[-1]).decision
            != decision
        ):
            raise ValueError(
                "Paired route exercise did not isolate the planned change."
            )
    return examples, packets


def render(examples):
    counts = Counter(r["decision"] for r in examples)
    mistaken = sum(
        r["count_only"] == "match" and r["decision"] == "block" for r in examples
    )
    rows = "".join(
        "<tr>"
        + "".join(
            f"<{tag}>{html.escape(r[k])}</{tag}>"
            for tag, k in (
                ("th", "title"),
                ("td", "count_only"),
                ("td", "decision"),
                ("td", "first_signal"),
                ("td", "reason"),
            )
        )
        + "</tr>"
        for r in examples
    )
    return _page(
        "Enquiry experiment",
        f"""
<header class="top"><div class="word">Lazynext <span>/ Private research</span></div><strong>Invented records</strong></header>
<main id="main" tabindex="-1"><p class="kicker">Offline experiment</p>
<h1>Did the right enquiry reach the right team?</h1>
<p class="lead">A returning customer can update an existing contact. Two notices can describe one enquiry.
We compared the starting records with the final ones and checked the route, earlier history and unexpected changes.</p>
<ol class="dates"><li><b>{len(examples)}</b>Examples</li><li><b>{counts["match"]}</b>Matched the plan</li>
<li><b>{counts["block"]}</b>Blocked</li><li><b>{counts["review"]}</b>Need review</li></ol>
<section class="panel"><h2>How to read the exercise</h2>
<p>Counting one new contact would have let {mistaken} deliberately faulty examples through. That simple comparison ignores existing contacts.
These examples were designed here. A stronger, independently written test on unfamiliar work is still needed.</p>
<p>The first signal is the first visible problem. A person must check the cause. A match here cannot approve a release.
No real contact system was connected. No notification was sent.</p></section>
<section class="panel"><h2>What each test found</h2><div class="scroll" role="region" aria-label="Results" tabindex="0">
<table><thead><tr><th scope="col">Situation</th><th scope="col">Count only</th><th scope="col">Record check</th>
<th scope="col">First signal</th><th scope="col">Explanation</th></tr></thead><tbody>{rows}</tbody></table></div></section>
<p>Before a wider test, require three buyers funding the same need, new written permission,
an isolated test account and an independent reviewer. Stop whenever evidence is missing or contradictory.</p></main>""",
    )


def write_exercise(directory):
    examples, packets = run()
    directory.mkdir(mode=0o700, parents=True)
    private_file(directory / "Enquiries.html", render(examples))
    private_file(
        directory / "Observations.json",
        json.dumps(
            {
                "classification": "synthetic exercises only",
                "permitted_teams": EXPECTED_TEAMS,
                "columns": {
                    "contacts": ["id", "alias", "revision", "owner"],
                    "enquiries": ["id", "contact", "attempt", "release", "team"],
                    "notices": ["id", "event", "attempt"],
                    "trail": ["position", "stage", "state"],
                    "effects": ["id", "action"],
                },
                "cases": dict(sorted(packets.items())),
            },
            indent=2,
        ),
    )
    out = io.StringIO()
    csv_out = csv.writer(out)
    csv_out.writerow(
        [
            "case",
            "reviewer_code",
            "decision",
            "first_visible_problem",
            "minutes",
            "direct_usd",
            "evidence_ref",
        ]
    )
    for key in sorted(packets):
        csv_out.writerow([key] + [""] * 6)
    private_file(directory / "Independent-review.csv", out.getvalue())
    private_file(directory / "Answer-key.json", json.dumps(examples, indent=2))
    private_file(
        directory / "Instructions.txt",
        "Practice only. Keep the answer key and report away from reviewers. "
        "Give each authorized reviewer a clean copy of the observations and blank sheet. "
        "Identify the earliest supported discrepancy across browser, handler, queue and records. "
        "Use review if evidence is incomplete. Match requires the original history and all unrelated records "
        "to stay intact, one intended contact update or creation, one matching enquiry, the correct team, "
        "notices referring to that event and zero side effects. Record time and cost even for failures. "
        "Resolve disagreements with an independent engineer. A repair requires new approval.\n",
    )
    return dict(Counter(r["decision"] for r in examples))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--out", type=Path, required=True)
    args = cli.parse_args()
    try:
        print(json.dumps(write_exercise(args.out)))
    except OSError:
        cli.error("Use a new private folder. Existing results will not be replaced.")
