// Small local summary only. Never import a fieldbook, handover, receipt or contact.
const counts = [
  "qualified", "costly", "permissions", "budgets", "collected", "accepted",
  "renewed", "returnedUnaided", "cases", "agencies", "planned", "checked", "held", "criticalMisses",
] as const;
const ratios = ["leastSaved", "margin", "topShare", "lowerPriceMargin"] as const;
const comparison = ["open", "stop", "tie", "fragile", "review"] as const;
export const maxSummaryBytes = 2048;
export type AgencySummary = {
  format: "lazynext-agency-summary/1";
  purpose: "training" | "field";
  asOf: string;
  comparison: typeof comparison[number];
  afterExit: number | null;
} & Record<typeof counts[number], number> & Record<typeof ratios[number], number | null>;

const keys = ["format", "purpose", "asOf", "comparison", ...counts, ...ratios, "afterExit"].sort();
export function readAgencySummary(raw: string): AgencySummary | null {
  try {
    if (!raw || new TextEncoder().encode(raw).length > maxSummaryBytes) return null;
    const d = JSON.parse(raw) as AgencySummary;
    if (typeof d !== "object" || !d || Array.isArray(d) ||
        d.format !== "lazynext-agency-summary/1" ||
        (d.purpose !== "training" && d.purpose !== "field") ||
        typeof d.asOf !== "string" || !/^\d{4}-\d\d-\d\d$/.test(d.asOf) ||
        new Date(d.asOf).toISOString().slice(0, 10) !== d.asOf ||
        !comparison.includes(d.comparison) ||
        Object.keys(d).sort().some((k, i) => k !== keys[i]) || Object.keys(d).length !== keys.length ||
        !counts.every(k => Number.isSafeInteger(d[k]) && d[k] >= 0) ||
        !ratios.every(k => d[k] === null || (typeof d[k] === "number" && Number.isFinite(d[k]) && d[k] <= 1)) ||
        (d.topShare !== null && d.topShare <= 0) ||
        (d.afterExit !== null && (!Number.isFinite(d.afterExit) || Math.abs(d.afterExit) > Number.MAX_SAFE_INTEGER)) ||
        (d.topShare === null) !== (d.afterExit === null) ||
        (d.topShare === null) !== (d.lowerPriceMargin === null)) return null;
    const enough = d.cases >= 30 && d.agencies >= 3;
    if (d.cases < d.agencies || (d.cases === 0) !== (d.agencies === 0) ||
        d.planned !== (enough ? d.agencies : 0) || d.held > d.checked || d.checked > d.planned ||
        (d.leastSaved === null) !== (!d.planned || d.checked !== d.planned) ||
        d.qualified < Math.max(d.costly, d.permissions, d.budgets) ||
        d.permissions < d.collected || d.collected < d.accepted || d.accepted < d.renewed ||
        (d.criticalMisses && d.comparison !== "stop") ||
        (["review", "tie", "fragile"].includes(d.comparison) && (!enough || d.purpose !== "field")) ||
        (d.comparison === "review" && (d.held !== d.planned || (d.leastSaved ?? 0) < 0.30))) return null;
    return d;
  } catch {
    return null;
  }
}
