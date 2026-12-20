"""Support preparation. Unverified feedback cannot identify a customer cohort."""

import time

from agents.base_agent import BaseAgent, TaskResult
from core.operations.offering import CONTEXT
from core.messaging.channels import Channels
from core.messaging.schemas import TaskMessage


class CustomerSuccessAgent(BaseAgent):
    """Handle assigned support tasks without automatic retention reports.

    No verified customer cohort is supplied to this agent. A sign-in or
    feedback entry may be an internal test, so keep the base class's idle
    behavior and never generate a churn report from feedback records.
    """

    text_only_task_results = True

    def get_subscribed_channels(self) -> list[Channels]:
        return [Channels.USER_FEEDBACK, Channels.CTO_TASKS_CUSTOMER_SUCCESS]

    def get_system_prompt(self) -> str:
        return (
            f"{CONTEXT}\nPrepare draft support guidance for review only. "
            "Use invented examples. Never describe sign-ins or feedback as verified customers, "
            "adoption, retention, or loss. Do not contact anyone."
        )

    async def execute_task(self, task: TaskMessage) -> TaskResult:
        start = time.time()
        try:
            output = await self.call_llm(
                self.get_system_prompt(),
                f"Handle: {task.description}",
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
