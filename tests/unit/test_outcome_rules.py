"""The same request corpus drives the cloud and local dispatch checks."""

import json
import sqlite3
from pathlib import Path
from unittest.mock import AsyncMock, Mock

import pytest

from agents.base_agent import BaseAgent, TaskResult
from agents.growth.customer_success_agent import CustomerSuccessAgent
from agents.growth.marketing_agent import MarketingAgent
from agents.growth.sales_agent import SalesAgent
from core.messaging.schemas import TaskMessage
from core.operations.outcomes import outcome_kind, review_needed
from core.operations.task_tracker import TaskTracker

ROOT = Path(__file__).resolve().parents[2]
CASES = json.loads((ROOT / "tests/fixtures/task_outcomes.json").read_text())


@pytest.mark.parametrize("case", CASES, ids=[c["example"] for c in CASES])
def test_gate_report_examples(case):
    # The real draft in the original control is represented by an independent
    # writer return value. A model emitting the same string gets no such credit.
    got = outcome_kind(case["task"])
    assert got == case["route"]
    result = TaskResult(
        output=case["output"], success=True, artifacts=case.get("writer", [])
    )
    held = bool(
        got
        or BaseAgent._unfilled_placeholder(result)
        or BaseAgent._phantom_artifact_claim(result, case["task"])
    )
    assert held == (case["expected"] == "needs_review")
    if case.get("writer"):
        result.artifacts = []
        assert BaseAgent._phantom_artifact_claim(result, case["task"])


@pytest.mark.parametrize(
    "text,kind",
    [
        ("Draft a publication checklist", None),
        ("Analyze a failed deployment", None),
        ("Write a guide about increasing activation", None),
        ("Please deploy the form", "publication"),
        ("Create an update and send it to our list", "external_communication"),
        ("Send this customer a report", "external_communication"),
        ("Refund the buyer", "owner_decision"),
        ("Check that a new lead reaches the inbox", "journey"),
        ("Improve our churn rate", "measurement"),
    ],
)
def test_routing(text, kind):
    assert outcome_kind(text) == kind


def test_structured_outcome_and_acceptance_criteria_can_only_raise_review():
    m = TaskMessage(
        from_agent="owner",
        task_id="t1",
        description="Write a plan",
        context={"required_outcome": "publication"},
    )
    assert "publication" in review_needed(m)
    m.context = {"required_outcome": "draft"}
    assert review_needed(m) is None
    m.acceptance_criteria = ["Deploy it"]
    assert "publication" in review_needed(m)
    m.description = "Contact this client"
    assert "external_communication" in review_needed(m)
    m.context = {"required_outcome": []}
    assert "unknown" in review_needed(m)


class Agent(BaseAgent):
    def get_system_prompt(self):
        return "fixture"

    def get_subscribed_channels(self):
        return []

    async def execute_task(self, task):
        pytest.fail("No generation or external operation is expected.")


@pytest.mark.asyncio
async def test_hold_precedes_execution_writer_and_automatic_notifications():
    agent = Agent(
        agent_id="local",
        role="backend",
        company_brain=AsyncMock(),
        agent_memory=AsyncMock(),
        episodic_memory=AsyncMock(),
        message_bus=AsyncMock(),
        ollama_client=AsyncMock(),
        task_tracker=AsyncMock(),
    )
    agent.post_task_hook = AsyncMock()
    task = TaskMessage(
        task_id="t1", from_agent="qa", description="Build and deploy the signup form"
    )
    await agent.handle_task(task)
    assert agent.current_task is None
    agent.post_task_hook.assert_not_awaited()
    agent.message_bus.publish.assert_not_awaited()
    agent.task_tracker.mark_in_progress.assert_not_awaited()
    agent.task_tracker.mark_completed.assert_not_awaited()
    agent.task_tracker.defer_for_review.assert_awaited_once()
    assert "publication" in agent.task_tracker.defer_for_review.await_args.args[-1]


def isolated_agent(kind, role):
    return kind(
        agent_id="local",
        role=role,
        company_brain=AsyncMock(),
        agent_memory=AsyncMock(),
        episodic_memory=AsyncMock(),
        message_bus=AsyncMock(),
        ollama_client=AsyncMock(),
        task_tracker=AsyncMock(),
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(("kind", "role", "description"), [
    (MarketingAgent, "marketing", "Create a content calendar for next month"),
    (SalesAgent, "sales", "Write a sales guide for the team"),
    (CustomerSuccessAgent, "customer_success", "Build a customer onboarding guide"),
])
async def test_unwritable_tasks_go_to_review_before_generation(kind, role, description):
    agent = isolated_agent(kind, role)
    agent.execute_task = AsyncMock(side_effect=AssertionError("unreachable"))
    agent.post_task_hook = AsyncMock()
    task = TaskMessage(task_id="t2", from_agent="cto", description=description)
    await agent.handle_task(task)
    agent.execute_task.assert_not_awaited()
    agent.post_task_hook.assert_not_awaited()
    agent.message_bus.publish.assert_not_awaited()
    agent.task_tracker.mark_in_progress.assert_not_awaited()
    agent.task_tracker.mark_completed.assert_not_awaited()
    agent.task_tracker.defer_for_review.assert_awaited_once()
    assert "review_required:artifact" in agent.task_tracker.defer_for_review.await_args.args[-1]
    assert agent.current_task is None


@pytest.mark.asyncio
async def test_publication_still_takes_priority_over_artifact_review():
    agent = isolated_agent(MarketingAgent, "marketing")
    task = TaskMessage(task_id="t3", from_agent="cto", description="Publish the new blog post")
    await agent.handle_task(task)
    agent.task_tracker.defer_for_review.assert_awaited_once()
    assert "review_required:publication" in agent.task_tracker.defer_for_review.await_args.args[-1]


@pytest.mark.asyncio
@pytest.mark.parametrize(("kind", "role", "description"), [
    (MarketingAgent, "marketing", "Analyze product positioning"),
    (SalesAgent, "sales", "Review sales objections"),
    (CustomerSuccessAgent, "customer_success", "Investigate support trends"),
    (Agent, "backend", "Create a content calendar for next month"),
])
async def test_analysis_and_write_capable_roles_keep_the_normal_path(kind, role, description):
    agent = isolated_agent(kind, role)
    task = TaskMessage(task_id="t4", from_agent="cto", description=description)
    result = TaskResult(task_id="t4", success=True, output="Review complete.")
    if kind is Agent:
        result.artifacts = ["calendar.md"]
    agent.execute_task = AsyncMock(return_value=result)
    agent.agent_memory.get_pending_prompts.return_value = []
    agent.post_task_hook = AsyncMock()
    agent.on_success = AsyncMock()
    await agent.handle_task(task)
    agent.task_tracker.defer_for_review.assert_not_awaited()
    agent.execute_task.assert_awaited_once()
    agent.on_success.assert_awaited_once()


@pytest.mark.asyncio
async def test_defer_is_idempotent_and_cannot_replace_another_decision():
    db = sqlite3.connect(":memory:")
    db.executescript((ROOT / "db/migrations/001_initial.sql").read_text())
    try:
        tracker = TaskTracker.__new__(TaskTracker)
        tracker._client = Mock()
        tracker._client.is_configured.return_value = True

        async def store(sql, params):
            db.execute(sql, params)

        tracker._client.aexecute = store
        await tracker.defer_for_review("X", "agent", "Publish this", "first")
        await tracker.defer_for_review("X", "agent", "Publish this", "duplicate")
        assert db.execute("SELECT status,attempts,result FROM task_log").fetchall() == [
            ("escalated", 0, "first")
        ]
        db.execute("UPDATE task_log SET status='completed',result='handled'")
        await tracker.defer_for_review("X", "agent", "Publish this", "stale")
        assert db.execute("SELECT status,attempts,result FROM task_log").fetchall() == [
            ("completed", 0, "handled")
        ]
        db.execute("UPDATE task_log SET status='pending',description='Changed'")
        await tracker.defer_for_review("X", "agent", "Publish this", "stale")
        assert db.execute("SELECT status FROM task_log").fetchone()[0] == "pending"
        await tracker.defer_for_review("X", "agent", "Changed", "review")
        assert db.execute("SELECT status,attempts,result FROM task_log").fetchall() == [
            ("escalated", 0, "review")
        ]
    finally:
        db.close()
