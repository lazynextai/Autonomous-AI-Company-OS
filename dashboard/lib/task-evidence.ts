/** Plain display of a restricted escalation code. This never confers authority. */
export function reviewInfo(task: { result?: string | null; status: string }) {
  if (task.status !== "escalated" || typeof task.result !== "string") return null;
  const match = /^deferred:review_required:([a-z_]+)\. (.{1,380})$/.exec(task.result);
  if (!match) return null;
  const titles: Record<string,string> = {
    external_communication: "Delivery evidence required",
    publication: "Release evidence required",
    measurement: "Measured result required",
    journey: "Form verification required",
    owner_decision: "Owner decision required",
    unknown: "Clarify the requested outcome",
  };
  return {
    title: Object.hasOwn(titles, match[1]) ? titles[match[1]] : titles.unknown,
    reason: match[2],
    journey: match[1] === "journey",
  };
}
