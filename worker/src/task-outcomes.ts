/**
 * Share the exact request routing table with the local fleet. This can only
 * defer a task. Destination and action permissions remain separate.
 */
import rules from "../../core/operations/outcome_rules.json";

const patterns = rules.map(r => ({ ...r, expression: new RegExp(r.pattern, "i") }));
export function requiredOutcome(description: string) {
  const text = description.trim().replace(/\s+/g, " ").slice(0, 1024)
    .replace(/^(?:please |can you |could you )+/i, "");
  return patterns.find(r => r.expression.test(text)) ?? null;
}

export async function deferExternalOutcome(db: D1Database, task: { id: string; description: string }) {
  const policy = requiredOutcome(task.description);
  if (!policy) return null;
  const reason = "deferred:review_required:" + policy.kind + ". " + policy.description;
  const result = await db.prepare(
    "UPDATE task_log SET status='escalated', result=?, completed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') " +
    "WHERE id=? AND status='pending' AND description=?"
  ).bind(reason, task.id, task.description).run();
  return { state: result.meta.changes ? "awaiting_review" : "changed", outcome: policy.kind };
}

// Apply before the cloud writer can commit a draft containing unfinished copy.
export function hasUnfilledSlot(text: string) {
  return /\[(?:Insert\b[^\]\n]{0,80}|TODO\b[^\]\n]{0,40}|Your\b[^\]\n]{0,60}\bhere|CTA(?:\s+button)?|Social media links|Forum link)\]/i.test(text);
}
