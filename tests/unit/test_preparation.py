"""A local restart must not start an outreach campaign, publish or email a digest."""
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from agents.growth import marketing_agent, sales_agent
from agents.growth.customer_success_agent import CustomerSuccessAgent
from agents.infrastructure.finance_agent import FinanceAgent
from agents.strategic.ceo_agent import CEOAgent
from core.config import Settings
from core.memory.company_brain import MetricsSchema
from core.messaging.channels import Channels
from core.messaging.schemas import TaskMessage
from core.operations.report_facts import ACTIVITY_NOTE, operating_snapshot


def preparation(monkeypatch):
    for option in ("ALLOW_AUTOMATIC_SOCIAL_POSTS", "ALLOW_BACKGROUND_PROSPECT_PROCESSING", "ALLOW_ROUTINE_REPORT_EMAIL"):
        monkeypatch.delenv(option, raising=False)
    settings = Settings(_env_file=None, founder_email="operator@example.invalid")
    monkeypatch.setattr("core.config.get_settings", lambda: settings)
    monkeypatch.setattr(marketing_agent, "get_settings", lambda: settings)
    monkeypatch.setattr(sales_agent, "get_settings", lambda: settings)
    return settings


@pytest.mark.asyncio
async def test_startup_does_not_read_prospects_or_post_even_with_a_connected_account(monkeypatch):
    settings = preparation(monkeypatch)
    assert not settings.allow_background_prospect_processing and not settings.allow_automatic_social_posts
    status = AsyncMock(return_value={"linkedin": True})
    call = AsyncMock()
    monkeypatch.setattr("core.tools.connector_status", status)
    monkeypatch.setattr("core.tools.call_connector", call)
    brain = SimpleNamespace(get=AsyncMock(side_effect=AssertionError("unexpected customer lookup")))
    marketing = marketing_agent.MarketingAgent.__new__(marketing_agent.MarketingAgent)
    marketing.company_brain = brain
    sales = sales_agent.SalesAgent.__new__(sales_agent.SalesAgent)
    sales.company_brain = brain
    await marketing._run_growth_experiment_cycle()
    await sales._run_outreach_cycle()
    await marketing._post_to_connected_socials("Example only")
    brain.get.assert_not_awaited()
    status.assert_not_awaited()
    call.assert_not_awaited()


@pytest.mark.asyncio
async def test_internal_summaries_remain_available_without_mail(monkeypatch):
    settings = preparation(monkeypatch)
    assert not settings.allow_routine_report_email
    store = AsyncMock()
    mail = AsyncMock()
    monkeypatch.setattr("core.operations.briefings.post_briefing", store)
    monkeypatch.setattr("core.tools.email_tool.send_email", mail)
    monkeypatch.setattr("core.cloudflare_client.CloudflareClient", lambda: SimpleNamespace(is_configured=lambda: False))
    ceo = CEOAgent.__new__(CEOAgent)
    ceo._last_brief_date = None
    ceo._has_any_milestones = AsyncMock(return_value=True)
    ceo.generate_weekly_brief = AsyncMock(return_value="Invented company summary")
    ceo.logger = Mock()
    await ceo.maybe_generate_weekly_brief()
    finance = FinanceAgent.__new__(FinanceAgent)
    finance._has_any_milestones = AsyncMock(return_value=True)
    finance._fetch_funnel = AsyncMock(return_value=None)
    finance.company_brain = SimpleNamespace(get=AsyncMock(return_value=SimpleNamespace(product_name="Example")))
    finance.call_llm = AsyncMock(return_value="Example figures are unavailable")
    finance.logger = Mock()
    await finance.run_weekly_finance_report()
    assert [c.args[0] for c in store.await_args_list] == ["founder_brief", "finance_report"]
    mail.assert_not_awaited()


@pytest.mark.asyncio
async def test_unverified_feedback_does_not_start_a_retention_report():
    agent = CustomerSuccessAgent.__new__(CustomerSuccessAgent)
    agent.company_brain = SimpleNamespace(get=AsyncMock())
    agent.message_bus = SimpleNamespace(publish=AsyncMock())
    agent.call_llm = AsyncMock(return_value="Check the practice form.")
    await agent.periodic_work()
    agent.company_brain.get.assert_not_awaited()
    agent.message_bus.publish.assert_not_awaited()
    agent.call_llm.assert_not_awaited()
    draft = await agent.execute_task(TaskMessage(
        task_id="example", from_agent="example", description="Suggest a practice check"
    ))
    assert draft.success and draft.output == "Check the practice form."
    assert "Use invented examples" in agent.call_llm.await_args.args[0]
    agent.message_bus.publish.assert_not_awaited()


@pytest.mark.asyncio
async def test_profile_estimates_cannot_announce_sales_or_user_milestones(monkeypatch):
    monkeypatch.setattr("agents.strategic.ceo_agent.search_web", AsyncMock(return_value=[]))
    monkeypatch.setattr("agents.strategic.ceo_agent.research_topic", AsyncMock(return_value=""))
    monkeypatch.setattr("core.cloudflare_client.CloudflareClient", lambda: SimpleNamespace(is_configured=lambda: False))
    ceo = CEOAgent.__new__(CEOAgent)
    ceo.agent_id = "example"
    ceo.logger = Mock()
    ceo._injected_context = ""
    ceo.agent_memory = SimpleNamespace(get=AsyncMock(return_value=SimpleNamespace(patterns_learned=[])))
    ceo.episodic_memory = SimpleNamespace(get_recent=AsyncMock(return_value=[]))
    brain = SimpleNamespace(
        metrics=MetricsSchema(users=4321, revenue=5432, mrr=6543, deploy_count=12),
        shipped_features=[], open_bugs=[], product_name="Sample", current_sprint="", tech_stack=[],
    )
    ceo.company_brain = SimpleNamespace(get=AsyncMock(return_value=brain))
    ceo.message_bus = SimpleNamespace(publish=AsyncMock())
    ceo.call_llm = AsyncMock(return_value='{"strategic_goal":"Review tests","priorities":[]}')
    ceo.maybe_generate_weekly_brief = AsyncMock()
    await ceo.run_strategic_loop()
    ceo.message_bus.publish.assert_awaited_once()
    assert ceo.message_bus.publish.await_args.args[0] == Channels.CEO_DIRECTIVES
    ceo.maybe_generate_weekly_brief.assert_awaited_once()
    context = await ceo.build_full_context()
    assert ACTIVITY_NOTE in context
    for text in (context, ceo.call_llm.await_args.args[1]):
        assert "Deployments 12" in text
        assert all(value not in text for value in ("4321", "5432", "6543"))


def test_engineering_summary_distinguishes_missing_from_measured_zero():
    assert operating_snapshot(MetricsSchema()).count("unavailable") == 3
    assert operating_snapshot({"users": 5432, "mrr": 66}).count("unavailable") == 3
    explicit = operating_snapshot(MetricsSchema(uptime_pct=0, deploy_count=0, error_rate=0))
    assert "Uptime 0%" in explicit and "Deployments 0" in explicit and "Error rate 0%" in explicit
