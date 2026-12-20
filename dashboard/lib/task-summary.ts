// Aggregate in storage. Never read descriptions, task results or an unbounded task log.
export const activitySql = `SELECT 'day' AS series, day AS label, volume AS value FROM (
  SELECT substr(created_at,1,10) AS day, COUNT(*) AS volume FROM task_log
  WHERE created_at IS NOT NULL GROUP BY day ORDER BY day DESC LIMIT 14
)
UNION ALL SELECT 'status', bucket, total FROM (
  SELECT CASE WHEN status IN ('completed','pending','in_progress','failed','escalated')
    THEN status ELSE 'other' END AS bucket, COUNT(*) AS total FROM task_log GROUP BY bucket
)
UNION ALL SELECT 'score', CAST(rank AS TEXT), points FROM (
  SELECT row_number() OVER (ORDER BY created_at DESC, task_id DESC) AS rank, performance_score AS points
  FROM task_log WHERE performance_score IS NOT NULL ORDER BY created_at DESC, task_id DESC LIMIT 30
)`;

export type Row = {series: string; label: string; value: number};
export const colors = {
  completed: "var(--ok)", in_progress: "var(--accentSoft)", pending: "var(--warn)",
  failed: "var(--bad)", escalated: "#A78BFA", other: "var(--muted)",
};

export function summarizeTasks(rows: Row[]) {
  const days = rows.filter(r => r.series === "day" && /^\d{4}-\d{2}-\d{2}$/.test(r.label))
    .sort((a, b) => a.label.localeCompare(b.label))
    .map(r => ({ day: r.label.slice(5), date: r.label, count: r.value }));
  const statuses = Object.entries(colors).flatMap(([key, fill]) => {
    const value = rows.find(r => r.series === "status" && r.label === key)?.value ?? 0;
    return value > 0 ? [{ name: key.replace("_", " "), value, fill }] : [];
  });
  const scores = rows.filter(r => r.series === "score" && Number.isFinite(r.value))
    .sort((a, b) => Number(b.label) - Number(a.label)).map((r, i) => ({ i: i+1, score: Math.round(r.value) }));
  return { days, statuses, scores };
}
