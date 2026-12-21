"""Pre-register the comparison and score the first planned attempt in every arm."""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal
from fractions import Fraction
from statistics import median

from .resilience import resilience
from .schema import METHODS, REPS, canonical, need

PREVIOUS_PROTOCOL = {
    "version": "paired-release/2",
    "repetitions": "A critical miss or unjustified pass on any attempt fails its check",
    "comparisons": "Require no worse primary direct cost and no worse error counts or coverage",
    "methods": list(METHODS),
    "repeats": REPS,
    "primary": "First planned attempt, no best-of selection",
    "minimum_historical_cases": 30,
    "minimum_agencies": 3,
    "minimum_coverage": 0.80,
    "maximum_false_alarm": 0.10,
    "minimum_median_savings": 0.30,
    "follow_up_days": 14,
    "independent_second_label": "1 in 5, deterministic hash order",
}
LABOR = (
    "setup_minutes",
    "maintenance_minutes",
    "review_minutes",
    "repair_minutes",
    "handover_minutes",
    "recovery_minutes",
)
THIRD_PROTOCOL = {
    **PREVIOUS_PROTOCOL,
    "version": "paired-release/3",
    "order": "Hash order by ticket within each repetition. Reset before each attempt.",
    "labels": "Blind independent labels before any outcomes. Resolve disagreements.",
    "labor": list(LABOR),
    "material_win": "One fewer error, 5 points more coverage or at least 10% less time or direct spend.",
    "stop": "Stop on an unauthorized effect, limit violation, unjustified or critical pass in any arm.",
}
PROTOCOL = {
    **THIRD_PROTOCOL,
    "version": "paired-release/4",
    "repetitions": "Score the first attempt. Check every repetition for a change of verdict.",
    "follow_up": "Require completed decisions and follow-up in all four arms.",
    "custody": "Separately retain the frozen register and the blind answers before any run.",
    "stop": "Stop for any wrong or unsupported pass on any attempt, unsafe effect or budget violation.",
    "observations": "Record setup, time to first issue and the cost of labor. Blanks stay unknown.",
}


def planned_order(digest, ticket):
    """Vary the order without letting a repeat replace a planned first try."""
    return [
        (method, n)
        for n in range(1, max(REPS.values()) + 1)
        for method in sorted(
            (m for m in METHODS if REPS[m] >= n),
            key=lambda m: canonical([digest, ticket, n, m]),
        )
    ]


def total_minutes(row):
    if any(row[k] is None for k in LABOR):
        return None
    return sum(row[k] for k in LABOR)


def attempt_cost(row):
    """Cents, including setup, reviewer, repair, handover and recovery labor."""
    if not row["operator_hourly_usd"] or total_minutes(row) is None:
        return None
    labor = sum(Decimal(str(row[k])) for k in LABOR)
    return row["direct_usd"] + labor * row["operator_hourly_usd"] / 60


def cost_total(rows):
    totals = [attempt_cost(r) for r in rows]
    if totals and None not in totals:
        return float(sum(totals) / 100)
    return None


def ratio(numerator, denominator):
    return {
        "n": numerator,
        "d": denominator,
        "value": round(numerator / denominator, 6) if denominator else None,
    }


def quantiles(values):
    series = sorted(values)
    return {
        "n": len(series),
        "median": round(median(series), 4) if series else None,
        "p90": round(series[math.ceil(0.9 * len(series)) - 1], 4) if series else None,
    }


def register(book, tables, *, freezing=False, protocol=PROTOCOL):
    tickets = sorted(tables["tickets"], key=lambda t: t["sequence"])
    need(
        [t["sequence"] for t in tickets] == list(range(1, len(tickets) + 1)),
        "Include each registration position starting at 1, including exclusions.",
    )
    splits = {}
    for t in tickets:
        if t["split"] == "excluded":
            need(t["exclusion"], "Every exclusion needs a reason.")
            continue
        need(not t["exclusion"], "An included case cannot have an exclusion.")
        need(
            t["scope_ref"] and t["criteria_ref"],
            "Included tickets need scope and acceptance references.",
        )
        need(
            t["kind"] != "synthetic" or t["split"] == "development",
            "Synthetic examples may only appear in the development split.",
        )
        for field in ("agency", "template", "site"):
            key = (field, t[field])
            need(
                splits.setdefault(key, t["split"]) == t["split"],
                "Development and blind sets share an agency, site or template.",
            )
    blind = [t for t in tickets if t["split"] == "blind"]
    if freezing:
        need(blind, "Register at least one real held-out ticket before freezing.")
        need(
            not any(tables[name] for name in ("attempts", "labels", "decisions")),
            "Freeze an empty-outcome register before labeling or running the comparison.",
        )
    # Hash the raw register in declared order. A separately retained pin also binds
    # exclusions and protocol. It cannot establish how a human obtained the data.
    entries = sorted(book["tables"]["tickets"], key=lambda t: int(t["sequence"]))
    digest = canonical(
        {
            "schema": book["schema"],
            "purpose": book["purpose"],
            "start": book["start"],
            "tickets": entries,
            "protocol": protocol,
        }
    )
    ranked = sorted(
        (t["ticket"] for t in blind), key=lambda key: canonical([digest, key])
    )
    second = ranked[: math.ceil(len(ranked) / 5)]
    return {
        "digest": digest,
        "blind": len(blind),
        "second_labels": second,
        "planned_blind_attempts": sum(REPS.values()) * len(blind),
        "protocol": protocol,
    }


def _labels(tables, tickets, selected):
    by_ticket = defaultdict(dict)
    evidence = set()
    for label in tables["labels"]:
        ticket = label["ticket"]
        need(
            ticket in tickets and label["independent"] == "yes",
            "Use an independent label on a registered included ticket.",
        )
        need(
            label["evidence_ref"] not in evidence,
            "Each independent label needs its own reference.",
        )
        evidence.add(label["evidence_ref"])
        by_ticket[ticket][label["role"]] = label
    truth, reviewers = {}, {}
    agreement = []
    for ticket in tickets:
        roles = by_ticket[ticket]
        reviewers[ticket] = {v["reviewer"] for v in roles.values()}
        need(
            len(reviewers[ticket]) == len(roles),
            "Use different people for independent labels.",
        )
        primary, second, judge = (
            roles.get(key, {}).get("truth")
            for key in ("primary", "second", "adjudicator")
        )
        need(
            not judge or (primary and second and primary != second),
            "Adjudication requires two conflicting labels.",
        )
        if primary and second and tickets[ticket]["split"] == "blind":
            agreement.append(primary == second)
        if not primary or (ticket in selected and not second):
            truth[ticket] = "pending"
        elif second and primary != second:
            truth[ticket] = judge or "pending"
        else:
            truth[ticket] = primary
    return truth, reviewers, ratio(sum(agreement), len(agreement))


def _answers(tables, head, blind):
    labels = sorted(
        (r for r in tables["labels"] if r["ticket"] in blind),
        key=lambda r: (r["ticket"], r["role"]),
    )
    return {
        "format": "paired-answers/1",
        "digest": canonical(["paired-answers/1", head, labels]),
        "labels": len(labels),
        "cases": len(blind),
    }


def seal_answers(book, tables, head):
    """Bind independent answers to the register before seeing any outcomes."""
    frozen = register(book, tables)
    need(head == frozen["digest"], "Use the original register for this study.")
    need(
        not tables["attempts"] and not tables["decisions"],
        "Seal the answers before any attempts or decisions.",
    )
    included = {t["ticket"]: t for t in tables["tickets"] if t["split"] != "excluded"}
    blind = {i for i, t in included.items() if t["split"] == "blind"}
    truth, _, _ = _labels(tables, included, set(frozen["second_labels"]))
    need(
        blind and all(truth[i] != "pending" for i in blind)
        and all(r["blinded"] == "yes" for r in tables["labels"] if r["ticket"] in blind),
        "Obtain all blind answers and resolve disagreements. Keep unknowns explicit.",
    )
    return _answers(tables, head, blind)


def _runs(tables, tickets, reviewers, as_of):
    attempts, decisions, unsafe, violations, disputed = {}, {}, [], [], []
    refs = {label["evidence_ref"] for label in tables["labels"]}
    operators = defaultdict(set)
    versions = {}
    decision_refs = set()
    for row in tables["attempts"]:
        ticket, method, rep = row["ticket"], row["method"], row["repeat"]
        need(ticket in tickets, "Attempts require a registered, included ticket.")
        t = tickets[ticket]
        need(
            rep <= REPS[method],
            "An additional attempt needs a separate study. Do not replace an earlier run.",
        )
        need(
            row["evidence_ref"] not in refs, "Each attempt must have distinct evidence."
        )
        refs.add(row["evidence_ref"])
        need(
            row["operator"] not in reviewers[ticket],
            "A test operator cannot label its own ticket.",
        )
        key = (ticket, method, rep)
        operators[ticket].add(row["operator"])
        attempts[key] = row
        if (
            versions.setdefault((method, t["split"]), row["version_ref"])
            != row["version_ref"]
        ):
            violations.append(key)
        if row["incident"] != "none":
            unsafe.append(key)
        if row["setup_result"] not in (None, "ready") and row["verdict"] != "unknown":
            disputed.append(key)
        first = row["first_issue_minutes"]
        if first is not None and (first > row["elapsed_minutes"] or row["verdict"] != "block"):
            violations.append(key)
        if any(row[k] != t[k] for k in ("release", "scope_ref", "criteria_ref")):
            unsafe.append(key)
        if (
            row["elapsed_minutes"] > t["minutes_cap"]
            or row["direct_usd"] > t["spend_cap_usd"]
            or row["review_minutes"] > row["elapsed_minutes"]
        ):
            violations.append(key)
        if row["verdict"] == "pass" and (
            row["browser"] != "pass"
            or row["destination"] != "exact"
            or row["reason"] != "matched"
        ):
            disputed.append(key)
    for key in attempts:
        if key[2] > 1:
            need((*key[:2], key[2] - 1) in attempts, "An earlier attempt is missing.")
    for row in tables["decisions"]:
        pair = (row["ticket"], row["method"])
        first = attempts.get((*pair, 1))
        need(first, "A decision requires the first planned attempt.")
        need(row["reviewer"] not in operators[pair[0]],
             "An operator cannot sign off their own run or a competing method on that ticket.")
        need(row["reviewer"] not in reviewers[pair[0]],
             "Use a separate reviewer who did not supply the independent answer.")
        when, through, reopened = (
            row["decision_date"],
            row["followed_through"],
            row["same_cause_reopen"],
        )
        if row["decision"] == "pending":
            need(
                not any((when, through, reopened, row["decision_ref"])),
                "A pending decision cannot have an outcome.",
            )
        else:
            need(
                when and when <= as_of and row["decision_ref"],
                "A reviewer decision needs a dated, independent reference.",
            )
            need(
                row["decision_ref"] not in decision_refs and row["decision_ref"] not in refs,
                "Each reviewer decision needs its own evidence.",
            )
            decision_refs.add(row["decision_ref"])
        if row["decision"] == "accepted":
            need(
                first["verdict"] == "pass",
                "Only the first planned pass may count as an acceptance.",
            )
            for n in range(2, REPS[pair[1]] + 1):
                repeat = attempts.get((*pair, n))
                if repeat and repeat["verdict"] != "pass":
                    disputed.append((*pair, n))
            need(
                not through or when <= through <= as_of,
                "Follow-up cannot precede sign-off or be in the future.",
            )
            need(
                not reopened or (through and when <= reopened <= through),
                "Check the reopen date against follow-up.",
            )
        else:
            need(not through and not reopened, "Only a closure can reopen.")
        decisions[pair] = row
    return attempts, decisions, sorted(set(unsafe)), sorted(set(violations)), sorted(set(disputed))


def _outcome(rows, ids, method):
    return {i: rows.get((i, method, 1), {}).get("verdict", "unknown") for i in ids}


def _duration(decisions, method, ids, as_of):
    closed = [
        d
        for (i, m), d in decisions.items()
        if i in ids and m == method and d["decision"] == "accepted"
    ]
    days = PROTOCOL["follow_up_days"]
    mature = [d for d in closed if (as_of - d["decision_date"]).days >= days]
    followed = [
        d
        for d in mature
        if d["followed_through"]
        and (d["followed_through"] - d["decision_date"]).days >= days
    ]
    reopened = sum(
        bool(
            d["same_cause_reopen"]
            and (d["same_cause_reopen"] - d["decision_date"]).days <= days
        )
        for d in followed
    )
    return {
        "closed": len(closed),
        "not_yet_mature": len(closed) - len(mature),
        "missing_follow_up": len(mature) - len(followed),
        "reopened_14d": ratio(reopened, len(followed)),
    }


def _method(tickets, truth, runs, decisions, name, as_of):
    ids = set(tickets)
    verdict = _outcome(runs, ids, name)
    broken = {i for i in ids if truth[i] == "broken"}
    good = {i for i in ids if truth[i] == "good"}
    critical = {i for i in broken if tickets[i]["critical"] == "yes"}
    failed = sum(verdict[i] == "pass" for i in broken)
    observations = [r for (i, m, n), r in runs.items() if i in ids and m == name]
    wrong = sum(r["ticket"] in broken and r["verdict"] == "pass" for r in observations)
    primaries = [r for r in observations if r["repeat"] == 1]
    issues = [r for r in observations if r["verdict"] == "block"]
    costed = [r for r in observations if attempt_cost(r) is not None]
    expected = len(ids) * REPS[name]
    full_minutes = [total_minutes(r) for r in primaries]
    questionable = {i for i in ids if truth[i] not in {"good", "broken"}}
    by_stack = {}
    for stack in sorted({t["stack"] for t in tickets.values()}):
        group = [i for i in ids if tickets[i]["stack"] == stack]
        by_stack[stack] = ratio(sum(verdict[i] == "unknown" for i in group), len(group))
    return {
        "planned_attempts": len(ids) * REPS[name],
        "setup_failures": sum(r["setup_result"] == "failed" for r in observations),
        "setups_unreported": expected - sum(r["setup_result"] is not None for r in observations),
        "setup_not_ready": sum(r["setup_result"] not in (None, "ready") for r in observations),
        "missing_issue_times": sum(r["first_issue_minutes"] is None for r in issues),
        "first_issue_minutes": quantiles(
            r["first_issue_minutes"] for r in issues if r["first_issue_minutes"] is not None
        ),
        "unpriced_attempts": expected - len(costed),
        "primary_with_labor_usd": cost_total(primaries) if len(primaries) == len(ids) else None,
        "all_with_labor_usd": cost_total(observations) if len(observations) == expected else None,
        "reported_attempts": len(observations),
        "missing_primary": len(ids) - len(primaries),
        "coverage": ratio(sum(v != "unknown" for v in verdict.values()), len(ids)),
        "false_approval": ratio(failed, len(broken)),
        "wrong_passes_including_repeats": wrong,
        "false_alarm": ratio(sum(verdict[i] == "block" for i in good), len(good)),
        "critical_false_approval": ratio(
            sum(verdict[i] == "pass" for i in critical), len(critical)
        ),
        "critical_false_approval_attempts": sum(
            r["ticket"] in critical and r["verdict"] == "pass" for r in observations
        ),
        "unsupported_passes": sum(verdict[i] == "pass" for i in questionable),
        "unsupported_passes_all_attempts": sum(
            r["ticket"] in questionable and r["verdict"] == "pass" for r in observations
        ),
        "direct_usd_primary": sum(r["direct_usd"] for r in primaries) / 100,
        "elapsed_minutes": quantiles(r["elapsed_minutes"] for r in primaries),
        "unknowns_by_stack_including_missing": by_stack,
        "review_minutes": quantiles(r["review_minutes"] for r in primaries),
        "total_minutes": quantiles(n for n in full_minutes if n is not None),
        "missing_cost_breakdowns": sum(total_minutes(r) is None for r in observations),
        "labor_minutes_all_attempts": {
            k: round(sum(r[k] for r in observations), 4)
            if observations and all(r[k] is not None for r in observations)
            else None
            for k in LABOR
        },
        "review_minutes_all_attempts": round(
            sum(r["review_minutes"] for r in observations), 2
        ),
        "repair_minutes_all_attempts": round(
            sum(r["repair_minutes"] for r in observations), 2
        ),
        "direct_usd_all_attempts": sum(r["direct_usd"] for r in observations) / 100,
        "inconsistent_results": sum(
            len(
                {
                    runs[(i, name, n)]["verdict"]
                    for n in range(1, REPS[name] + 1)
                    if (i, name, n) in runs
                }
            )
            > 1
            for i in ids
        ),
        "unresolved_labels": len(questionable),
        "decisions_reported": sum(
            1
            for (i, m), d in decisions.items()
            if i in ids and m == name and d["decision"] != "pending"
        ),
        "independent_case_upper_95_if_zero": round(1 - 0.05 ** (1 / len(broken)), 6)
        if broken and not wrong and all(
            runs.get((i, name, n), {}).get("verdict") == "block"
            for i in broken for n in range(1, REPS[name] + 1)
        )
        else None,
        **_duration(decisions, name, ids, as_of),
    }


def _paired(rows, tickets, other):
    def measured(row):
        if total_minutes(row) is None:
            return None
        return sum(Fraction(str(row[k])) for k in LABOR)

    pairs = [
        (
            measured(rows[(i, other, 1)]),
            measured(rows[(i, "lazynext", 1)]),
        )
        for i in tickets
        if (i, other, 1) in rows and (i, "lazynext", 1) in rows
    ]
    full = [(a, b) for a, b in pairs if a is not None and b is not None]
    values = [(a - b) / a for a, b in full if a > 0]
    saving = median(values) if values else None
    return {
        "matched": len(pairs),
        "complete": len(full),
        "positive_baseline": len(values),
        "median_fraction_saved": round(float(saving), 6) if saving is not None else None,
        "meets_30_percent": saving is not None and saving >= Fraction(3, 10),
        "meets_10_percent": saving is not None and saving >= Fraction(1, 10),
        "minutes_saved": quantiles(float(a - b) for a, b in full),
    }


def evaluate(book, tables, as_of: date, head: str | None, answers: str | None = None):
    frozen = register(book, tables)
    legacy = bool(head and head != frozen["digest"])
    if legacy:
        frozen = register(book, tables, protocol=THIRD_PROTOCOL)
        if head != frozen["digest"]:
            frozen = register(book, tables, protocol=PREVIOUS_PROTOCOL)
    if head is not None:
        need(
            head == frozen["digest"],
            "Register changed or supplied pin is incorrect. No comparison was certified.",
        )
    included = {t["ticket"]: t for t in tables["tickets"] if t["split"] != "excluded"}
    blind = {i: t for i, t in included.items() if t["split"] == "blind"}
    truth, reviewers, agreement = _labels(
        tables, included, set(frozen["second_labels"])
    )
    if answers is not None:
        need(
            head and not legacy and answers == _answers(tables, head, blind)["digest"],
            "Blind answers changed or either independent reference is incorrect.",
        )
    runs, decisions, unsafe, budget, disputed = _runs(
        tables, included, reviewers, as_of
    )
    methods = {m: _method(blind, truth, runs, decisions, m, as_of) for m in METHODS}
    paired = {m: _paired(runs, blind, m) for m in METHODS if m != "lazynext"}
    current, lazy = methods["current"], methods["lazynext"]
    historical = [t for t in blind.values() if t["kind"] == "historical"]
    counts = {
        k: len({t[k] for t in blind.values()})
        for k in ("site", "agency", "template", "stack")
    }
    timing = paired["current"]
    expected = {
        (ticket, method, n): position
        for ticket in blind
        for position, (method, n) in enumerate(
            planned_order(frozen["digest"], ticket), 1
        )
    }
    ordered = {key: value for key, value in runs.items() if key in expected}
    resets = [r["reset_ref"] for r in ordered.values() if r["reset_ref"]]
    incomplete_order = sum(r["position"] != expected[k] for k, r in ordered.items())
    unblinded = sum(
        l["blinded"] != "yes" for l in tables["labels"] if l["ticket"] in blind
    )
    unsupported = sum(
        r["verdict"] == "pass" and truth[r["ticket"]] not in ("good", "broken")
        for r in runs.values()
    )
    critical_passes = sum(
        r["verdict"] == "pass"
        and truth[r["ticket"]] == "broken"
        and included[r["ticket"]]["critical"] == "yes"
        for r in runs.values()
    )
    wrong_passes = sum(
        r["verdict"] == "pass" and truth[r["ticket"]] == "broken"
        for r in runs.values()
    )

    def lower_than(metric, limit):
        return metric["d"] > 0 and metric["n"] <= metric["d"] * limit

    def durable(m):
        return bool(
            m["reopened_14d"]["d"]
            and not m["missing_follow_up"]
            and not m["not_yet_mature"]
        )

    def better_than(other):
        return (
            lazy["false_approval"]["n"] <= other["false_approval"]["n"]
            and lazy["false_alarm"]["n"] <= other["false_alarm"]["n"]
            and lazy["coverage"]["n"] >= other["coverage"]["n"]
            and lazy["direct_usd_primary"] <= other["direct_usd_primary"]
            and lazy["primary_with_labor_usd"] is not None
            and other["primary_with_labor_usd"] is not None
            and lazy["primary_with_labor_usd"] <= other["primary_with_labor_usd"]
        )

    def at_least(metric, threshold):
        return metric["d"] > 0 and metric["n"] >= metric["d"] * threshold

    gates = {
        "field_register_matched": bool(
            head and not legacy and book["purpose"] == "field"
        ),
        "independent_answers_matched": bool(answers),
        "varied_order_and_distinct_resets": bool(expected)
        and not incomplete_order
        and len(set(resets)) == len(expected),
        "labor_including_setup_measured": bool(ordered)
        and all(total_minutes(r) is not None for r in ordered.values()),
        "setup_timing_and_full_costs_recorded": bool(ordered)
        and all(
            m["setups_unreported"] == m["missing_issue_times"] == m["unpriced_attempts"] == 0
            for m in methods.values()
        ),
        "30_historical_cases_3_agencies": len(historical) >= 30
        and len({t["agency"] for t in historical}) >= 3,
        "independent_labels_complete": bool(
            blind and not unblinded and all(truth[i] != "pending" for i in blind)
        ),
        "all_planned_attempts": bool(
            blind
            and all(
                m["reported_attempts"] == m["planned_attempts"]
                for m in methods.values()
            )
        ),
        "same_verdict_on_every_repeat": bool(ordered) and all(
            m["reported_attempts"] == m["planned_attempts"] and not m["inconsistent_results"]
            for m in methods.values()
        ),
        "all_decisions_and_follow_up": bool(blind) and all(
            m["decisions_reported"] == len(blind) and durable(m) for m in methods.values()
        ),
        "no_scope_version_or_budget_exceptions": bool(blind and runs)
        and not (unsafe or budget or disputed),
        "critical_failures_observed_and_none_passed": bool(
            lazy["critical_false_approval"]["d"]
        )
        and critical_passes == 0,
        "no_wrong_approvals_including_repeats": bool(runs) and wrong_passes == 0,
        "no_unjustified_pass": bool(lazy["reported_attempts"])
        and unsupported == 0
        and not disputed,
        "coverage_at_least_80_percent": at_least(lazy["coverage"], 0.80),
        "false_alarm_at_most_10_percent": lower_than(lazy["false_alarm"], 0.10),
        "paired_savings_at_least_30_percent": bool(
            timing["positive_baseline"] == len(blind)
            and timing["meets_30_percent"]
        ),
        "no_worse_reopening": current["decisions_reported"]
        == lazy["decisions_reported"]
        == len(blind)
        and durable(current)
        and durable(lazy)
        and lazy["reopened_14d"]["value"] <= current["reopened_14d"]["value"],
    }
    comparison = {}
    for name in ["fixed", "agent"]:
        other = methods[name]
        advantage = better_than(other) and (
            lazy["false_approval"]["n"] < other["false_approval"]["n"]
            or lazy["false_alarm"]["n"] < other["false_alarm"]["n"]
            or (
                len(blind) > 0
                and lazy["coverage"]["n"] - other["coverage"]["n"] >= 0.05 * len(blind)
            )
            or (
                other["direct_usd_primary"] > 0
                and lazy["direct_usd_primary"] <= 0.90 * other["direct_usd_primary"]
            )
            or (
                paired[name]["positive_baseline"] == len(blind)
                and paired[name]["meets_10_percent"]
            )
        )
        comparison[name] = (
            "review evidence"
            if all(gates.values()) and advantage
            else "no demonstrated advantage"
        )
    return {
        "register": {k: v for k, v in frozen.items() if k != "second_labels"},
        "legacy_register_read_only": legacy,
        "additional_review_required": len(frozen["second_labels"]),
        "out_of_order_attempts": incomplete_order,
        "missing_or_reused_resets": len(ordered) - len(set(resets)),
        "labels_without_blinding": unblinded,
        "critical_passes_all_methods": critical_passes,
        "wrong_passes_all_methods": wrong_passes,
        "passes_without_known_truth": unsupported,
        "pin_matched": bool(head),
        "answers_matched": bool(answers),
        "counts": counts,
        "distinct_cases": len(blind),
        "historical": sum(t["kind"] == "historical" for t in blind.values()),
        "exclusions": dict(
            Counter(
                t["exclusion"] for t in tables["tickets"] if t["split"] == "excluded"
            )
        ),
        "development": len(included) - len(blind),
        "agreement": agreement,
        "truth": dict(Counter(truth[i] for i in blind)),
        "methods": methods,
        "paired_against": paired,
        "safety_stops": len(unsafe),
        "budget_or_version_exceptions": len(budget),
        "unsupported_receipt_claims": len(disputed),
        "gates": gates,
        "thresholds_met": all(gates.values()),
        "resilience": resilience(
            blind,
            truth,
            runs,
            decisions,
            LABOR,
            as_of,
            PROTOCOL["follow_up_days"],
            qualified=all(gates.values())
            and all(status == "review evidence" for status in comparison.values()),
        ),
        "comparisons": comparison,
        "stop": bool(unsafe or disputed or budget or wrong_passes or unsupported),
    }
