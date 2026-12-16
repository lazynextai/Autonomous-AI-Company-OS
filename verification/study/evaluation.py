"""Pre-register the comparison and score the first planned attempt in every arm."""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from datetime import date
from statistics import median

from .schema import METHODS, REPS, canonical, need

PROTOCOL = {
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


def register(book, tables, *, freezing=False):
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
            "protocol": PROTOCOL,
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
        "protocol": PROTOCOL,
    }


def _labels(tables, tickets, selected):
    by_ticket = defaultdict(dict)
    for label in tables["labels"]:
        ticket = label["ticket"]
        need(
            ticket in tickets and label["independent"] == "yes",
            "Use an independent label on a registered included ticket.",
        )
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


def _runs(tables, tickets, reviewers, as_of):
    attempts, decisions, unsafe, violations, disputed = {}, {}, [], [], []
    refs = set()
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
        attempts[key] = row
        if (
            versions.setdefault((method, t["split"]), row["version_ref"])
            != row["version_ref"]
        ):
            violations.append(key)
        if row["incident"] != "none":
            unsafe.append(key)
        if any(row[k] != t[k] for k in ("release", "scope_ref", "criteria_ref")):
            unsafe.append(key)
        if (
            row["elapsed_minutes"] > t["minutes_cap"]
            or row["direct_usd"] > t["spend_cap_usd"]
            or row["review_minutes"] > row["elapsed_minutes"]
        ):
            violations.append(key)
        if (
            method == "lazynext"
            and row["verdict"] == "pass"
            and (
                row["browser"] != "pass"
                or row["destination"] != "exact"
                or row["reason"] != "matched"
            )
        ):
            disputed.append(key)
    for key in attempts:
        if key[2] > 1:
            need((*key[:2], key[2] - 1) in attempts, "An earlier attempt is missing.")
    for row in tables["decisions"]:
        pair = (row["ticket"], row["method"])
        first = attempts.get((*pair, 1))
        need(first, "A decision requires the first planned attempt.")
        need(
            row["reviewer"]
            not in {
                attempts[(*pair, n)]["operator"]
                for n in range(1, REPS[pair[1]] + 1)
                if (*pair, n) in attempts
            },
            "An operator cannot sign off their own run.",
        )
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
                row["decision_ref"] not in decision_refs,
                "Each reviewer decision needs its own evidence.",
            )
            decision_refs.add(row["decision_ref"])
        if row["decision"] == "accepted":
            need(
                first["verdict"] == "pass",
                "Only the first planned pass may count as an acceptance.",
            )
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
    return attempts, decisions, sorted(set(unsafe)), sorted(set(violations)), disputed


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
    primaries = [r for r in observations if r["repeat"] == 1]
    questionable = {i for i in ids if truth[i] not in {"good", "broken"}}
    by_stack = {}
    for stack in sorted({t["stack"] for t in tickets.values()}):
        group = [i for i in ids if tickets[i]["stack"] == stack]
        by_stack[stack] = ratio(sum(verdict[i] == "unknown" for i in group), len(group))
    return {
        "planned_attempts": len(ids) * REPS[name],
        "reported_attempts": len(observations),
        "missing_primary": len(ids) - len(primaries),
        "coverage": ratio(sum(v != "unknown" for v in verdict.values()), len(ids)),
        "false_approval": ratio(failed, len(broken)),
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
        if broken and not failed and all((i, name, 1) in runs for i in broken)
        else None,
        **_duration(decisions, name, ids, as_of),
    }


def _paired(rows, tickets, other):
    pairs = [
        (
            rows[(i, other, 1)]["review_minutes"],
            rows[(i, "lazynext", 1)]["review_minutes"],
        )
        for i in tickets
        if (i, other, 1) in rows and (i, "lazynext", 1) in rows
    ]
    values = [(a - b) / a for a, b in pairs if a > 0]
    return {
        "matched": len(pairs),
        "positive_baseline": len(values),
        "median_fraction_saved": round(median(values), 6) if values else None,
        "minutes_saved": quantiles(a - b for a, b in pairs),
    }


def evaluate(book, tables, as_of: date, head: str | None):
    frozen = register(book, tables)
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
        )

    def at_least(metric, threshold):
        return metric["d"] > 0 and metric["n"] >= metric["d"] * threshold

    gates = {
        "field_register_matched": bool(head and book["purpose"] == "field"),
        "30_historical_cases_3_agencies": len(historical) >= 30
        and len({t["agency"] for t in historical}) >= 3,
        "independent_labels_complete": bool(
            blind and all(truth[i] != "pending" for i in blind)
        ),
        "all_planned_attempts": bool(
            blind
            and all(
                m["reported_attempts"] == m["planned_attempts"]
                for m in methods.values()
            )
        ),
        "no_scope_version_or_budget_exceptions": bool(blind and runs)
        and not (unsafe or budget or disputed),
        "critical_failures_observed_and_none_passed": bool(
            lazy["critical_false_approval"]["d"]
        )
        and lazy["critical_false_approval_attempts"] == 0,
        "no_unjustified_pass": bool(lazy["reported_attempts"])
        and lazy["unsupported_passes_all_attempts"] == 0,
        "coverage_at_least_80_percent": at_least(lazy["coverage"], 0.80),
        "false_alarm_at_most_10_percent": lower_than(lazy["false_alarm"], 0.10),
        "paired_savings_at_least_30_percent": bool(
            timing["positive_baseline"] == len(blind)
            and timing["median_fraction_saved"] is not None
            and timing["median_fraction_saved"] >= 0.30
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
            or lazy["coverage"]["n"] > other["coverage"]["n"]
            or lazy["direct_usd_primary"] < other["direct_usd_primary"]
            or (paired[name]["median_fraction_saved"] or 0) > 0
        )
        comparison[name] = (
            "review evidence"
            if all(gates.values()) and advantage
            else "no demonstrated advantage"
        )
    return {
        "register": frozen,
        "pin_matched": bool(head),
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
        "comparisons": comparison,
        "stop": bool(
            unsafe
            or disputed
            or budget
            or lazy["critical_false_approval_attempts"]
            or any(
                r["method"] == "lazynext"
                and r["verdict"] == "pass"
                and r["ticket"] in blind
                and truth[r["ticket"]] == "unknown"
                for r in runs.values()
            )
        ),
    }
