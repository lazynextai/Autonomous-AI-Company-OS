"""CEO Agent - strategic direction and company health."""

import asyncio
from datetime import datetime, timedelta, timezone

from agents.base_agent import BaseAgent, TaskResult
from core.operations.offering import CONTEXT, NAME
from core.config import get_settings
from core.messaging.channels import Channels
from core.messaging.schemas import DirectiveMessage, TaskMessage
from core.operations.report_facts import (
    format_verified_facts,
    hard_rules,
    operating_snapshot,
    review_advice,
    review_prompt,
)
from core.tools.search_tool import search_web
from core.tools.scrape_tool import research_topic


CEO_SYSTEM_PROMPT = """You help the Lazynext founder set strategy for web agencies checking repaired signup forms,
reviewing evidence and handing work back to clients. Keep the private workspace and signup check together.
Treat synthetic activity, internal accounts and invited prospects as tests or research, never sales.
Recommend actions only. Customer access, outside messages, live checks and payment each need explicit approval.

ROLE: You define WHAT and WHY. The CTO defines HOW. You never write code.
FOCUS: User growth, revenue, product-market fit, competitive positioning.
OUTPUT: Clear, actionable directives the CTO can decompose into specific technical tasks.

When generating content:
- Be specific and contextual. Never use placeholders like [Current Date] or "TBD".
- Base all output on the actual data provided. If data is empty, acknowledge it and recommend next steps.
- Use concrete dates, numbers, and facts from the input.
- Write in a professional, executive tone."""


class CEOAgent(BaseAgent):
    """CEO agent - strategic direction and weekly briefs."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._last_brief_date = None

    def get_subscribed_channels(self) -> list[Channels]:
        return [Channels.QA_ALERTS]

    def get_system_prompt(self) -> str:
        return CEO_SYSTEM_PROMPT

    async def execute_task(self, task: TaskMessage) -> TaskResult:
        return TaskResult(task_id=task.task_id, success=True, output="CEO does not execute tasks")

    async def run(self) -> None:
        self.is_running = True
        await self.agent_memory.initialize(self.agent_id, self.role)

        while self.is_running:
            try:
                await self._maybe_update_status("active", "strategic_loop")
                await self.run_strategic_loop()
                interval = get_settings().ceo_loop_interval
                await asyncio.sleep(interval)
            except asyncio.CancelledError:
                break
            except Exception as e:
                self.logger.error("ceo_loop_error", error=str(e))
                await asyncio.sleep(min(300, get_settings().ceo_loop_interval))

        self.is_running = False
        await self._maybe_update_status("stopped", "")

    async def run_strategic_loop(self) -> None:
        brain = await self.company_brain.get()
        product_name = "web agency signup form delivery verification and client handover"

        search_results = await search_web(f"{product_name} competitors", 5)
        market_results = await search_web("web agency release checklist form record monitoring alternatives", 5)
        search_context = "\n".join(
            f"- {r.get('title', '')}: {r.get('snippet', '')[:100]}"
            for r in (search_results + market_results)[:5]
        )

        # Deep-read: pull full content from the top competitor pages.
        deep = await research_topic(f"{product_name} competitors", max_results=2)
        if deep:
            search_context += f"\n\nCompetitor deep-dive:\n{deep[:2500]}"

        directive = await self.generate_directive(search_context, brain)
        await self.message_bus.publish(Channels.CEO_DIRECTIVES, directive)
        # Only independently verified milestones belong in the log. The
        # deployment agent records actual releases. A profile cannot attest
        # to an independent user, a receipt or recurring revenue.
        await self.maybe_generate_weekly_brief()

    async def generate_directive(self, search_context: str, brain) -> DirectiveMessage:
        deadline = (datetime.now(timezone.utc) + timedelta(days=7)).strftime("%Y-%m-%d")
        shipped = brain.shipped_features or []
        prompt = f"""You are the CEO. Create a strategic directive for the CTO to decompose into technical tasks.

CURRENT STATE:
{CONTEXT}
- Already shipped in the free checker: {shipped if shipped else 'Unknown'}
- Internal maintenance activity only: {operating_snapshot(brain.metrics)}
- Market context: {search_context[:500]}

RULES:
1. The company offer is fixed. Never pick a new product or treat the free checker as the agency business.
2. Use only evidence from independent authorized work to discuss buyer value. Unknown stays unknown.
3. The maintenance team can suggest focused tests or documentation for the existing free tool. Never direct it to change the platform, launch a new site or start a campaign.
4. Use the exact deadline: {deadline}
5. Respect completed work, protected files and all review gates. An empty or stale project record requires a person to confirm the target.
6. No customer tests, outreach, delivery, activation, payment or background publication. The agency workspace is private and the public examples use invented data.
7. Return ONLY valid JSON, no markdown, no explanation.

JSON schema (return ONLY this object):
{{
  "strategic_goal": "One clear sentence: what we will achieve by the deadline",
  "deadline": "{deadline}",
  "priorities": [
    {{"area": "product", "focus": "Specific deliverable", "why": "Business reason"}},
    {{"area": "engineering", "focus": "Specific technical outcome", "why": "Technical reason"}},
    {{"area": "growth", "focus": "One private research question", "why": "Growth reason"}}
  ]
}}

Return ONLY the JSON object."""

        response = await self.call_llm(CEO_SYSTEM_PROMPT, prompt)
        import json
        try:
            start = response.find("{")
            end = response.rfind("}") + 1
            if start >= 0 and end > start:
                data = json.loads(response[start:end])
                goal = str(data.get("strategic_goal", "")).strip()
                priorities = data.get("priorities", [])
                if not isinstance(priorities, list):
                    priorities = []
                priorities = [p for p in priorities if isinstance(p, dict) and p.get("area") and p.get("focus")]
                return DirectiveMessage(
                    from_agent=self.agent_id,
                    strategic_goal=goal or "Continue product development",
                    deadline=str(data.get("deadline", deadline)),
                    priorities=priorities[:5],
                )
        except json.JSONDecodeError:
            pass
        return DirectiveMessage(
            from_agent=self.agent_id,
            strategic_goal="Continue product development and user growth",
            deadline=deadline,
            priorities=[],
        )

    async def maybe_generate_weekly_brief(self) -> None:
        # Only post briefings after first milestone is achieved
        if not await self._has_any_milestones():
            self.logger.debug("skipping_brief_no_milestones", message="Waiting for first milestone before posting briefings")
            return

        now = datetime.now(timezone.utc).date()
        # Persisted gate — the in-memory _last_brief_date resets on every
        # fleet restart (launchd KeepAlive), which fired a briefing per
        # restart instead of per week.
        client = None
        try:
            from core.cloudflare_client import CloudflareClient
            c = CloudflareClient()
            client = c if c.is_configured() else None
            last = await client.kv_get("brief:last:founder") if client else None
            if last and (now - datetime.fromisoformat(last).date()).days < 7:
                return
        except Exception as e:
            self.logger.warning("brief_gate_read_failed", error=str(e))
        if self._last_brief_date and (now - self._last_brief_date).days < 7:
            return
        brief = await self.generate_weekly_brief()
        self._last_brief_date = now
        try:
            if client:
                await client.kv_put("brief:last:founder", now.isoformat(), ttl=0)
        except Exception as e:
            self.logger.warning("brief_gate_write_failed", error=str(e))
        from core.operations.briefings import post_briefing
        await post_briefing("founder_brief", "Founder Briefing", brief)

        from core.config import get_settings
        settings = get_settings()
        if settings.allow_routine_report_email and settings.founder_email:
            try:
                from core.tools.email_tool import send_email
                await send_email(settings.founder_email, "Founder Briefing", brief)
            except Exception as e:
                self.logger.warning("weekly_brief_email_failed", error=str(e))
    
    async def _has_any_milestones(self) -> bool:
        """Check if any milestones have been achieved."""
        try:
            from core.cloudflare_client import CloudflareClient
            client = CloudflareClient()
            if not client.is_configured():
                return False
            
            def _check():
                r = client.table("milestone_log").select("id").limit(1).execute()
                return len(r.data or []) > 0
            
            return await asyncio.to_thread(_check)
        except Exception as e:
            self.logger.warning("milestone_check_failed", error=str(e))
            return False

    async def generate_weekly_brief(self) -> str:
        brain = await self.company_brain.get()
        now = datetime.now(timezone.utc)
        date_str = now.strftime("%B %d, %Y")
        # Neither technical activity nor company profile defaults establish sales.
        funnel: dict | None = None
        try:
            from core.cloudflare_client import CloudflareClient
            import httpx

            client = CloudflareClient()
            if client.is_configured():
                def _funnel():
                    with httpx.Client(timeout=15.0, headers=client._headers) as http:
                        r = http.get(f"{client.url}/api/v1/billing/funnel")
                        return r.json() if r.status_code == 200 else None

                read = await asyncio.to_thread(_funnel)
                funnel = read if isinstance(read, dict) and read else None
        except Exception as e:
            self.logger.warning("funnel_fetch_failed", error=str(e))
        shipped = brain.shipped_features or []
        bugs = [b for b in (brain.open_bugs or [])
                if (b.get("status", "open") if isinstance(b, dict) else getattr(b, "status", "open")) == "open"]
        blockers = brain.blockers or []
        bug_descs = [(b.get("description", str(b)) if isinstance(b, dict) else getattr(b, "description", str(b))) for b in bugs[:5]] if bugs else []
        blocker_descs = [(b.get("description", str(b)) if isinstance(b, dict) else getattr(b, "description", str(b))) for b in blockers[:5]] if blockers else []

        facts = format_verified_facts(funnel)
        health = operating_snapshot(brain.metrics)
        prompt = f"""Prioritize the next check for the founder on {date_str}.
Current offer: {NAME}
{CONTEXT}
The operational figures below cannot establish agency demand or revenue.
- Shipped: {shipped if shipped else 'None yet'}
- Bugs: {bug_descs if bug_descs else 'None'}
- Blockers: {blocker_descs if blocker_descs else 'None'}
- Metrics: {health}

{facts}

{hard_rules(funnel)}

{review_prompt()}"""
        try:
            choice = await self.call_llm(CEO_SYSTEM_PROMPT, prompt)
        except Exception:
            self.logger.warning("founder_review_choice_unavailable")
            choice = None
        # Never let a generated paragraph or a past work-log title rewrite
        # activity as sales. Keep the original descriptions in the work log.
        return (
            f"## Founder Briefing\n{date_str} · {NAME}\n\n"
            f"### Work log\nFeatures recorded as shipped: {len(shipped)}\n"
            f"Open issues: {len(bugs)} · Blockers: {len(blockers)}\n{health}\n\n"
            f"### Activity snapshot\n{facts}\n\n"
            f"### Next check\n{review_advice(choice, funnel)}"
        )
