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

HARD_RULES = """Use only the verified operating counts.
- The companion tool reports {subs} subscription records. They cannot establish a buyer, a payment or a license match.
- Keep agency customers, receipts, refunds, revenue and recurring revenue unavailable unless independently reconciled.
- Never describe a test transaction, license, site scan, draft or CRM entry as demand or a conversion.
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


def format_verified_facts(funnel: dict | None) -> str:
    """Deterministic, D1-sourced facts block. The LLM supplies no numbers."""
    subs = funnel_number(funnel, "subscriptions_active")
    pro = funnel_number(funnel, "licenses_pro")
    test = isinstance(funnel, dict) and funnel.get("billing_mode") == "test"
    lines = [
        "VERIFIED FACTS — checker and company activity only.",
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
