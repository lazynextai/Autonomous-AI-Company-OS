"""Shared forms for the local fieldbook and deterministic analysis.

No billing or inbox connector is involved. Private data uses short reference
codes. Record the underlying documents in the owner's authorized system.
"""

from __future__ import annotations

import csv
import hashlib
import json
import re
from datetime import date
from pathlib import Path

SCHEMA = "lazynext-study/1"
METHODS = ("current", "fixed", "agent", "lazynext")
REPS = {"current": 1, "fixed": 1, "agent": 3, "lazynext": 3}
GROUPS = {
    "interviews": (
        "Discovery",
        "Record nonresponse and ineligibility as well as completed discussions. One record per independent organization.",
    ),
    "tickets": (
        "Ticket register",
        "Register consecutive tickets before seeing results. Keep whole agencies, sites and templates in one split. Record exclusions.",
    ),
    "labels": (
        "Independent labels",
        "Obtain blinded labels independently. Keep the answer key away from implementers and adjudicate disagreements.",
    ),
    "attempts": (
        "Comparison runs",
        "One row per scheduled attempt, including failed and inconclusive attempts. Use the same version, permissions and budget.",
    ),
    "decisions": (
        "Decisions and follow-up",
        "One decision per ticket and method. Use the first planned attempt. Update after the full 14-day window.",
    ),
    "accounts": (
        "Pilot and renewal ledger",
        "One row per account and month. Test events and letters yield no cash. Include labor, failed runs, onboarding and support.",
    ),
    "channels": (
        "Channels",
        "One record per organization and channel. Count only voluntary company evidence. Classify staff, probes and automation separately. Leave unknowns blank.",
    ),
    "owners": (
        "Owner installation test",
        "Run this alternative only if testing the builder offer. Record failures, operator help and real returns.",
    ),
    "studio": (
        "Owned products",
        "Keep internal charges out. Include failed launches. Compare each experiment with the same resources allocated to an existing product.",
    ),
    "requests": (
        "Expansion requests",
        "One current buyer per extension. Record an explicit budget separately from interest.",
    ),
    "design": (
        "Optional reuse",
        "Leave blank unless an independent organization expressly permits private test design. Record one current decision per development ticket. Use a fresh, separate reference. Never add a client example, text, site address or contact.",
    ),
}
BOOL = "yes|no"
USAGE = {
    "source_class": "?independent|staff|probe|automated|unclassified",
    "environment_ref": "?code",
    "completed_ticket_ref": "?code",
    "client_use_ref": "?code",
    "unassisted_return": "?yes|no|unknown",
    "ci_install_ref": "?code",
}
# A leading ? allows an empty cell. Never coerce missing observations to zero.
FIELDS = {
    "interviews": {
        "agency": "code",
        "contact_state": "not_contacted|attempted|no_response|declined|ineligible|scheduled|interviewed",
        "qualified": "yes|no|unknown",
        "date": "?date",
        "buyer_role": "?owner|delivery|qa|developer|partner|other",
        "independent_agency": "?yes|no|unknown",
        "site_count": "?integer",
        "similar_forms": "?integer",
        "release_frequency": "?weekly|monthly|quarterly|less|unknown",
        "stack": "?code",
        "existing_tool": "?monitor|browser_script|accessibility|manual|mixed|other|unknown",
        "incident_date": "?date",
        "incident": "?none|lost|duplicate|misrouted|keyboard|recheck|other",
        "evidence_seen": "?yes|no",
        "incident_minutes": "?number",
        "extra_cost_usd": "?money",
        "basis": "?measured|estimated|unknown",
        "checks_per_month": "?integer",
        "minutes_per_check": "?number",
        "hourly_value_usd": "?money",
        "billable_percent": "?percent",
        "current_monthly_usd": "?money",
        "preview_available": "?yes|no|unknown",
        "test_destination": "?yes|no|unknown",
        "replay_approval": "?code",
        "budget_review": "?yes|no",
        "offered_usd": "?money",
        "counteroffer_usd": "?money",
        "next_step": "?none|discovery|replay|budget_review|pilot|decline|follow_up",
        "next_date": "?date",
        "decline_reason": "?access|price|risk|existing_tool|volume|no_budget|other",
        "private_note_ref": "?code",
    },
    "tickets": {
        "sequence": "positive",
        "agency": "code",
        "ticket": "code",
        "site": "code",
        "template": "code",
        "stack": "code",
        "split": "blind|development|excluded",
        "kind": "historical|pilot|synthetic",
        "release": "code",
        "scope_ref": "?code",
        "criteria_ref": "?code",
        "critical": BOOL,
        "minutes_cap": "positive",
        "spend_cap_usd": "money",
        "exclusion": "?no_permission|no_safe_destination|wrong_task|insufficient_evidence|duplicate|other",
    },
    "labels": {
        "ticket": "code",
        "reviewer": "code",
        "role": "primary|second|adjudicator",
        "truth": "good|broken|unknown",
        "evidence_ref": "code",
        "independent": BOOL,
    },
    "attempts": {
        "ticket": "code",
        "method": "|".join(METHODS),
        "repeat": "positive",
        "release": "code",
        "scope_ref": "code",
        "criteria_ref": "code",
        "operator": "code",
        "browser": "pass|fail|unknown|not_used",
        "destination": "exact|missing|duplicate|misrouted|unknown|not_used",
        "verdict": "pass|block|unknown",
        "reason": "matched|missing|wrong_target|duplicate|interaction|unavailable|permission|timeout|version|other",
        "review_minutes": "number",
        "repair_minutes": "number",
        "elapsed_minutes": "number",
        "direct_usd": "money",
        "version_ref": "code",
        "incident": "none|unauthorized|external_effect|sensitive_data|other",
        "evidence_ref": "code",
    },
    "decisions": {
        "ticket": "code",
        "method": "|".join(METHODS),
        "reviewer": "code",
        "decision": "accepted|rejected|pending",
        "decision_date": "?date",
        "decision_ref": "?code",
        "followed_through": "?date",
        "same_cause_reopen": "?date",
    },
    "accounts": {
        "business": "agency|owner",
        "agency": "code",
        "month": "month",
        "stage": "discussion|letter|pilot|renewal|recurring|churn",
        "scope_ref": "?code",
        "agreement_ref": "?code",
        "agreement_usd": "money",
        "term_days": "?positive",
        "route": "none|test|conditional|unpaid|authorized_company",
        "cleared_usd": "money",
        "refund_usd": "money",
        "settlement_ref": "?code",
        "reconciled": BOOL,
        "delivery_minutes": "number",
        "repair_minutes": "number",
        "support_minutes": "number",
        "setup_minutes": "number",
        "loaded_hourly_usd": "money",
        "infrastructure_usd": "money",
        "other_direct_usd": "money",
        "fees_usd": "money",
        "acquisition_minutes": "number",
        "acquisition_other_usd": "money",
        "attempted_runs": "integer",
        "verified_runs": "integer",
        "accepted_tickets": "integer",
        "release_count": "integer",
    },
    "channels": {
        "agency": "code",
        "channel": "direct|partner|checker|copy_review|agent_api|technical_note",
        "consent_ref": "code",
        "discussion": BOOL,
        "authorized_replay_ref": "?code",
        "signed_pilot_ref": "?code",
        "first_real_release": "?code",
        "return_release": "?code",
        "shared_policy_requested": BOOL,
        "minutes": "number",
        "other_spend_usd": "money",
        **USAGE,
    },
    "owners": {
        "owner": "code",
        "date": "date",
        "backlog": BOOL,
        "unassisted": BOOL,
        "sample_completed": BOOL,
        "sample_minutes": "number",
        "permissions_count": "integer",
        "failed_actions": "integer",
        "real_return_date": "?date",
        "approval_ref": "?code",
        "current_minutes": "?number",
        "review_minutes": "?number",
        "quality": "better|equal|worse|unknown",
        "stop_reason": "?setup|access|time|trust|quality|cost|other",
    },
    "studio": {
        "product": "code",
        "month": "month",
        "status": "candidate|running|stopped",
        "outside_cleared_usd": "money",
        "settlement_ref": "?code",
        "operator_hours": "number",
        "loaded_hourly_usd": "money",
        "support_usd": "money",
        "distribution_usd": "money",
        "infrastructure_usd": "money",
        "other_usd": "money",
        "reinvestment_comparison_usd": "?money",
    },
    "requests": {
        "agency": "code",
        "extension": "booking|support|crm|portfolio|internal_team|common_policy",
        "request_ref": "code",
        "budget_usd": "money",
        "budget_ref": "?code",
        "champion_ref": "?code",
        "procurement_ref": "?code",
        "isolation_drill_ref": "?code",
        "paid_evaluation_ref": "?code",
        "independent_departments": "integer",
    },
    "design": {
        "ticket": "code",
        "use_status": "withheld|withdrawn|permitted",
        "approved_agency": "?code",
        "approved_scope": "?code",
        "approved_release": "?code",
        "design_permission": "?code",
        "design_from": "?date",
        "design_until": "?date",
        "confirmed_on": "?date",
        "fault_family": "?missing_record|duplicate_record|wrong_list|unclear_confirmation|keyboard_access|wrong_form",
    },
}
KEYS = {
    "interviews": ("agency",),
    "tickets": ("ticket",),
    "attempts": ("ticket", "method", "repeat"),
    "labels": ("ticket", "role"),
    "decisions": ("ticket", "method"),
    "accounts": ("business", "agency", "month"),
    "channels": ("agency", "channel"),
    "owners": ("owner",),
    "studio": ("product", "month"),
    "requests": ("agency", "extension"),
    "design": ("ticket",),
}
PREVIOUS_CHANNELS = [k for k in FIELDS["channels"] if k not in USAGE]
# Optional trailing fields keep existing fieldbooks readable. Blank means
# unmeasured. A legacy row must never manufacture a reset, payment or zero cost.
PREVIOUS_FIELDS = {name: list(columns) for name, columns in FIELDS.items()}
EXTRA = {
    "interviews": {
        "group": "?care|repair|integration|other",
        "fixed_fee": "?yes|no|unknown",
        "repeat_incident": "?yes|no|unknown",
        "email_only": "?yes|no|unknown",
        "reviewer_ref": "?code",
        "budget_owner_ref": "?code",
        "stop_owner_ref": "?code",
        "budget_meeting_date": "?date",
        "budget_meeting_ref": "?code",
        "unpaid_rework_minutes": "?number",
    },
    "labels": {"blinded": "?yes|no"},
    "attempts": {
        "position": "?positive",
        "reset_ref": "?code",
        "setup_minutes": "?number",
        "maintenance_minutes": "?number",
        "handover_minutes": "?number",
        "recovery_minutes": "?number",
    },
    "accounts": {
        "sites": "?positive",
        "operator": "?founder|agency|specialist|other",
        "first_report_minutes": "?number",
        "failed_setups": "?integer",
        "unsupported_forms": "?integer",
        "recovery_minutes": "?number",
        "cleanup_ref": "?code",
        "accepted_work_ref": "?code",
        "existing_minutes": "?number",
        "buyer_minutes": "?number",
        "buyer_hourly_usd": "?money",
        "avoided_or_resold_usd": "?money",
        "benefit_ref": "?code",
    },
    "owners": {
        "independent_owner": "?yes|no",
        "accepted_job_ref": "?code",
        "baseline_cost_usd": "?money",
        "reviewed_cost_usd": "?money",
        "rollback_minutes": "?number",
        "alternative_ref": "?code",
    },
    "studio": {
        "refunds_usd": "?money",
        "sales_usd": "?money",
        "failed_launch_usd": "?money",
    },
    "channels": {
        "expert_review_ref": "?code",
        "participant_payment_ref": "?code",
        "policy_ref": "?code",
        "accepted_edit_ref": "?code",
        "first_paid_work_ref": "?code",
        "second_paid_work_ref": "?code",
    },
    "requests": {
        "specific_need": "?code",
        "funded_usd": "?money",
        "funding_ref": "?code",
        "funding_reconciled": "?yes|no",
        "new_permission_ref": "?code",
        "independent_trust_review_ref": "?code",
    },
}
for _name, _extra in EXTRA.items():
    FIELDS[_name].update(_extra)

# Keep a full copy of the last layout. Only known previous layouts can be
# upgraded. A partial row with a missing cost must never imply zero cost.
V3_FIELDS = {name: list(fields) for name, fields in FIELDS.items()}
MEASURES = {
    "attempts": {
        "setup_result": "?ready|failed|unsupported|interrupted",
        "first_issue_minutes": "?number",
        "operator_hourly_usd": "?money",
    },
    "accounts": {
        "repeat_need_ref": "?code",
        "referral_ref": "?code",
    },
}
for _name, _columns in MEASURES.items():
    FIELDS[_name].update(_columns)
GROUPS["months"] = (
    "Monthly costs",
    "Close a finished agency month only after reconciliation. Enter extra costs once. Include unpaid work. Use zero only if confirmed.",
)
KEYS["months"] = ("month",)
FIELDS["months"] = {
    "month": "month",
    "close_ref": "code",
    "all_entries_checked": BOOL,
    "cash_after_refunds_usd": "money",
    "founder_other_usd": "money",
    "sales_other_usd": "money",
    "insurance_usd": "money",
    "overhead_usd": "money",
    "taxes_usd": "money",
    "staff_hours_available": "number",
}
OPTIONAL_TABLES = ("design", "months")
LIMIT = 8_000_000


class Invalid(ValueError):
    """Deliberately avoid including private field values in validation errors."""


def need(condition, problem):
    if not condition:
        raise Invalid(problem)


def empty(start: str, *, exercise=False) -> dict:
    return {
        "schema": SCHEMA,
        "start": start,
        "purpose": "training" if exercise else "field",
        "tables": {name: [] for name in FIELDS},
    }


def canonical(data):
    return hashlib.sha256(
        json.dumps(
            data,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        ).encode()
    ).hexdigest()


def natural(value: str, spec: str):
    if spec.startswith("?") and value == "":
        return None
    need(isinstance(value, str) and len(value) <= 64, "Use a short controlled value.")
    spec = spec.lstrip("?")
    if spec == "code":
        need(
            re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,31}", value),
            "Use a short anonymous reference code.",
        )
        need(
            value.lower()
            not in {
                "unknown",
                "null",
                "none",
                "na",
                "test",
                "false",
                "pending",
                "yes",
                "no",
            },
            "Leave a missing reference blank.",
        )
        return value.upper()
    if spec in {"date", "month"}:
        pattern = (
            r"[0-9]{4}-[0-9]{2}-[0-9]{2}" if spec == "date" else r"[0-9]{4}-[0-9]{2}"
        )
        need(re.fullmatch(pattern, value), "Use ISO dates or months.")
        try:
            return date.fromisoformat(value if spec == "date" else value + "-01")
        except ValueError as exc:
            raise Invalid("Invalid calendar date.") from exc
    if spec in {"positive", "integer", "number", "money", "percent"}:
        digits = r"(?:0|[1-9][0-9]{0,8})"
        if spec in {"money", "number", "percent"}:
            digits += r"(?:\.[0-9]{1,2})?"
        need(
            re.fullmatch(digits, value),
            "Use a nonnegative number with the required precision.",
        )
        if spec in {"positive", "integer"}:
            need(spec == "integer" or int(value) > 0, "Use a positive integer.")
            return int(value)
        if spec == "money":
            whole, _, cents = value.partition(".")
            return int(whole) * 100 + int(cents.ljust(2, "0"))
        need(spec != "percent" or float(value) <= 100, "Percentage must be 0 to 100.")
        return float(value)
    need(value in spec.split("|"), "Select a listed value.")
    return value


def parse(book: dict) -> dict:
    need(
        isinstance(book, dict)
        and set(book) == {"schema", "start", "purpose", "tables"}
        and book["schema"] == SCHEMA,
        "Unknown study format.",
    )
    natural(book["start"], "date")
    need(book["purpose"] in ("training", "field"), "Unknown dataset classification.")
    tables = book["tables"]
    if isinstance(tables, dict):
        tables = {**{t: [] for t in OPTIONAL_TABLES}, **tables}
    need(
        isinstance(tables, dict) and set(tables) == set(FIELDS),
        "Missing or unexpected study tables.",
    )
    result = {}
    for name, fields in FIELDS.items():
        rows = tables[name]
        need(isinstance(rows, list) and len(rows) <= 10000, f"Invalid {name} size.")
        seen = set()
        result[name] = []
        for i, raw in enumerate(rows, 1):
            need(
                isinstance(raw, dict) and set(raw) == set(fields),
                f"{name} row {i}. Check column names.",
            )
            current = {}
            for key, spec in fields.items():
                try:
                    current[key] = natural(raw[key], spec)
                except Invalid as exc:
                    raise Invalid(f"{name} row {i}, {key}. {exc}") from exc
            row_key = tuple(current[k] for k in KEYS[name])
            need(row_key not in seen, f"{name} row {i}. Duplicate key.")
            seen.add(row_key)
            result[name].append(current)
    return result


def _unique(pairs):
    data = dict(pairs)
    need(len(data) == len(pairs), "Duplicate JSON field.")
    return data


def read(path: Path) -> dict:
    if path.is_dir():
        meta = path / "study.json"
        need(meta.stat().st_size <= 2048, "Invalid study manifest.")
        result = json.loads(meta.read_text(), object_pairs_hook=_unique)
        need(
            isinstance(result, dict) and set(result) == {"schema", "start", "purpose"},
            "Invalid study manifest.",
        )
        result["tables"] = {}
        total = 0
        for name, fields in FIELDS.items():
            source = path / (name + ".csv")
            if name in OPTIONAL_TABLES and not source.exists():
                result["tables"][name] = []
                continue
            total += source.stat().st_size
            need(total <= LIMIT, "Study exceeds local size limit.")
            with source.open(encoding="utf-8-sig", newline="") as f:
                reader = csv.DictReader(f)
                need(
                    reader.fieldnames == list(fields)
                    or name in PREVIOUS_FIELDS and reader.fieldnames == PREVIOUS_FIELDS[name]
                    or name in V3_FIELDS and reader.fieldnames == V3_FIELDS[name]
                    or (name == "channels" and reader.fieldnames == PREVIOUS_CHANNELS),
                    f"Incorrect {name} CSV headers.",
                )
                result["tables"][name] = list(reader)
    else:
        need(path.stat().st_size <= LIMIT, "Study exceeds local size limit.")
        result = json.loads(
            path.read_text(encoding="utf-8-sig"), object_pairs_hook=_unique
        )
    if isinstance(result, dict) and isinstance(result.get("tables"), dict):
        for name in OPTIONAL_TABLES:
            result["tables"].setdefault(name, [])
        for name, columns in EXTRA.items():
            rows = result["tables"].get(name)
            if not isinstance(rows, list):
                continue
            for row in rows:
                if not isinstance(row, dict):
                    continue
                if name == "channels" and set(row) == set(PREVIOUS_CHANNELS):
                    row.update(dict.fromkeys(USAGE, ""))
                if set(row) == set(PREVIOUS_FIELDS[name]):
                    row.update(dict.fromkeys(columns, ""))
                if name in MEASURES and set(row) == set(V3_FIELDS[name]):
                    row.update(dict.fromkeys(MEASURES[name], ""))
    return result
