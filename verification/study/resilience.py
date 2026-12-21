"""Additional checks on pricing and historical comparisons. Emit no agency codes.

These are diagnostics outside the registered comparison. A favorable sample
can prompt a human review. It cannot establish a lasting competitive advantage.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from decimal import Decimal

from .schema import METHODS


def _paired_history(tickets, truth, runs, decisions, labor, as_of, follow_up):
    by_agency = defaultdict(Counter)
    for ticket, info in tickets.items():
        if info["kind"] != "historical" or info["split"] != "blind":
            continue
        c = by_agency[info["agency"]]
        c["cases"] += 1
        label = truth[ticket]
        c[label] += 1
        if label not in {"broken", "good"}:
            c["unresolved"] += 1
        for name in METHODS:
            row = runs.get((ticket, name, 1))
            if not row or any(row[k] is None for k in labor):
                c["incomplete"] += 1
                continue
            # Decimal minute totals avoid changing a threshold through rounding.
            c[name, "minutes"] += sum(Decimal(str(row[k])) for k in labor)
            c[name, "spend"] += row["direct_usd"]
            if row["operator_hourly_usd"]:
                c[name, "loaded"] += row["direct_usd"] + (
                    sum(Decimal(str(row[k])) for k in labor) * row["operator_hourly_usd"] / 60
                )
            else:
                c["incomplete"] += 1
            c[name, "miss"] += label == "broken" and row["verdict"] == "pass"
            c[name, "alarm"] += label == "good" and row["verdict"] == "block"
            c[name, "known", label] += row["verdict"] != "unknown"
            if name not in ("current", "lazynext"):
                continue
            d = decisions.get((ticket, name))
            if not d or d["decision"] == "pending":
                c["pending"] += 1
            elif d["decision"] == "accepted":
                start = d["decision_date"]
                through = d["followed_through"]
                reopened = d["same_cause_reopen"]
                if (
                    (as_of - start).days < follow_up
                    or not through
                    or (through - start).days < follow_up
                ):
                    c["pending"] += 1
                else:
                    c[name, "closed"] += 1
                    c[name, "reopened"] += bool(
                        reopened and (reopened - start).days <= follow_up
                    )
    return by_agency


def _check(c, other):
    ours = "lazynext"
    if (
        c["incomplete"]
        or c["unresolved"]
        or not c["good"]
        or not c["broken"]
        or not c[other, "minutes"]
    ):
        return None, None
    saving = 1 - c[ours, "minutes"] / c[other, "minutes"]
    known = {k: c[ours, "known", k] - c[other, "known", k] for k in ("good", "broken")}
    safe = (
        all(c[ours, k] <= c[other, k] for k in ("miss", "alarm", "minutes", "spend", "loaded"))
        and min(known.values()) >= 0
    )
    if other == "current":
        if c["pending"] or any(not c[m, "closed"] for m in (ours, other)):
            return None, None
        durable = (
            c[ours, "reopened"] * c[other, "closed"]
            <= c[other, "reopened"] * c[ours, "closed"]
        )
        return safe and durable and saving >= Decimal("0.30"), saving
    material = (
        c[ours, "miss"] < c[other, "miss"]
        or c[ours, "alarm"] < c[other, "alarm"]
        or sum(known.values()) * 20 >= c["cases"]
        or (c[other, "spend"] > 0 and c[ours, "spend"] * 10 <= c[other, "spend"] * 9)
        or saving >= Decimal("0.10")
    )
    return safe and material, saving


def resilience(tickets, truth, runs, decisions, labor, as_of, follow_up, *, qualified):
    """Subtract sufficient totals instead of repeatedly rescanning all records."""
    groups = _paired_history(tickets, truth, runs, decisions, labor, as_of, follow_up)
    total = Counter()
    for group in groups.values():
        total.update(group)
    n = len(groups)
    enough = n >= 3 and total["cases"] >= 30
    arms = {}
    for name in METHODS:
        if name == "lazynext":
            continue
        all_pass, all_saved = _check(total, name)
        # Each omitted agency is a single check, regardless of its ticket count.
        folds = (
            [_check(total - left_out, name) for left_out in groups.values()]
            if enough
            else []
        )
        measured = [s for _, s in folds if s is not None]
        wins = sum(outcome is True for outcome, _ in folds)
        arms[name] = {
            "checked": len(measured),
            "planned": len(folds),
            "held_up": wins,
            "all_historical_minutes_saved_fraction": float(all_saved)
            if all_saved is not None
            else None,
            "least_saved_fraction": float(min(measured)) if measured else None,
            "strong_across_agencies": bool(
                qualified and enough and all_pass and wins == n
            ),
        }
    return {
        "cases": total["cases"],
        "agencies": n,
        "largest_case_share": max(c["cases"] for c in groups.values()) / total["cases"]
        if n
        else None,
        "methods": arms,
        "eligible_for_review": all(a["strong_across_agencies"] for a in arms.values()),
        "basis": "Historical blind tickets only. Totals include all first-attempt labor. Leave one agency out at a time. This additional check cannot change the registered result.",
    }


def price_pressure(records, active, incomplete):
    """Remove one current buyer at a time. Keep all recorded delivery costs.

    This is a short-term cash stress scenario, not a prediction of churn.
    Only the current qualified recurring group contributes. Never hide missing costs.
    """
    costs = sum(r["cost"] for r in records)
    income = Counter()
    for r in records:
        if r["paid"]:
            income[r["agency"]] += r["paid"]
    total = sum(income.values())
    largest = max(income.values(), default=0)
    complete = bool(
        total
        and not incomplete
        and all(r["complete"] for r in records)
        and set(income) == active
    )
    after = total - largest
    return {
        "paying_organizations": len(income),
        "complete": complete,
        "largest_share": largest / total if complete else None,
        "monthly_usd_after_largest_leaves": after / 100 if complete else None,
        "monthly_contribution_usd_after_largest_leaves": round((after - costs) / 100, 2)
        if complete
        else None,
        "margin_at_20_percent_lower_price": round(1 - costs / (total * 0.8), 6)
        if complete
        else None,
        "basis": "Two separate scenarios for current recurring collections from qualified buyers. Hold all recorded direct costs fixed, before acquisition and overhead.",
    }
