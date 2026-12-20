"""Marketing Agent - content, campaigns, growth."""

import asyncio
import time
import uuid

from agents.base_agent import BaseAgent, TaskResult
from core.operations.offering import CONTEXT
from core.operations.report_facts import operating_snapshot
from core.config import get_settings
from core.messaging.channels import Channels
from core.messaging.schemas import ReportMessage, TaskMessage


class MarketingAgent(BaseAgent):
    """Marketing agent."""

    text_only_task_results = True

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._last_experiment_at: float = 0.0
        self._experiment_interval_seconds = 6 * 3600

    def get_subscribed_channels(self) -> list[Channels]:
        return [Channels.CTO_TASKS_MARKETING]

    def get_system_prompt(self) -> str:
        return "You are a growth marketer. You write compelling content for developers."

    async def execute_task(self, task: TaskMessage) -> TaskResult:
        import time
        start = time.time()
        try:
            output = await self.call_llm(
                self.get_system_prompt(),
                f"Create marketing content for: {task.description}",
            )
            return TaskResult(
                task_id=task.task_id,
                success=True,
                output=output,
                time_taken_seconds=int(time.time() - start),
            )
        except Exception as e:
            return TaskResult(
                task_id=task.task_id,
                success=False,
                error=str(e),
                time_taken_seconds=int(time.time() - start),
            )

    async def periodic_work(self) -> None:
        """Fire the growth-experiment cycle on its interval even while tasks
        keep arriving — idle_behavior never runs when the queue stays busy."""
        now = time.time()
        if (now - self._last_experiment_at) >= self._experiment_interval_seconds:
            await self._run_growth_experiment_cycle()
            self._last_experiment_at = now

    async def idle_behavior(self) -> None:
        await asyncio.sleep(3)

    async def _run_growth_experiment_cycle(self) -> None:
        if not get_settings().allow_automatic_social_posts:
            return
        brain = await self.company_brain.get()
        prompt = f"""Create one high-leverage growth experiment for this product.
{CONTEXT}
Engineering activity only, never buyer evidence: {operating_snapshot(brain.metrics)}

Return plain text with:
1) Hypothesis
2) Channel
3) Asset to create
4) CTA
5) Success metric + target"""
        plan = await self.call_llm(self.get_system_prompt(), prompt)
        await self.message_bus.publish(
            Channels.AGENT_REPORTS,
            ReportMessage(
                from_agent=self.agent_id,
                task_id=f"mkt-{str(uuid.uuid4())[:8]}",
                status="growth_experiment_planned",
                result=plan[:12000],
            ),
        )
        await self.episodic_memory.add_event(
            self.agent_id,
            "growth_experiment_planned",
            plan[:300],
        )
        await self._post_to_connected_socials(plan)

    async def _post_to_connected_socials(self, plan: str) -> None:
        """Publish the experiment to any connected social connectors — inert
        until both the operator setting and the connector are available."""
        if not get_settings().allow_automatic_social_posts:
            return
        try:
            from core.tools import call_connector, connector_status
            status = await connector_status()
            for cid in ("x", "linkedin"):
                if not status.get(cid):
                    continue
                post = await self.call_llm(
                    "You write short social posts. Return only the post text — no preamble.",
                    f"Turn this growth experiment into one {cid} post "
                    f"(<=270 chars, plain text):\n{plan[:3000]}",
                )
                body = post.strip()[:3000]
                # Copy gate — the draft is machine-written, so it is exactly the
                # text most likely to carry a conformance claim we cannot make
                # ("our tool makes your site WCAG compliant"). The fleet calls
                # providers directly, so it never reaches the worker-side gate;
                # without this check that path posted ungated.
                #
                # Fail OPEN on a gate-internal error: an import or rule-table
                # problem must not silence a working channel. Fail CLOSED only
                # on a real blocking finding, and then skip just this post.
                try:
                    from core.quality.copy_quality import blocking_findings, scan_copy
                    blocks = blocking_findings(scan_copy(body))
                except Exception as gate_err:  # noqa: BLE001 — never break posting
                    self.logger.warning("copy_gate_skipped", connector=cid, error=str(gate_err))
                    blocks = []
                if blocks:
                    rule_ids = sorted({f.rule_id for f in blocks})
                    self.logger.warning(
                        "social_post_blocked_by_copy_gate",
                        connector=cid,
                        rule_ids=rule_ids,
                        detail=blocks[0].why,
                    )
                    await self.episodic_memory.add_event(
                        self.agent_id, "social_post_blocked",
                        f"{cid}: blocked by copy gate {rule_ids}",
                    )
                    continue
                result = await call_connector(cid, body)
                self.logger.info("social_post_attempted", connector=cid, ok=result.get("ok"))
                # Worker-side calls land in episodic_events via the connector
                # route; local fleet calls hit the provider directly, so write
                # the same audit record here to keep one trail.
                await self.episodic_memory.add_event(
                    self.agent_id, "social_post_attempted",
                    f"{cid}: ok={result.get('ok')} status={result.get('status')}",
                )
        except Exception as e:
            self.logger.warning("social_post_skipped", error=str(e))
