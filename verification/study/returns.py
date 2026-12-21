"""Measured results for the agency offer. Counts leave the full private book behind."""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import timedelta
from decimal import Decimal, ROUND_CEILING

from .schema import need


def _labor(minutes, rate):
    return Decimal(str(minutes)) * rate / 60


def _cost(row):
    time = sum(Decimal(str(row[k])) for k in (
        "delivery_minutes", "setup_minutes", "repair_minutes", "support_minutes", "recovery_minutes"
    ))
    return sum(row[k] for k in ("infrastructure_usd", "other_direct_usd", "fees_usd")) + _labor(time, row["loaded_hourly_usd"])


def _cash(cents):
    return round(float(cents / 100), 2)


def _comparison(row):
    if not (row["benefit_ref"] and row["buyer_hourly_usd"]
            and row["buyer_minutes"] is not None and row["existing_minutes"] is not None
            and row["avoided_or_resold_usd"] is not None):
        return None
    time_saved = Decimal(str(row["existing_minutes"])) - Decimal(str(row["buyer_minutes"]))
    gain = _labor(time_saved, row["buyer_hourly_usd"]) + row["avoided_or_resold_usd"]
    paid = row["paid"]
    return {
        "net_positive": gain > paid,
        "buyer_keeps_20_percent": gain * 4 >= paid * 5,
        "both": gain * 4 >= paid * 5 and _cost(row) * 100 <= paid * 19,
    }


def repeat_evidence(tables, entries, accepted):
    """Only count an introduction or a recurring need tied to delivered, paid work."""
    sources = {r["agency"] for r in tables["channels"]
               if r["channel"] == "partner" and r["source_class"] == "independent"
               and r["discussion"] == "yes" and r["consent_ref"]}
    separate = Counter()
    for rows in tables.values():
        for row in rows:
            for key, value in row.items():
                if value and (key.endswith("_ref") or key in {"replay_approval", "design_permission"}):
                    separate[value] += 1
    for r in tables["months"]:
        need(separate[r["close_ref"]] == 1, "Use a separate reconciliation reference for each month.")
    repeat, referrals = set(), set()
    pilots = []
    eligible = set()
    for r in entries:
        if r["agency"] not in accepted or not (
            r["paid"] and r["accepted_tickets"] and r["release_count"] and r["complete"]
            and r["cleanup_ref"] and r["accepted_work_ref"]
        ):
            continue
        agency = r["agency"]
        if r["stage"] == "pilot":
            eligible.add(agency)
            pilots.append(r)
            if agency in sources and r["referral_ref"] and separate[r["referral_ref"]] == 1:
                referrals.add(agency)
        if agency in eligible and r["repeat_need_ref"] and separate[r["repeat_need_ref"]] == 1:
            repeat.add(agency)
    matched = [
        v for r in pilots
        if r["benefit_ref"] and separate[r["benefit_ref"]] == 1
        and (v := _comparison(r)) is not None
    ]
    return {
        "paid_introductions": len(referrals),
        "documented_repeat_needs": len(repeat),
        "measured_buyers": len(matched),
        "unknown_buyers": len(pilots) - len(matched),
        "buyers_ahead": sum(p["net_positive"] for p in matched),
        "buyers_keeping_20_percent": sum(p["buyer_keeps_20_percent"] for p in matched),
        "pilots_at_81_percent_gross": sum(_cost(r) * 100 <= r["paid"] * 19 for r in pilots),
        "both_targets_met": sum(p["both"] for p in matched),
    }


def _month(close, group, pending):
    # Every provider route must be accounted for. A test receipt never earns
    # money and cannot be included when reporting a real operating margin.
    reasons = []
    income = sum(r["paid"] for r in group)
    live = {r["agency"] for r in group if r["stage"] in {"renewal", "recurring", "churn"}}
    if pending - live:
        reasons.append("Reconcile the previous month’s missing recurring buyers.")
    if not group or close["all_entries_checked"] != "yes":
        reasons.append("Check all work, missed sales, refunds and month-end costs.")
    if income != close["cash_after_refunds_usd"]:
        reasons.append("Recorded receipts and refunds do not match the month-end total.")
    if any(r["paid"] and not (r["complete"] and r["accepted_tickets"] and r["release_count"]
                              and r["accepted_work_ref"] and r["cleanup_ref"]) for r in group):
        reasons.append("Check paid work that still lacks accepted delivery, cleanup or full costs.")
    if any(r["route"] in {"test", "conditional"} or (r["cleared_usd"] and r["route"] != "authorized_company")
           or r["reconciled"] != "yes" or not r["loaded_hourly_usd"] or r["recovery_minutes"] is None
           or (r["stage"] in {"renewal","pilot","recurring"} and
               (r["failed_setups"] is None or r["unsupported_forms"] is None)) for r in group):
        reasons.append("Remove practice rows and complete the work and spending records.")
    if reasons:
        return {"complete": False, "follow_up": reasons}
    total_minutes = sum((sum(Decimal(str(r[k])) for k in (
        "delivery_minutes", "setup_minutes", "support_minutes", "repair_minutes",
        "recovery_minutes", "acquisition_minutes",
    )) for r in group), Decimal(0))
    hours = Decimal(str(close["staff_hours_available"]))
    direct = sum(_cost(r) for r in group)
    sales = close["sales_other_usd"] + sum(
        r["acquisition_other_usd"] + _labor(r["acquisition_minutes"], r["loaded_hourly_usd"])
        for r in group
    )
    fixed = close["founder_other_usd"] + close["insurance_usd"] + close["overhead_usd"]
    operating = income - direct - sales - fixed
    net = operating - close["taxes_usd"]

    def fraction(amount):
        return round(float(amount / income), 6) if income else None

    return {
        "complete": True, "follow_up": [],
        "receipts_after_refunds_usd": _cash(income), "delivery_cost_usd": _cash(direct),
        "sales_cost_usd": _cash(sales), "overhead_including_other_pay_usd": _cash(fixed),
        "taxes_usd": _cash(close["taxes_usd"]),
        "operating_result_usd": _cash(operating), "after_tax_result_usd": _cash(net),
        "gross_margin": fraction(income - direct), "operating_margin": fraction(operating),
        "after_tax_margin": fraction(net), "capacity_minutes": float(hours * 60),
        "tracked_minutes": float(total_minutes), "within_capacity": total_minutes <= hours * 60,
        "meets_15_percent_operating": bool(income and 100 * operating >= 15 * income),
        "meets_81_percent_gross": bool(income and 100 * direct <= 19 * income),
        "additional_minutes_needed": int(max(Decimal(0), total_minutes - hours * 60).to_integral_value(rounding=ROUND_CEILING)),
    }


def completed_months(tables, entries, as_of):
    previous = as_of.replace(day=1) - timedelta(days=1)
    target = previous.strftime("%Y-%m")
    jobs = defaultdict(list)
    for row in entries:
        jobs[row["month"]].append(row)
    measured = {}
    for close in sorted(tables["months"], key=lambda r: r["month"]):
        month = close["month"]
        need(month < as_of.replace(day=1), "Only close a month after it ends.")
        before = (month - timedelta(days=1)).replace(day=1)
        pending = {r["agency"] for r in jobs[before] if r["stage"] in {"recurring", "renewal"} and r["paid"]}
        measured[month.strftime("%Y-%m")] = _month(close, jobs[month], pending)
    return {
        "last_finished": target,
        "latest": measured.get(target, {"complete": False, "follow_up": ["The last full month has no reconciliation."]}),
        "months": measured,
        "basis": "Agency work only. Receipts after refunds, including failed work and the cost of labor. Check against the underlying accounts. This is a management estimate.",
    }
