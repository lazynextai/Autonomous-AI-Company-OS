"""Discovery, monthly collections and alternative models. USD inputs are integer cents."""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from statistics import median

from .evaluation import quantiles, ratio
from .resilience import price_pressure
from .returns import completed_months, repeat_evidence
from .schema import need


def discovery(rows, as_of):
    interested, qualified, costly, replays, budget, measured = (set() for _ in range(6))
    values = []
    current = Counter()
    scheduled, segments = set(), Counter()
    no_incident = recurring = refused_access = 0
    preview_candidates = 0
    priorities = 0
    references = set()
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
        meeting = r["budget_meeting_date"]
        need(
            not meeting or (done and when <= meeting <= as_of),
            "Use a past discussion date. Put appointments under next date.",
        )
        for ref in (r["budget_meeting_ref"], r["replay_approval"]):
            if ref:
                need(
                    ref not in references,
                    "Each permission and budget discussion needs its own reference.",
                )
                references.add(ref)
        if done:
            interested.add(agency)
            no_incident += r["incident"] == "none"
        if not done or r["qualified"] != "yes":
            continue
        if not (
            r["independent_agency"] == "yes"
            and 20 <= (r["site_count"] or 0) <= 100
            and (r["similar_forms"] or 0) >= 10
            and r["release_frequency"] in {"weekly", "monthly"}
            and r["stack"]
            and r["buyer_role"] in {"owner", "delivery", "qa", "developer"}
        ):
            continue
        preview_candidates += 1
        if "no" in (r["preview_available"], r["test_destination"]):
            refused_access += 1
        if not (
            r["preview_available"] == r["test_destination"] == r["email_only"] == "yes"
            and r["reviewer_ref"]
        ):
            continue
        qualified.add(agency)
        segments[r["group"] or "unspecified"] += 1
        current[r["existing_tool"]] += 1
        if r["replay_approval"] and r["stop_owner_ref"]:
            replays.add(agency)
        if (
            r["budget_review"] == "yes"
            and r["offered_usd"]
            and r["next_step"] == "budget_review"
            and r["next_date"]
            and r["next_date"] >= when
        ):
            scheduled.add(agency)
        if (
            meeting
            and r["budget_meeting_ref"]
            and r["budget_owner_ref"]
            and r["budget_review"] == "yes"
            and r["offered_usd"] == 45000
        ):
            budget.add(agency)
        if (
            r["incident_date"]
            and 0 <= (when - r["incident_date"]).days <= 60
            and any(
                r[k]
                for k in ("extra_cost_usd", "incident_minutes", "unpaid_rework_minutes")
            )
            and r["basis"] in {"measured", "estimated"}
        ):
            costly.add(agency)
            recurring += r["repeat_incident"] == "yes"
            priorities += (
                r["fixed_fee"] == r["repeat_incident"] == "yes"
                and agency in replays
                and bool(r["budget_owner_ref"])
            )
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
        "sample_by_group": dict(segments),
        "suggested_mix_reached": segments["care"] >= 8
        and segments["repair"] >= 6
        and segments["integration"] >= 6,
        "without_incident_all_interviews": no_incident,
        "in_segment_before_access": preview_candidates,
        "preview_or_destination_unavailable": refused_access,
        "repeated_recent_costly_incidents": recurring,
        "priority_for_review": priorities,
        "outside_segment_or_incomplete": len(interested - qualified),
        "alternatives": dict(current),
        "recent_costly_incidents": len(costly),
        "measured_incidents_with_artifact": len(measured),
        "authorized_replays": len(replays),
        "dated_budget_reviews": len(budget),
        "appointments_without_confirmed_discussion": len(scheduled - budget),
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
            "returned_with_two_payment_references": sum(
                bool(
                    r["return_release"]
                    and r["first_paid_work_ref"]
                    and r["second_paid_work_ref"]
                    and r["first_paid_work_ref"] != r["second_paid_work_ref"]
                )
                for r in group
            ),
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
    result["specialist_reviews"] = {
        "checker_expert_review_and_paid_participation": sum(
            bool(
                r["channel"] == "checker"
                and r["expert_review_ref"]
                and r["participant_payment_ref"]
            )
            for r in confirmed
        ),
        "checker_repeat_paid_retests": sum(
            bool(
                r["channel"] == "checker"
                and r["expert_review_ref"]
                and r["participant_payment_ref"]
                and r["return_release"]
                and r["first_paid_work_ref"]
                and r["second_paid_work_ref"]
            )
            for r in confirmed
        ),
        "writing_teams_accepting_edits": sum(
            bool(r["channel"] == "copy_review" and r["accepted_edit_ref"])
            for r in confirmed
        ),
        "writing_teams_reusing_policy": sum(
            bool(
                r["channel"] == "copy_review"
                and r["policy_ref"]
                and r["return_release"]
            )
            for r in confirmed
        ),
        "writing_policy_repeat_paid_teams_accepting_edits": sum(
            bool(
                r["channel"] == "copy_review"
                and r["policy_ref"]
                and r["return_release"]
                and r["accepted_edit_ref"]
                and r["first_paid_work_ref"]
                and r["second_paid_work_ref"]
            )
            for r in confirmed
        ),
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
        minutes += r["recovery_minutes"] or 0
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
            and (
                stage == "churn"
                or all(
                    r[k] is not None
                    for k in (
                        "sites",
                        "failed_setups",
                        "unsupported_forms",
                        "recovery_minutes",
                    )
                )
            )
        )
        r["buyer_net"] = None
        if (
            r["paid"]
            and r["existing_minutes"] is not None
            and r["buyer_minutes"] is not None
            and r["buyer_hourly_usd"]
            and r["benefit_ref"]
        ):
            r["buyer_net"] = (
                (r["existing_minutes"] - r["buyer_minutes"])
                * r["buyer_hourly_usd"]
                / 60
                + (r["avoided_or_resold_usd"] or 0)
                - r["paid"]
            )
        entries.append(r)
    return sorted(entries, key=lambda x: x["month"])


def commercial(rows, as_of, *, qualified_replays=frozenset(), tables=None):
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
    target = {
        r["agency"]
        for r in entries
        if r["agency"] in segment
        and r["stage"] == "pilot"
        and r["agreement_usd"] == 45000
        and r["term_days"] == 30
    }
    fully_paid = {
        r["agency"]
        for r in entries
        if r["agency"] in target and r["stage"] == "pilot" and r["paid"] == 45000
    }
    accepted = set()
    delivered_renewals = set()
    multiple_releases = set()
    for agency in fully_paid:
        services = by_account[agency]
        completed = {
            m
            for m, r in services.items()
            if r["paid"]
            and r["complete"]
            and r["accepted_tickets"]
            and r["release_count"]
            and r["cleanup_ref"]
            and r["accepted_work_ref"]
        }
        pilots_paid = {m for m in completed if services[m]["stage"] == "pilot"}
        if pilots_paid:
            accepted.add(agency)
        if any(
            services[m]["stage"] == "renewal"
            and m - 1 in completed
            and any(p < m for p in pilots_paid)
            for m in completed
        ):
            delivered_renewals.add(agency)
        if latest in completed and any(m < latest for m in pilots_paid):
            multiple_releases.add(agency)
    recurring = [r for r in entries if r["stage"] in {"recurring", "renewal", "churn"}]
    same_group = [r for r in recurring if r["agency"] in fully_paid]
    comparable_margin = (
        margin(sum(r["paid"] for r in same_group), sum(r["cost"] for r in same_group))
        if (same_group and all(r["complete"] for r in same_group))
        else None
    )
    benefit = [
        r["buyer_net"]
        for r in entries
        if r["buyer_net"] is not None and r["agency"] in fully_paid
    ]
    longitudinal = []
    for agency in multiple_releases & active:
        observed = [
            r
            for r in by_account[agency].values()
            if r["complete"]
            and r["accepted_tickets"]
            and r["paid"]
            and r["stage"] in {"renewal", "recurring"}
        ]
        if len(observed) > 1:
            longitudinal.append(
                observed[-1]["cost"] / observed[-1]["accepted_tickets"]
                - observed[0]["cost"] / observed[0]["accepted_tickets"]
            )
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
    measured = [
        r for r in delivered if r["stage"] != "churn" and r["agency"] in fully_paid
    ]

    def recorded(key):
        return [r[key] for r in measured if r[key] is not None]

    return (
        {
            **({
                "sales_evidence": repeat_evidence(tables, entries, accepted),
                "closed_periods": completed_months(tables, entries, as_of),
            } if tables is not None else {}),
            "recorded_pilots": len(pilots),
            "priced_signed_pilots": len(signed),
            "qualified_signed_pilots": len(segment),
            "agreed_450_pilots": len(target),
            "collected_450_pilots": len(fully_paid),
            "accepted_450_pilots_with_cleanup": len(accepted),
            "qualified_recurring_margin": comparable_margin,
            "price_pressure": price_pressure(
                [r for r in same_group if month_key(r["month"]) == latest],
                active & fully_paid,
                {
                    a for a in fully_paid
                    if max(by_account[a]) < latest
                    and by_account[a][max(by_account[a])]["stage"] != "churn"
                },
            ),
            "buyer_value_after_fee_usd": quantiles(money(v) for v in benefit),
            "periods_with_no_observed_buyer_gain": sum(x <= 0 for x in benefit),
            "permission_to_report_minutes": quantiles(recorded("first_report_minutes")),
            "measured_periods": len(measured),
            "failed_setups": sum(recorded("failed_setups")),
            "unsupported_forms": sum(recorded("unsupported_forms")),
            "support_minutes_per_site": quantiles(
                r["support_minutes"] / r["sites"] for r in measured if r["sites"]
            ),
            "setup_minutes_per_site": quantiles(
                r["setup_minutes"] / r["sites"] for r in measured if r["sites"]
            ),
            "failure_to_verify": ratio(
                sum(r["attempted_runs"] - r["verified_runs"] for r in measured),
                sum(r["attempted_runs"] for r in measured),
            ),
            "recovery_minutes": quantiles(recorded("recovery_minutes")),
            "sites_in_current_period": sum(
                r["sites"] or 0 for r in measured if month_key(r["month"]) == latest
            ),
            "pilot_subsidy_usd": money(
                sum(
                    max(0, r["cost"] - r["paid"])
                    for r in measured
                    if r["stage"] == "pilot"
                )
            ),
            "returning_buyers_set_up_without_founder": len(
                {
                    r["agency"]
                    for r in measured
                    if r["stage"] == "pilot"
                    and r["agency"] in multiple_releases
                    and r["operator"] in {"agency", "specialist"}
                }
            ),
            "change_in_repeat_cost_per_acceptance_usd": quantiles(
                money(v) for v in longitudinal
            ),
            "falling_repeat_costs": len(longitudinal) >= 10
            and median(longitudinal) < 0,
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
        multiple_releases & active,
        renewal,
    )


def alternatives(owners, studio, as_of, owner_paid_months):
    founders = [o for o in owners if o["backlog"] == o["independent_owner"] == "yes"]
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
            and o["accepted_job_ref"]
            and o["alternative_ref"]
            and o["rollback_minutes"] is not None
            and o["baseline_cost_usd"] is not None
            and o["reviewed_cost_usd"] is not None
            and o["reviewed_cost_usd"] <= o["baseline_cost_usd"]
        ):
            paired.append(
                1 - (o["review_minutes"] + o["rollback_minutes"]) / o["current_minutes"]
            )
    # A monthly ledger cannot establish the order of two events in the same
    # month. When the exact payment day is unknown, require a later period.
    matching = {
        o["owner"]
        for o in founders
        if o["owner"] in returned
        and owner_paid_months.get(o["owner"], 0) > month_key(o["real_return_date"])
    }
    products = defaultdict(lambda: Counter(cash=0, cost=0, opportunity=0, missing=0))
    for r in studio:
        need(
            r["month"] <= as_of
            and (r["outside_cleared_usd"] == 0 or r["settlement_ref"]),
            "Owned products require dated external receipts for any collected amount.",
        )
        data = products[r["product"]]
        need(
            (r["refunds_usd"] or 0) <= r["outside_cleared_usd"],
            "Apply a refund against its original collection.",
        )
        data["cash"] += r["outside_cleared_usd"] - (r["refunds_usd"] or 0)
        data["cost"] += (r["sales_usd"] or 0) + (r["failed_launch_usd"] or 0)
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
            r["reinvestment_comparison_usd"] is None
            or not r["loaded_hourly_usd"]
            or any(
                r[k] is None for k in ("refunds_usd", "sales_usd", "failed_launch_usd")
            )
        )
    comparison = {
        p: {
            "external_usd": money(s["cash"]),
            "all_cost_usd": money(s["cost"]),
            "incomplete_months": s["missing"],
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
        "returning_owners_paying_in_a_later_month": len(matching),
        "equal_or_better_savings": quantiles(paired),
        "owner_counts_met": len(founders) >= 10
        and len(done) >= 7
        and len(returned) >= 5
        and len(matching) >= 3,
        "studio_by_product": comparison,
        "studio_net_usd": money(sum(s["cash"] - s["cost"] for s in products.values()))
        if products and not any(s["missing"] for s in products.values())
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
    documented_value=0,
    population=71000,
    eligible_fraction=0.2,
    won_fraction=0.1,
    available_hours=120,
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
        documented_value,
        population,
        eligible_fraction,
        won_fraction,
        available_hours,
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
        and max(churn, processing, target_margin, eligible_fraction, won_fraction) <= 1,
        "Check planning rates, margins and terms.",
    )
    variable = fee * processing
    cost = minutes * labor_rate / 60 + other + variable
    profit = fee - cost
    budget = (fee * (1 - target_margin) - other - variable) * 60 / labor_rate
    accounts = starting
    account_months = 0
    for _ in range(months):
        accounts = accounts * (1 - churn) + new_customers
        account_months += accounts
    eligible = math.floor(population * eligible_fraction)
    wins = math.floor(eligible * won_fraction)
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
        "modeled_sales_usd": round(account_months * fee, 2),
        "acquisition_spend_usd": round(months * new_customers * acquisition, 2),
        "after_delivery_and_acquisition_usd": round(
            account_months * profit - months * new_customers * acquisition, 2
        ),
        "end_delivery_hours_per_month": round(accounts * minutes / 60, 2),
        "end_month_hours_available_after_delivery": round(
            available_hours - accounts * minutes / 60, 2
        ),
        "eligible_organizations": eligible,
        "assumed_wins": wins,
        "yearly_sales_if_retained_usd": round(fee * wins * 12, 2),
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
        "buyer_value_less_fee_usd": round(benefit + documented_value - fee, 2),
        "additional_value_needed_usd": round(
            max(0, fee - benefit - documented_value), 2
        ),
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
    refs.extend(r["funding_ref"] for r in tables["requests"] if r["funding_ref"])
    need(
        len(refs) == len(set(refs)),
        "A settlement reference is repeated across accounts or products.",
    )
    for name, columns in [
        ("accounts", ("cleanup_ref", "accepted_work_ref", "benefit_ref")),
        ("channels", ("first_paid_work_ref", "second_paid_work_ref")),
        ("requests", ("request_ref", "new_permission_ref")),
        ("owners", ("accepted_job_ref", "approval_ref")),
    ]:
        identifiers = [r[key] for r in tables[name] for key in columns if r[key]]
        need(
            len(identifiers) == len(set(identifiers)),
            "A payment, permission or work reference was reused. Check each record.",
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
        tables=tables,
    )
    owner_rows = [r for r in tables["accounts"] if r["business"] == "owner"]
    owner, _, _ = commercial(owner_rows, as_of)
    paid_months = {
        r["agency"]: month_key(r["month"])
        for r in _entries(owner_rows, as_of)
        if r["paid"]
    }
    other = alternatives(tables["owners"], tables["studio"], as_of, paid_months)
    needs = defaultdict(set)
    funded = defaultdict(set)
    for r in tables["requests"]:
        if r["funded_usd"]:
            need(
                r["funding_ref"]
                and r["funding_reconciled"] == "yes"
                and r["budget_ref"]
                and r["funded_usd"] <= r["budget_usd"],
                "Record separately reconciled funds against the agreed extension budget.",
            )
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
            if (
                r["funded_usd"]
                and r["specific_need"]
                and r["new_permission_ref"]
                and (
                    r["extension"] != "internal_team"
                    or r["independent_trust_review_ref"]
                )
            ):
                funded[(r["extension"], r["specific_need"])].add(r["agency"])
    matches = {
        ext: max(len(v) for (topic, _), v in funded.items() if topic == ext)
        for ext, _ in funded
    }
    return {
        "discovery": found,
        "channels": channel_evidence(tables["channels"]),
        "agency": agency,
        "owner": owner,
        "alternatives": other,
        "current_budgeted_requests": {k: len(v) for k, v in needs.items()},
        "funded_matching_requests": matches,
    }
