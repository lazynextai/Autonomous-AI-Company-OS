"""Separate free-tool activity from commercial evidence.

The checker billing summary reports counts and a billing mode. Neither test
subscriptions nor issued licenses identify a paying agency. Agreements,
collections and refunds require independent records in the private study.
"""

from __future__ import annotations

# The only keys a report may quote. Anything missing reads "unavailable" —
# never a guess, never a zero that is really "no data".
FUNNEL_FIELDS = (
    "scans_30d", "scans_external_30d", "leads", "crm_leads", "crm_engaged", "trials_active",
    "licenses_pro", "licenses_free", "subscriptions_active", "monitors",
)

ACTIVITY_NOTE = (
    "These counts measure activity. Exclude internal tests, practice handovers and test payments "
    "from customer totals. A signup, email address or contact record cannot establish a customer "
    "relationship or identify a unique person. Use separately verified, dated evidence for each relationship."
)

# A model can prioritize a review. It cannot supply facts or set a total.
_REVIEWS = {
    "records": "Separate practice activity from independently confirmed work before assessing demand.",
    "receipts": "Check actual receipts and refunds separately before reporting any sales.",
    "coverage": "Check the source and time range of each count before comparing reporting periods.",
    "delivery": "Review open issues and repeat the handover exercise with invented data.",
}


def review_prompt() -> str:
    options = "\n".join(f"- {key}: {note}" for key, note in _REVIEWS.items())
    return "Choose one next check. Return only the option key, without any other text.\n" + options


def review_advice(choice: object, funnel: dict | None) -> str:
    """Use local text even on an invalid reply, missing measurements or model error."""
    if all(funnel_number(funnel, key) == "unavailable" for key in FUNNEL_FIELDS):
        return "Restore the missing activity report before comparing any figures."
    key = choice.strip() if isinstance(choice, str) else ""
    return _REVIEWS.get(key, _REVIEWS["records"])


HARD_RULES = """Use only the verified operating counts.
- The companion tool reports {subs} subscription records. They cannot establish a buyer, a payment or a license match.
- Keep agency customers, receipts, refunds, revenue and recurring revenue unavailable unless independently reconciled.
- Never describe a test transaction, license, site scan, draft or CRM entry as demand or a conversion.
- Exclude owner accounts, test sign-ins, invented contacts and internal approvals from customer totals.
- Do not count email addresses, leads, logins or subscriptions as people or infer a buyer from an email domain.
- Never state that an agency paid or that nobody paid based on these counts.
- Never estimate or infer missing values, attribute activity to a person, promise a launch or present a trial as recurring."""


def funnel_number(funnel: dict | None, key: str) -> str:
    """A single funnel figure as text, or `unavailable` when it was not read."""
    if not isinstance(funnel, dict) or key not in funnel:
        return "unavailable"
    value = funnel.get(key)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return "unavailable"
    if not 0 <= value <= 2**53 - 1 or int(value) != value:
        return "unavailable"
    return str(int(value))


def operating_snapshot(metrics: object) -> str:
    """Limit shared model context to measured engineering activity.

    The profile can hold seeded user and sales estimates. Never pass those
    estimates through as evidence of a commercial relationship.
    """
    if hasattr(metrics, "model_dump"):
        metrics = metrics.model_dump(exclude_unset=True)
    data = metrics if isinstance(metrics, dict) else {}

    def rate(key: str) -> str:
        value = data.get(key)
        if type(value) in (float, int) and 0 <= value <= 100:
            return f"{value:g}%"
        return "unavailable"

    return (
        f"Uptime {rate('uptime_pct')} · Error rate {rate('error_rate')} · "
        f"Deployments {funnel_number(data, 'deploy_count')}"
    )


def format_verified_facts(funnel: dict | None) -> str:
    """Deterministic, D1-sourced facts block. The LLM supplies no numbers."""
    subs = funnel_number(funnel, "subscriptions_active")
    pro = funnel_number(funnel, "licenses_pro")
    test = isinstance(funnel, dict) and funnel.get("billing_mode") == "test"
    lines = [
        "VERIFIED FACTS — checker and company activity only.",
        f"- {ACTIVITY_NOTE}",
        ("- Dodo TEST MODE. Test transactions cannot collect money." if test
         else "- Billing mode unavailable for this summary."),
        "- Paying agencies, collected revenue and recurring revenue are unavailable here. Check actual receipts and refunds separately.",
        f"- Active subscription records: {subs}",
        f"- Pro licenses issued: {pro}. The records do not show who used them or whether they match subscriptions.",
        f"- Scans of external hosts: {funnel_number(funnel, 'scans_external_30d')}. These can include internal checks.",
        f"- Free licenses: {funnel_number(funnel, 'licenses_free')} · "
        f"trials active: {funnel_number(funnel, 'trials_active')} · "
        f"monitors: {funnel_number(funnel, 'monitors')}",
        f"- Scans (30d): {funnel_number(funnel, 'scans_30d')} · leads: {funnel_number(funnel, 'leads')} · "
        f"CRM leads: {funnel_number(funnel, 'crm_leads')} · engaged: {funnel_number(funnel, 'crm_engaged')}",
    ]
    if all(funnel_number(funnel, k) == "unavailable" for k in FUNNEL_FIELDS):
        lines.append("- FUNNEL READ FAILED: quote no figures at all; say the live read was unavailable.")
    return "\n".join(lines)


def hard_rules(funnel: dict | None) -> str:
    """The no-fabrication rule block, with the live subscription count quoted in."""
    return HARD_RULES.format(subs=funnel_number(funnel, "subscriptions_active"))
