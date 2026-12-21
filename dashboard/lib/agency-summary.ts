// Small local summary only. Never import a fieldbook, handover, receipt or contact.
const counts = [
  "qualified", "costly", "permissions", "budgets", "collected", "accepted",
  "renewed", "returnedUnaided", "cases", "agencies", "planned", "checked", "held", "criticalMisses",
] as const;
const ratios = ["leastSaved", "margin", "topShare", "lowerPriceMargin"] as const;
const comparison = ["open", "stop", "tie", "fragile", "review"] as const;
export const maxSummaryBytes = 2048;
const extraCounts = [
  "wrongPasses", "incompleteAttempts", "setupFailures", "unpricedAttempts",
  "measuredBuyers", "mutualValue", "repeatNeeds", "introductions",
] as const;
const costs = ["currentCost", "scriptCost", "agentCost", "ourCost"] as const;
const dollars = ["receipts", "operating", "afterTax", "extraMinutes"] as const;
const margins = ["grossFraction", "operatingFraction", "netFraction"] as const;
type Extended = {format: "lazynext-agency-summary/2"; minutesToFirstIssue: number | null}
  & Record<typeof extraCounts[number],number>
  & Record<typeof costs[number] | typeof dollars[number] | typeof margins[number], number | null>;
export type AgencySummary = (Extended | {format: "lazynext-agency-summary/1"}) & {
  purpose: "training" | "field";
  asOf: string;
  comparison: typeof comparison[number];
  afterExit: number | null;
} & Record<typeof counts[number], number> & Record<typeof ratios[number], number | null>;

const keys = ["format", "purpose", "asOf", "comparison", ...counts, ...ratios, "afterExit"].sort();
const v2Keys = [...keys,...extraCounts, ...costs,...dollars,...margins,"minutesToFirstIssue"].sort();
const numeric = (value:number|null) => value !== null && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;
const count = (value:number) => Number.isSafeInteger(value) && value >= 0;
function consistent(d: AgencySummary & Extended) {
  if (!extraCounts.every(k=>count(d[k])) || d.wrongPasses < d.criticalMisses ||
      (d.wrongPasses && d.comparison !== "stop") ||
      d.incompleteAttempts > d.unpricedAttempts ||
      d.accepted < Math.max(d.measuredBuyers,d.repeatNeeds,d.introductions) || d.mutualValue > d.measuredBuyers ||
      ![...costs,"minutesToFirstIssue" as const].every(k=>d[k] === null || numeric(d[k]) && d[k] >= 0)) return false;
  if (["review","fragile","tie"].includes(d.comparison) &&
      (d.unpricedAttempts || costs.some(k=>d[k] === null))) return false;
  if (d.receipts === null) return [...dollars,...margins].every(k=>d[k] === null);
  if (!dollars.every(k=>numeric(d[k])) || d.receipts < 0 || !count(d.extraMinutes!) ||
      d.afterTax! > d.operating! || d.operating! > d.receipts) return false;
  if (!d.receipts) return margins.every(k=>d[k] === null);
  // Dollar totals round to cents. Rates from the unrounded ledger use six decimal places.
  const close = (amount:number,ratio:number) =>
    Math.abs(amount - d.receipts! * ratio) <= .0051 + d.receipts! * .00000051;
  return margins.every(k=>numeric(d[k]) && d[k]! <= 1) &&
    d.grossFraction! >= d.operatingFraction! && d.operatingFraction! >= d.netFraction! &&
    close(d.operating!, d.operatingFraction!) && close(d.afterTax!, d.netFraction!);
}
export function readAgencySummary(raw: string): AgencySummary | null {
  try {
    if (!raw || new TextEncoder().encode(raw).length > maxSummaryBytes) return null;
    const d = JSON.parse(raw) as AgencySummary;
    if (typeof d !== "object" || !d || Array.isArray(d) ||
        (d.format !== "lazynext-agency-summary/1" && d.format !== "lazynext-agency-summary/2")) return null;
    const allowed = d.format === "lazynext-agency-summary/2" ? v2Keys : keys;
    // The export is flat, with literal ASCII field names. Reject shadow fields
    // before a duplicate key could silently overwrite a stop or a loss.
    if (raw.includes("\\") || raw.split(":").length !== allowed.length + 1 ||
        Object.keys(d).length !== allowed.length || Object.keys(d).sort().some((k,i)=>k !== allowed[i]) ||
        (d.purpose !== "training" && d.purpose !== "field") ||
        typeof d.asOf !== "string" || !/^\d{4}-\d\d-\d\d$/.test(d.asOf) ||
        new Date(d.asOf).toISOString().slice(0, 10) !== d.asOf ||
        !comparison.includes(d.comparison) ||
        (d.format === "lazynext-agency-summary/2" && !consistent(d)) ||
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
