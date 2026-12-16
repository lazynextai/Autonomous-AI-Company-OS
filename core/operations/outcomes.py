"""Route externally observable outcomes away from the fleet's file writer.

This is conservative request triage, not an authorization mechanism. A plan,
approval string or logged file can never grant access to a provider.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

from core.messaging.schemas import TaskMessage

RULES = json.loads(
    Path(__file__).with_name("outcome_rules.json").read_text(encoding="utf-8")
)
PATTERNS = [(re.compile(r["pattern"], re.IGNORECASE), r["kind"]) for r in RULES]
REASONS = {r["kind"]: r["description"] for r in RULES}


def outcome_kind(description: str):
    text = " ".join(description.split())[:1024]
    text = re.sub(r"^(?:please |can you |could you )+", "", text, flags=re.IGNORECASE)
    return next((kind for pattern, kind in PATTERNS if pattern.search(text)), None)


def review_needed(task: TaskMessage) -> str | None:
    # A structured request may impose a stricter review. It cannot waive review.
    requested = task.context.get("required_outcome")
    if requested is not None:
        if not isinstance(requested, str) or requested not in {
            *REASONS,
            "analysis",
            "artifact",
            "draft",
        }:
            return "deferred:review_required:unknown. Clarify the required outcome with the owner."
        if requested in REASONS:
            return f"deferred:review_required:{requested}. {REASONS[requested]}"
    for text in (task.description, *task.acceptance_criteria):
        kind = outcome_kind(text)
        if kind:
            return f"deferred:review_required:{kind}. {REASONS[kind]}"
    return None
