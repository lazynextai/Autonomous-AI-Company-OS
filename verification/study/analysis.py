"""Evidence summary. Never publish, onboard, send, approve or change a live account."""

from __future__ import annotations

from datetime import date, timedelta

from .business import analyze_business
from .evaluation import evaluate
from .schema import parse


def analyze(book: dict, as_of: date, head=None) -> dict:
    tables = parse(book)
    technical = evaluate(book, tables, as_of, head)
    business = analyze_business(tables, as_of)
    agency = business["agency"]
    recurring_margin = agency["qualified_recurring_margin"]
    ready = {
        "field_records": book["purpose"] == "field" and any(tables.values()),
        "discovery": business["discovery"]["gate"],
        "comparison": technical["thresholds_met"],
        "three_scoped_pilots": agency["agreed_450_pilots"] >= 3,
        "three_full_collections": agency["collected_450_pilots"] >= 3,
        "three_reviewed_and_closed": agency["accepted_450_pilots_with_cleanup"] >= 3,
        "two_collected_renewals": agency["qualified_renewals_with_accepted_work"] >= 2,
        "observed_margin": recurring_margin is not None and recurring_margin >= 0.75,
    }
    requests = business["funded_matching_requests"]
    review = all(ready.values()) and not technical["stop"]
    stronger = all(
        value == "review evidence" for value in technical["comparisons"].values()
    )
    stable = technical["resilience"]["eligible_for_review"]
    portfolio = (
        review
        and stronger
        and stable
        and agency["current_payers"] >= 10
        and agency["returning_qualified_payers_with_delivery"] >= 10
        and agency["setup_time_declining_in_sample"]
        and agency["falling_repeat_costs"]
        and agency["returning_buyers_set_up_without_founder"] >= 2
        and sum(m["paying"] > 0 for m in agency["monthly"].values()) >= 2
        and not agency["missing_current_observations"]
    )
    discovery = business["discovery"]
    if technical["stop"]:
        decision = "Stop and review the incident, scope, budget or critical error."
    elif book["purpose"] == "training":
        decision = "Training example only. No field result."
    elif discovery["qualified"] >= 20 and discovery["recent_costly_incidents"] < 8:
        decision = "Pause new form work. Investigate a more frequent, costly problem from the interviews."
    elif (
        discovery["in_segment_before_access"] >= 20
        and discovery["authorized_replays"] < 5
    ):
        decision = "Try a customer-run, read-only check. Leave delivery unverified without independent evidence."
    elif not ready["discovery"]:
        decision = "Collect evidence about the last failed release and permission to replay it."
    elif not ready["comparison"]:
        decision = (
            "Review the held-out comparison and missing observations before expanding."
        )
    elif not stronger:
        decision = (
            "Test the simpler alternative. A technical advantage remains unproven."
        )
    elif not stable:
        decision = "Check whether one agency is driving the result. Review costs, errors and incomplete comparisons."
    elif ready["three_full_collections"] and not ready["two_collected_renewals"]:
        decision = (
            "Treat this as project work. Ask what would lead to another paid review."
        )
    elif not review:
        decision = (
            "Keep the service supervised. Verify renewals and full delivery costs."
        )
    else:
        decision = (
            "Review the evidence with the customer before considering a wider pilot."
        )
    start = date.fromisoformat(book["start"])
    return {
        "purpose": book["purpose"],
        "as_of": as_of.isoformat(),
        "decision": decision,
        "disclaimer": "Operator-entered observations. No contract, collection, permission or independent review was verified by this calculation.",
        "windows": [
            {
                "day": day,
                "through": (start + timedelta(days=day - 1)).isoformat(),
                "focus": label,
            }
            for day, label in [
                (7, "scope"),
                (30, "interviews"),
                (60, "replays"),
                (90, "renewals"),
            ]
        ],
        "gates": ready,
        "manual_review": {
            "portfolio_evidence": portfolio,
            "eligible_adjacent_topics": [
                k
                for k in ("booking", "support", "crm")
                if review and stronger and stable and requests.get(k, 0) >= 3
            ],
            "enterprise_evidence": bool(portfolio and requests.get("internal_team")),
            "shared_policy_evidence": bool(portfolio and requests.get("common_policy")),
            "owner_offer_counts_only": book["purpose"] == "field"
            and business["alternatives"]["owner_counts_met"],
        },
        "comparison": technical,
        **business,
    }
