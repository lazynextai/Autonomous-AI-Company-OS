"""The dashboard gets only a fixed, small set of counts and diagnostics.

Never forward identifiers, free text, contact information, pins or raw study rows.
A file opened in the dashboard is an operator's statement, never an authority.
"""

from __future__ import annotations


def owner_summary(result: dict) -> dict:
    c = result["comparison"]
    d = result["discovery"]
    a = result["agency"]
    adoption = result["channels"]["adoption"]["organizations"]
    sensitivity = c["resilience"]
    pressure = a["price_pressure"]
    folds = sensitivity["methods"]["current"]
    state = "open"
    if c["stop"]:
        state = "stop"
    elif sensitivity["eligible_for_review"]:
        state = "review"
    elif c["thresholds_met"]:
        state = (
            "fragile"
            if all(v == "review evidence" for v in c["comparisons"].values())
            else "tie"
        )
    return {
        "format": "lazynext-agency-summary/1",
        "purpose": result["purpose"],
        "asOf": result["as_of"],
        "comparison": state,
        "qualified": d["qualified"],
        "costly": d["recent_costly_incidents"],
        "permissions": d["authorized_replays"],
        "budgets": d["dated_budget_reviews"],
        "collected": a["collected_450_pilots"],
        "accepted": a["accepted_450_pilots_with_cleanup"],
        "renewed": a["qualified_renewals_with_accepted_work"],
        "returnedUnaided": adoption["returned_unassisted"],
        "cases": sensitivity["cases"],
        "agencies": sensitivity["agencies"],
        "planned": folds["planned"],
        "held": folds["held_up"],
        "checked": folds["checked"],
        "criticalMisses": c["critical_passes_all_methods"],
        "leastSaved": folds["least_saved_fraction"]
        if folds["checked"] == folds["planned"]
        else None,
        "margin": a["qualified_recurring_margin"],
        "topShare": pressure["largest_share"],
        "afterExit": pressure["monthly_contribution_usd_after_largest_leaves"],
        "lowerPriceMargin": pressure["margin_at_20_percent_lower_price"],
    }
