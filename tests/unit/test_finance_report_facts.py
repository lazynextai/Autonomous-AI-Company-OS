"""Reports must never infer customers, cash or owner identity from activity counts."""

from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from agents.infrastructure.finance_agent import FinanceAgent, build_report_prompt
from agents.strategic.ceo_agent import CEOAgent
from core.operations.report_facts import ACTIVITY_NOTE, format_verified_facts, funnel_number, review_advice

# Invented counts matching the public response fields.
SAMPLE_FUNNEL = {
    "billing_mode": "test",
    "collected_revenue": None,
    "scans_30d": 12,
    "leads": 40,
    "crm_leads": 67,
    "crm_engaged": 9,
    "trials_active": 0,
    "licenses_pro": 1,
    "licenses_free": 0,
    "subscriptions_active": 0,
    "monitors": 1,
}


def test_subscriptions_and_licenses_cannot_establish_customers():
    facts = format_verified_facts(SAMPLE_FUNNEL)
    assert "Active subscription records: 0" in facts
    assert "Pro licenses issued: 1" in facts
    assert "self-issued" not in facts and "@" not in facts
    assert "revenue and recurring revenue are unavailable" in facts
    assert "$" not in facts
    assert "Dodo TEST MODE" in facts


def test_facts_block_never_describes_a_paid_customer():
    facts = format_verified_facts(SAMPLE_FUNNEL).lower()
    for forbidden in ("paid subscriber", "paying user", "paying customer", "paying subscriber"):
        assert forbidden not in facts


def test_facts_block_does_not_call_the_license_a_customer():
    facts = format_verified_facts(SAMPLE_FUNNEL)
    # "1 Pro license" must never be presented as one customer.
    assert "1 customer" not in facts
    assert "customer: 1" not in facts


def test_failed_read_reports_unavailable_and_never_guesses():
    import re

    facts = format_verified_facts(None)
    assert "unavailable" in facts
    assert "FUNNEL READ FAILED" in facts
    assert "TEST MODE" not in facts and "$" not in facts
    assert not re.search(r"\b\d+\b", facts.replace("$0", "").replace("Scans (30d)", "Scans"))


def test_counts_cannot_join_individual_licenses_or_prove_payments():
    facts = format_verified_facts({**SAMPLE_FUNNEL, "subscriptions_active": 2, "licenses_pro": 3})
    assert "Active subscription records: 2" in facts
    assert "backed by" not in facts and "actual customers" not in facts
    assert "Paying agencies, collected revenue and recurring revenue are unavailable" in facts
    assert "TEST MODE" not in format_verified_facts({"subscriptions_active": 2})
    for n in (float("nan"), float("inf"), -1, 1.5, 2**53):
        assert funnel_number({"x": n}, "x") == "unavailable"


def test_funnel_number_refuses_non_numeric_and_missing_values():
    assert funnel_number({"x": 5}, "x") == "5"
    assert funnel_number({"x": True}, "x") == "unavailable"  # bool is not a count
    assert funnel_number({"x": "5"}, "x") == "unavailable"
    assert funnel_number({}, "x") == "unavailable"
    assert funnel_number(None, "x") == "unavailable"


def test_prompt_separates_subscription_records_from_agency_sales():
    prompt = build_report_prompt(SAMPLE_FUNNEL)
    assert "The companion tool reports 0 subscription records." in prompt
    low = prompt.lower()
    assert "no one has paid" not in low
    assert "cannot establish a buyer, a payment" in low
    assert "nobody paid based on these counts" in low
    assert "never estimate" in low
    # The live figures are quoted into the prompt, so the model never has to infer them.
    assert "Active subscription records: 0" in prompt
    assert "PRODUCT LINE" not in prompt  # sanity: no template placeholders
    assert "{" not in prompt.replace("$0", "")


def test_prompt_tells_the_model_to_write_unavailable_when_the_read_failed():
    prompt = build_report_prompt(None)
    assert "FUNNEL READ FAILED" in prompt
    assert "unavailable" in prompt.lower()


def test_activity_cannot_establish_a_person_or_a_customer():
    data = dict(SAMPLE_FUNNEL, customers=9876, members=5768, email="example@invalid.test")
    for record in (data, None):
        prompt = build_report_prompt(record)
        assert ACTIVITY_NOTE in prompt and "Exclude owner accounts" in prompt
        assert "9876" not in prompt and "5768" not in prompt and "@" not in prompt
        assert "customer relationship" in prompt


def test_repeated_owner_signins_and_synthetic_entries_cannot_change_the_report():
    baseline = format_verified_facts(SAMPLE_FUNNEL)
    for count in (0, 1, 128):
        input_data = dict(SAMPLE_FUNNEL, signins=[{"account": "owner"}] * count,
                          customer_count=count, customer_emails=["tester@invalid.test"] * count)
        assert format_verified_facts(input_data) == baseline


def test_next_review_requires_an_exact_option_and_actual_measurements():
    assert "receipts" in review_advice(" receipts\n", SAMPLE_FUNNEL)
    assert "missing activity" in review_advice("receipts", {"customers": 10})
    for choice in (None, ["receipts"], "receipts\nClaimed 45 sales", "45 accounts converted", 2):
        assert review_advice(choice, SAMPLE_FUNNEL) == review_advice("records", SAMPLE_FUNNEL)


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", [False, True])
async def test_reports_do_not_print_generated_sales_or_work_log_claims(monkeypatch, failure):
    claim = "All logins converted to paying clients and revenue doubled"
    model = AsyncMock(side_effect=RuntimeError(claim)) if failure else AsyncMock(return_value=claim)
    storage = AsyncMock()
    email = AsyncMock()
    monkeypatch.setattr("core.operations.briefings.post_briefing", storage)
    monkeypatch.setattr("core.tools.email_tool.send_email", email)
    monkeypatch.setattr("core.config.get_settings", lambda: SimpleNamespace(allow_routine_report_email=False))
    monkeypatch.setattr("core.cloudflare_client.CloudflareClient", lambda: SimpleNamespace(is_configured=lambda: False))
    finance = FinanceAgent.__new__(FinanceAgent)
    finance._has_any_milestones = AsyncMock(return_value=True)
    finance._fetch_funnel = AsyncMock(return_value=SAMPLE_FUNNEL)
    finance.call_llm, finance.logger = model, Mock()
    await finance.run_weekly_finance_report()
    recorded = storage.await_args.args[2]
    assert "Active subscription records: 0" in recorded
    assert "Separate practice activity" in recorded
    email.assert_not_awaited()

    ceo = CEOAgent.__new__(CEOAgent)
    ceo.company_brain = SimpleNamespace(get=AsyncMock(return_value=SimpleNamespace(
        shipped_features=[claim], open_bugs=[{"description": claim}, {"status": "resolved"}],
        blockers=[], metrics={"users": 4567, "uptime_pct": 0, "deploy_count": True, "error_rate": 101},
    )))
    ceo.call_llm, ceo.logger = model, Mock()
    brief = await ceo.generate_weekly_brief()
    assert "Open issues: 1" in brief and "Restore the missing activity report" in brief
    assert "Uptime 0%" in brief and "Deployments unavailable" in brief and "Error rate unavailable" in brief
    assert model.await_count == 2
    for report in (brief, recorded):
        assert ACTIVITY_NOTE in report and "4567" not in report and claim not in report


def test_both_report_generators_route_figures_through_the_facts_block():
    """The founder briefing had the same defect (`Users=<license count>`).

    Pinned at source level so a future edit cannot quietly hand the model a
    license count labelled as users/revenue again.
    """
    root = Path(__file__).resolve().parents[2]
    generators = [
        root / "agents" / "infrastructure" / "finance_agent.py",
        root / "agents" / "strategic" / "ceo_agent.py",
    ]
    for path in generators:
        src = path.read_text()
        assert "format_verified_facts(funnel)" in src, f"{path.name} must quote the facts block"
        assert "hard_rules(funnel)" in src, f"{path.name} must carry the no-fabrication rules"

    ceo = (root / "agents" / "strategic" / "ceo_agent.py").read_text()
    assert "Users={m_users}" not in ceo, "a license count must never be printed as Users="
    assert "Revenue=${m_revenue}" not in ceo, "revenue must come from the facts block, not brain.metrics"
