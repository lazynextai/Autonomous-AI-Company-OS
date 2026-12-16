"""Discovery, monthly collections and alternative models. USD inputs are integer cents."""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from statistics import median

from .evaluation import quantiles, ratio
from .schema import need


def discovery(rows, as_of):
    interested, qualified, costly, replays, budget, measured = (set() for _ in range(6))
    values = []
    current = Counter()
    for r in rows:
        done = r["contact_state"] == "interviewed"
        when = r["date"]
        need(not when or when <= as_of, "An observation date cannot be in the future.")
        need(
            not done or all([when, r["buyer_role"], r["existing_tool"], r["incident"]]),
            "Record a date, role, current alternative and incident answer for an interview.",
        )
        need(
            not r["incident_date"]
            or (done and r["incident"] != "none" and r["incident_date"] <= when),
            "Check the date and type of the reported incident.",
        )
        need(
            not r["replay_approval"]
            or (
                done
                and r["preview_available"] == "yes"
                and r["test_destination"] == "yes"
            ),
            "Replay permission needs a safe preview and test destination.",
        )
        agency = r["agency"]
        if done:
            interested.add(agency)
        if not done or r["qualified"] != "yes":
            continue
        if not (
            r["independent_agency"] == "yes"
            and 20 <= (r["site_count"] or 0) <= 100
            and (r["similar_forms"] or 0) >= 10
            and r["release_frequency"] in {"weekly", "monthly"}
            and r["preview_available"] == "yes"
            and r["test_destination"] == "yes"
            and r["stack"]
            and r["buyer_role"] in {"owner", "delivery", "qa", "developer"}
        ):
            continue
        qualified.add(agency)
        current[r["existing_tool"]] += 1
        if r["replay_approval"]:
            replays.add(agency)
        if (
            r["budget_review"] == "yes"
            and r["offered_usd"]
            and r["next_step"] == "budget_review"
            and r["next_date"]
            and r["next_date"] >= when
        ):
            budget.add(agency)
        if (
            r["incident_date"]
            and 0 <= (when - r["incident_date"]).days <= 60
            and ((r["extra_cost_usd"] or 0) > 0 or (r["incident_minutes"] or 0) > 0)
            and r["basis"] in {"measured", "estimated"}
        ):
            costly.add(agency)
            if r["basis"] == "measured" and r["evidence_seen"] == "yes":
                measured.add(agency)
        if all(
            r[k] is not None
            for k in ["checks_per_month", "minutes_per_check", "hourly_value_usd"]
        ):
            values.append(
                r["checks_per_month"]
                * r["minutes_per_check"]
                * r["hourly_value_usd"]
                / 6000
            )
    summary = {
        "states": dict(Counter(r["contact_state"] for r in rows)),
        "interviewed": len(interested),
        "qualified": len(qualified),
        "outside_segment_or_incomplete": len(interested - qualified),
        "alternatives": dict(current),
        "recent_costly_incidents": len(costly),
        "measured_incidents_with_artifact": len(measured),
        "authorized_replays": len(replays),
        "dated_budget_reviews": len(budget),
        "refusals": dict(
            Counter(r["decline_reason"] for r in rows if r["decline_reason"])
        ),
        "estimated_monthly_review_value_usd": quantiles(values),
        "gate": len(qualified) >= 20
        and len(costly) >= 8
        and len(replays) >= 5
        and len(budget) >= 3,
    }
    # The private codes remain in memory only. The report contains counts.
    return summary, replays


def channel_evidence(rows):
    result = {}
    sources = Counter(r["source_class"] or "unclassified" for r in rows)
    distinct = defaultdict(set)
    confirmed = [r for r in rows if r["source_class"] == "independent"]
    for r in confirmed:
        code = r["agency"]
        distinct["observed"].add(code)
        if r["environment_ref"]:
            distinct["connected"].add(code)
        if r["completed_ticket_ref"]:
            distinct["finished"].add(code)
        if r["ci_install_ref"]:
            distinct["installed"].add(code)
            if r["return_release"] and r["shared_policy_requested"] == "yes":
                distinct["policy"].add(code)
        if r["client_use_ref"]:
            distinct["used"].add(code)
            if r["return_release"]:
                distinct["returned"].add(code)
                if r["unassisted_return"] == "yes":
                    distinct["unassisted"].add(code)
    result["adoption"] = {
        "organizations": {
            "independent_organizations": len(distinct["observed"]),
            "connected_approved_environment": len(distinct["connected"]),
            "completed_real_ticket": len(distinct["finished"]),
            "evidence_used_with_client": len(distinct["used"]),
            "returned_for_second_change": len(distinct["returned"]),
            "returned_unassisted": len(distinct["unassisted"]),
            "return_among_client_users": ratio(
                len(distinct["returned"]), len(distinct["used"])
            ),
            "confirmed_ci_installs": len(distinct["installed"]),
            "ci_return_and_policy_request": len(distinct["policy"]),
        },
        "observations": {
            f"{k}_observations": sources[k]
            for k in ("independent", "staff", "probe", "automated", "unclassified")
        },
    }
    for key in (
        "direct",
        "partner",
        "checker",
        "copy_review",
        "agent_api",
        "technical_note",
    ):
        group = [r for r in confirmed if r["channel"] == key]
        discussions = sum(r["discussion"] == "yes" for r in group)
        repeats = sum(
            bool(
                r["first_real_release"]
                and r["return_release"]
                and r["first_real_release"] != r["return_release"]
            )
            for r in group
        )
        replays = sum(bool(r["authorized_replay_ref"]) for r in group)
        pilots = sum(
            bool(r["signed_pilot_ref"] and r["authorized_replay_ref"]) for r in group
        )
        result[key] = {
            "observed_organizations": len(group),
            "discussions": discussions,
            "authorized_replays": replays,
            "permissioned_pilots": pilots,
            "first_real_releases": sum(bool(r["first_real_release"]) for r in group),
            "second_real_releases": repeats,
            "return_share_among_first_releases": ratio(
                repeats, sum(bool(r["first_real_release"]) for r in group)
            ),
            "policy_requests": sum(
                r["shared_policy_requested"] == "yes" for r in group
            ),
            "minutes": round(sum(r["minutes"] for r in group), 2),
            "nonlabor_usd": sum(r["other_spend_usd"] for r in group) / 100,
        }
    result["partner_checkpoint"] = (
        "pending"
        if result["partner"]["discussions"] < 5
        else "review"
        if result["partner"]["permissioned_pilots"] >= 2
        else "rethink"
    )
    return result


def money(cents):
    return round(cents / 100, 2)


def month_key(d):
    return d.year * 12 + d.month


def margin(cash, cost):
    return round((cash - cost) / cash, 6) if cash > 0 else None


def _entries(rows, as_of):
    entries = []
    for row in rows:
        r = dict(row)
        need(r["month"] <= as_of, "The account month cannot be in the future.")
        need(
            r["accepted_tickets"] <= r["verified_runs"] <= r["attempted_runs"],
            "Check the delivery counts.",
        )
        stage = r["stage"]
        if stage in {"pilot", "renewal", "recurring"}:
            need(
                r["scope_ref"] and r["agreement_ref"] and r["term_days"],
                "A service period needs a scope, signed agreement and term.",
            )
        if stage == "pilot":
            need(r["term_days"] <= 31, "Use a single scoped pilot month.")
        if stage in {"renewal", "recurring"}:
            need(
                28 <= r["term_days"] <= 31, "Record recurring fees one month at a time."
            )
        if r["route"] == "authorized_company" and r["cleared_usd"]:
            need(
                stage in {"pilot", "renewal", "recurring"}
                and r["settlement_ref"]
                and r["reconciled"] == "yes"
                and r["agreement_usd"] >= r["cleared_usd"],
                "Collections need permitted service scope, a unique reference and reconciliation.",
            )
        need(
            r["refund_usd"] <= r["cleared_usd"],
            "Attribute refunds to the original period.",
        )
        r["paid"] = (
            r["cleared_usd"] - r["refund_usd"]
            if r["route"] == "authorized_company"
            and r["reconciled"] == "yes"
            and r["settlement_ref"]
            else 0
        )
        minutes = sum(
            r[k]
            for k in (
                "delivery_minutes",
                "support_minutes",
                "repair_minutes",
                "setup_minutes",
            )
        )
        r["minutes"] = minutes
        r["cost"] = (
            sum(r[k] for k in ("infrastructure_usd", "other_direct_usd", "fees_usd"))
            + minutes * r["loaded_hourly_usd"] / 60
        )
        r["acquisition"] = (
            r["acquisition_other_usd"]
            + r["acquisition_minutes"] * r["loaded_hourly_usd"] / 60
        )
        r["complete"] = (
            r["reconciled"] == "yes"
            and r["loaded_hourly_usd"] > 0
            and (r["attempted_runs"] > 0 or stage == "churn")
            and r["cost"] > 0
        )
        entries.append(r)
    return sorted(entries, key=lambda x: x["month"])


def commercial(rows, as_of, *, qualified_replays=frozenset()):
    entries = _entries(rows, as_of)
    latest = month_key(as_of)
    pilots, collected_pilots, renewal, repeat, active, first_paid, signed = (
        set() for _ in range(7)
    )
    by_account = defaultdict(dict)
    cohorts = defaultdict(list)
    reported = Counter()
    live_fee = Counter()
    money_by_period = defaultdict(list)
    acquisition = sum(r["acquisition"] for r in entries)
    for r in entries:
        agency, month = r["agency"], month_key(r["month"])
        prev = by_account[agency].get(month - 1)
        by_account[agency][month] = r
        stage = r["stage"]
        if stage == "pilot":
            need(
                agency not in pilots,
                "An organization can only contribute one initial pilot.",
            )
            pilots.add(agency)
            if r["paid"] > 0:
                collected_pilots.add(agency)
            if (
                r["agreement_usd"] > 0
                and r["scope_ref"]
                and r["route"] in {"authorized_company", "unpaid"}
            ):
                signed.add(agency)
        if stage in {"renewal", "recurring", "churn"}:
            money_by_period[r["month"].isoformat()[:7]].append(r)
            if month == latest:
                reported[agency] += 1
            if r["paid"]:
                if agency not in first_paid:
                    cohorts[r["month"].isoformat()[:7]].append(agency)
                first_paid.add(agency)
                if month == latest:
                    active.add(agency)
                    live_fee[agency] += r["paid"]
                if (
                    prev
                    and prev["paid"]
                    and prev["stage"] in {"pilot", "renewal", "recurring"}
                ):
                    if stage == "renewal":
                        renewal.add(agency)
                    if prev["stage"] in {"renewal", "recurring"}:
                        repeat.add(agency)

    # The cash ledger covers all observations. Only buyers with matching
    # discovery, scope, payment and accepted work may support expansion.
    segment = signed & qualified_replays
    delivered_renewals = set()
    multiple_releases = set()
    for agency in segment:
        services = by_account[agency]
        completed = {
            m
            for m, r in services.items()
            if r["paid"]
            and r["complete"]
            and r["accepted_tickets"]
            and r["release_count"]
        }
        pilots_paid = {m for m in completed if services[m]["stage"] == "pilot"}
        if any(
            services[m]["stage"] == "renewal"
            and m - 1 in completed
            and any(p < m for p in pilots_paid)
            for m in completed
        ):
            delivered_renewals.add(agency)
        if latest in completed and any(m < latest for m in completed):
            multiple_releases.add(agency)
    recurring = [r for r in entries if r["stage"] in {"recurring", "renewal", "churn"}]
    cash = sum(r["paid"] for r in recurring)
    costs = sum(r["cost"] for r in recurring)
    accepts = sum(r["accepted_tickets"] for r in recurring)
    paid_months = sum(r["paid"] > 0 for r in recurring)
    gp = (cash - costs) / paid_months if paid_months else None
    cac = acquisition / len(first_paid) if first_paid else None
    full = bool(recurring and all(r["complete"] for r in recurring))
    monthly = {}
    for label, group in money_by_period.items():
        total = sum(r["paid"] for r in group)
        spend = sum(r["cost"] for r in group)
        monthly[label] = {
            "organizations": len(group),
            "paying": sum(r["paid"] > 0 for r in group),
            "net_collected_usd": money(total),
            "direct_cost_usd": money(spend),
            "gross_margin": margin(total, spend)
            if all(r["complete"] for r in group)
            else None,
            "setup_minutes": quantiles(
                r["setup_minutes"] for r in group if r["paid"] > 0
            ),
        }
    retention = {}
    for period, agencies in cohorts.items():
        rows_by_org = [by_account[a] for a in agencies]
        month = month_key(
            next(r["month"] for r in recurring if r["month"].isoformat()[:7] == period)
        )
        if month < latest:
            observed = [d[month + 1] for d in rows_by_org if month + 1 in d]
            retention[period] = {
                "original": len(agencies),
                "missing_month_two": len(agencies) - len(observed),
                "paid_in_month_two": sum(r["paid"] > 0 for r in observed),
            }
        else:
            retention[period] = {
                "original": len(agencies),
                "missing_month_two": None,
                "paid_in_month_two": None,
            }
    prior = {
        a
        for a, d in by_account.items()
        if d.get(latest - 1, {}).get("stage") in {"renewal", "recurring"}
        and d[latest - 1]["paid"]
    }
    incomplete = prior - set(reported)
    confirmed_lost = {
        a for a in prior if by_account[a].get(latest, {}).get("stage") == "churn"
    }
    onboarded = {}
    for r in entries:
        if r["agency"] in active and r["stage"] in {"pilot", "recurring", "renewal"}:
            onboarded.setdefault(r["agency"], r)
    setup_by_month = defaultdict(list)
    for r in onboarded.values():
        setup_by_month[r["month"]].append(r["setup_minutes"])
    dates = sorted(setup_by_month)
    declining = bool(
        len(dates) > 1
        and all(r["complete"] for r in onboarded.values())
        and median(setup_by_month[dates[-1]]) < median(setup_by_month[dates[0]])
    )
    all_accepts = sum(r["accepted_tickets"] for r in entries)
    delivered = [
        r for r in entries if r["stage"] in {"pilot", "renewal", "recurring", "churn"}
    ]
    return (
        {
            "recorded_pilots": len(pilots),
            "priced_signed_pilots": len(signed),
            "qualified_signed_pilots": len(segment),
            "qualified_renewals_with_accepted_work": len(delivered_renewals),
            "returning_qualified_payers_with_delivery": len(multiple_releases & active),
            "paid_pilots": len(collected_pilots),
            "one_time_pilot_cash_usd": money(
                sum(r["paid"] for r in entries if r["stage"] == "pilot")
            ),
            "independent_paid_renewals": len(renewal),
            "consecutive_paid_recurring_months_buyers": len(repeat),
            "distinct_recurring_payers": len(first_paid),
            "current_payers": len(active),
            "collected_recurring_usd": money(cash),
            "current_collected_monthly_usd": money(sum(live_fee.values())),
            "annualized_current_cash_usd": money(sum(live_fee.values()) * 12),
            "largest_payer_share": max(live_fee.values()) / sum(live_fee.values())
            if live_fee
            else None,
            "excluded_test_or_uncollected_usd": money(
                sum(
                    r["cleared_usd"]
                    for r in entries
                    if r["route"] != "authorized_company"
                )
            ),
            "confirmed_churn": ratio(len(confirmed_lost), len(prior))
            if not incomplete and prior.issubset(confirmed_lost | active)
            else ratio(0, 0),
            "missing_current_observations": len(incomplete),
            "direct_cost_all_periods_usd": money(sum(r["cost"] for r in entries)),
            "cost_per_accepted_ticket_usd": money(
                sum(r["cost"] for r in entries) / all_accepts
            )
            if all_accepts and all(r["complete"] for r in delivered)
            else None,
            "recurring_direct_usd": money(costs),
            "delivery_minutes": quantiles(r["minutes"] for r in recurring),
            "reconciled_costs": full,
            "recurring_gross_margin": margin(cash, costs) if full else None,
            "accepted_recurring_tickets": accepts,
            "recurring_cost_per_acceptance_usd": money(costs / accepts)
            if full and accepts
            else None,
            "acquisition_usd": money(acquisition),
            "acquisition_per_new_payer_usd": money(cac) if cac is not None else None,
            "payback_months_before_churn": round(cac / gp, 2)
            if full and gp and gp > 0 and cac is not None and cac > 0
            else None,
            "setup_time_declining_in_sample": declining,
            "initial_setup_by_month": {
                d.isoformat()[:7]: quantiles(v) for d, v in setup_by_month.items()
            },
            "monthly": monthly,
            "cohorts": retention,
            "recent_multiple_release_payers": sum(
                sum(r["release_count"] for r in by_account[a].values() if r["paid"]) > 1
                for a in active
            ),
        },
        active,
        renewal,
    )


def alternatives(owners, studio, as_of, owner_renewals):
    founders = [o for o in owners if o["backlog"] == "yes"]
    done, returned, paired = set(), set(), []
    for o in founders:
        need(o["date"] <= as_of, "Check the owner test date.")
        if (
            o["unassisted"] == "yes"
            and o["sample_completed"] == "yes"
            and 0 < o["sample_minutes"] <= 30
        ):
            done.add(o["owner"])
        if o["real_return_date"]:
            need(
                o["date"] < o["real_return_date"] <= as_of,
                "Check the authorized return date.",
            )
            if o["approval_ref"] and (o["real_return_date"] - o["date"]).days <= 14:
                returned.add(o["owner"])
        if (
            o["current_minutes"]
            and o["review_minutes"] is not None
            and o["quality"] in {"equal", "better"}
        ):
            paired.append(1 - o["review_minutes"] / o["current_minutes"])
    matching = {o["owner"] for o in founders} & owner_renewals
    products = defaultdict(lambda: Counter(cash=0, cost=0, opportunity=0, missing=0))
    for r in studio:
        need(
            r["month"] <= as_of
            and (r["outside_cleared_usd"] == 0 or r["settlement_ref"]),
            "Owned products require dated external receipts for any collected amount.",
        )
        data = products[r["product"]]
        data["cash"] += r["outside_cleared_usd"]
        data["cost"] += sum(
            r[k]
            for k in (
                "distribution_usd",
                "infrastructure_usd",
                "support_usd",
                "other_usd",
            )
        )
        data["cost"] += r["operator_hours"] * r["loaded_hourly_usd"]
        data["opportunity"] += r["reinvestment_comparison_usd"] or 0
        data["missing"] += int(
            r["reinvestment_comparison_usd"] is None or not r["loaded_hourly_usd"]
        )
    comparison = {
        p: {
            "external_usd": money(s["cash"]),
            "all_cost_usd": money(s["cost"]),
            "contribution_usd": money(s["cash"] - s["cost"]),
            "increment_vs_reinvestment_usd": None
            if s["missing"]
            else money(s["cash"] - s["cost"] - s["opportunity"]),
        }
        for p, s in products.items()
    }
    return {
        "owners_with_backlog": len(founders),
        "unassisted_30m": len(done),
        "authorized_14d_return": len(returned),
        "paid_owner_renewals": len(matching),
        "equal_or_better_savings": quantiles(paired),
        "owner_counts_met": len(founders) >= 10
        and len(done) >= 7
        and len(returned) >= 5
        and len(matching) >= 3,
        "studio_by_product": comparison,
        "studio_net_usd": money(sum(s["cash"] - s["cost"] for s in products.values()))
        if products
        else None,
    }


def model(
    *,
    fee=299,
    labor_rate=40,
    minutes=68,
    other=20,
    processing=0.03,
    acquisition=1200,
    churn=0.02,
    new_customers=10,
    months=12,
    target_margin=0.75,
    valuation_target=2_000_000_000,
    multiple=10,
    starting=0,
    journeys=10,
    review_volume=20,
    old_minutes=35,
    new_minutes=12,
    buyer_rate=50,
    alternative=49,
    cash_reserve=None,
    monthly_burn=None,
):
    """Hypothetical unit economics. No account observation or implied valuation."""
    for value in (
        fee,
        labor_rate,
        minutes,
        other,
        processing,
        acquisition,
        churn,
        new_customers,
        months,
        target_margin,
        valuation_target,
        multiple,
        starting,
        journeys,
        review_volume,
        old_minutes,
        new_minutes,
        buyer_rate,
        alternative,
    ):
        need(
            type(value) in (int, float)
            and math.isfinite(value)
            and 0 <= value <= 10**13,
            "Use nonnegative planning inputs.",
        )
    need(
        fee > 0
        and labor_rate > 0
        and multiple > 0
        and journeys > 0
        and buyer_rate > 0
        and type(months) is int
        and 1 <= months <= 120
        and max(churn, processing, target_margin) <= 1,
        "Check planning rates, margins and terms.",
    )
    variable = fee * processing
    cost = minutes * labor_rate / 60 + other + variable
    profit = fee - cost
    budget = (fee * (1 - target_margin) - other - variable) * 60 / labor_rate
    accounts = starting
    for _ in range(months):
        accounts = accounts * (1 - churn) + new_customers
    target_arr = valuation_target / multiple
    benefit = (old_minutes - new_minutes) * review_volume * buyer_rate / 60
    if cash_reserve is not None or monthly_burn is not None:
        need(
            all(
                type(x) in (int, float) and math.isfinite(x) and 0 <= x <= 10**13
                for x in (cash_reserve, monthly_burn)
            ),
            "Record cash and monthly burn together.",
        )
    return {
        "classification": "hypothetical arithmetic only",
        "fee_usd": fee,
        "delivery_minutes": minutes,
        "direct_cost_usd": round(cost, 2),
        "monthly_gross_profit_usd": round(profit, 2),
        "gross_margin": round(profit / fee, 6),
        "max_labor_minutes_for_margin": round(budget, 2) if budget >= 0 else None,
        "minutes_per_journey_at_target": round(budget / journeys, 2)
        if budget >= 0
        else None,
        "payback_months_before_churn": round(acquisition / profit, 2)
        if profit > 0
        else None,
        "modeled_months": months,
        "end_accounts": round(accounts, 3),
        "annualized_run_rate_usd": round(accounts * fee * 12, 2),
        "steady_state_accounts": round(new_customers / churn, 2) if churn else None,
        "yearly_logo_retention": round((1 - churn) ** 12, 6),
        "million_arr_accounts": math.ceil(1000000 / (fee * 12)),
        "target_arr_usd": round(target_arr, 2),
        "target_accounts": math.ceil(target_arr / (fee * 12)),
        "replacement_customers_per_month_at_target": round(
            math.ceil(target_arr / (fee * 12)) * churn, 2
        ),
        "buyer_time_value_usd": round(benefit, 2),
        "buyer_value_less_fee_usd": round(benefit - fee, 2),
        "additional_hours_needed_vs_alternative": round(
            max(0, fee - alternative) / buyer_rate, 2
        ),
        "cash_runway_months": round(cash_reserve / monthly_burn, 2)
        if monthly_burn
        else None,
    }


def analyze_business(tables, as_of):
    # An external receipt is never used to fund both a product and the platform.
    refs = [
        r["settlement_ref"]
        for name in ("accounts", "studio")
        for r in tables[name]
        if r["settlement_ref"]
    ]
    need(
        len(refs) == len(set(refs)),
        "A settlement reference is repeated across accounts or products.",
    )
    pilot_refs = [
        r["agreement_ref"] for r in tables["accounts"] if r["stage"] == "pilot"
    ]
    need(
        len(set(pilot_refs)) == len(pilot_refs),
        "A pilot agreement can be counted only once.",
    )
    attribution = {}
    for r in tables["channels"]:
        source = r["source_class"]
        if source and source != "unclassified":
            need(
                attribution.setdefault(r["agency"], source) == source,
                "Check inconsistent attribution across channels.",
            )
        need(
            (not r["environment_ref"] or r["authorized_replay_ref"])
            and (
                not r["completed_ticket_ref"]
                or (r["environment_ref"] and r["first_real_release"])
            )
            and (not r["client_use_ref"] or r["completed_ticket_ref"])
            and (not r["unassisted_return"] or r["return_release"]),
            "Client use needs a permissioned environment, completed ticket and matching release.",
        )
        need(
            not r["first_real_release"] or r["authorized_replay_ref"],
            "Real release evidence requires a permission reference.",
        )
        need(
            not r["return_release"]
            or (
                r["first_real_release"]
                and r["first_real_release"] != r["return_release"]
            ),
            "A return must refer to a different real release.",
        )
        need(
            r["discussion"] == "yes"
            or not (r["signed_pilot_ref"] or r["authorized_replay_ref"]),
            "A signed pilot requires a recorded discussion.",
        )
    found, replays = discovery(tables["interviews"], as_of)
    agency, active, _ = commercial(
        [r for r in tables["accounts"] if r["business"] == "agency"],
        as_of,
        qualified_replays=replays,
    )
    owner, _, owner_renewals = commercial(
        [r for r in tables["accounts"] if r["business"] == "owner"], as_of
    )
    other = alternatives(tables["owners"], tables["studio"], as_of, owner_renewals)
    needs = defaultdict(set)
    for r in tables["requests"]:
        if r["agency"] in active & replays and r["budget_ref"] and r["budget_usd"] > 0:
            if r["extension"] == "internal_team" and not all(
                r[k]
                for k in [
                    "champion_ref",
                    "procurement_ref",
                    "isolation_drill_ref",
                    "paid_evaluation_ref",
                ]
            ):
                continue
            if r["extension"] == "common_policy" and r["independent_departments"] < 2:
                continue
            needs[r["extension"]].add(r["agency"])
    return {
        "discovery": found,
        "channels": channel_evidence(tables["channels"]),
        "agency": agency,
        "owner": owner,
        "alternatives": other,
        "current_budgeted_requests": {k: len(v) for k, v in needs.items()},
    }
