"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { FileUp, ShieldCheck, X } from "lucide-react";
import { Card } from "@/components/ui";
import { maxSummaryBytes, readAgencySummary, type AgencySummary } from "@/lib/agency-summary";

const example: AgencySummary = {
  format: "lazynext-agency-summary/2", purpose: "training", asOf: "2026-12-01",
  qualified: 20, costly: 8, permissions: 5, budgets: 3, collected: 3, accepted: 3,
  renewed: 2, returnedUnaided: 1, cases: 30, agencies: 3, planned: 3, checked: 3, held: 1,
  criticalMisses: 0, leastSaved: 0.20, margin: 0.76, topShare: 0.6,
  afterExit: 80, lowerPriceMargin: 0.70, comparison: "open",
  wrongPasses: 0, incompleteAttempts: 2, unpricedAttempts: 2, setupFailures: 1,
  minutesToFirstIssue: 3, currentCost: 403, scriptCost: 235, agentCost: 315, ourCost: 203,
  measuredBuyers: 2, mutualValue: 1, repeatNeeds: 2, introductions: 1,
  receipts: 1350, operating: 270, afterTax: 202.5, grossFraction: 0.8, operatingFraction: 0.2,
  netFraction: 0.15, extraMinutes: 40,
};

const guidance = {
  stop: "Stop and examine the safety, approval, permission or cost issue before any further testing.",
  open: "Check missing evidence and results against the study rules. The comparison is still open.",
  tie: "A simpler method may be enough. The study did not show a clear gain over both alternatives.",
  fragile: "Review the results agency by agency. The advantage did not hold up in every comparison.",
  review: "The comparison is ready for independent review. It cannot establish long-term demand or authorize a release.",
};
const pct = (v: number | null) => v === null ? "Unknown" : v.toLocaleString("en-US", { style: "percent", maximumFractionDigits: 1 });
const usd = (v: number | null) => v === null ? "Unknown" : v.toLocaleString("en-US", { style: "currency", currency: "USD" });
const secondary = "inline-flex items-center justify-center gap-2 px-3 py-2.5 border border-border rounded-lg text-sm text-fg hover:bg-cardHover font-medium";

function Group({ name, facts }: { name: string; facts: [string, string | number][] }) {
  return <section className="min-w-0">
    <h3 className="text-sm font-semibold mb-3">{name}</h3>
    <dl className="space-y-2">
      {facts.map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-x-3 gap-y-1 border-t border-border pt-2 text-sm">
        <dt className="text-muted">{label}</dt><dd className="font-semibold tabular-nums break-all">{value}</dd>
      </div>)}
    </dl>
  </section>;
}

function CostReview({ d }: { d: AgencySummary }) {
  if (d.format === "lazynext-agency-summary/1") return (
    <p className="rounded-lg border border-border p-4 text-sm">Older summary. Recheck the original study before using the results. It lacks the full costs and the check for every incorrect approval.</p>
  );
  const month = new Date(d.asOf + "T00:00:00Z");
  month.setUTCDate(0);
  const label = month.toLocaleDateString("en-US", { month:"long", year:"numeric",timeZone:"UTC" });
  return <div className="space-y-5">
    <section className="rounded-xl bg-input p-4">
      <h3 className="font-semibold">What remained in {label}?</h3>
      {d.receipts === null ?
        <p className="text-sm mt-2">Unknown. Reconcile the last full month of work, sales, overhead and taxes in the private workbook.</p> :
        <>
          <dl className="mt-4 grid sm:grid-cols-3 gap-4">
            {[
              ["Receipts after refunds", usd(d.receipts), "After delivery costs · " + pct(d.grossFraction)],
              ["Before tax",usd(d.operating),"Operating margin · " + pct(d.operatingFraction)],
              ["After tax",usd(d.afterTax),"Net margin · " + pct(d.netFraction)],
            ].map(([name,price,detail]) => <div key={name} className="min-w-0">
              <dt className="text-sm text-muted">{name}</dt>
              <dd className="font-semibold text-xl tabular-nums break-all">{price}</dd>
              <dd className="text-xs text-muted">{detail}</dd>
            </div>)}
          </dl>
          <p className="text-sm mt-4">{d.extraMinutes ?
            "Recorded work exceeded the available time by " + d.extraMinutes + " minutes. Include this work before offering more reviews." :
            "The recorded work fit the available hours."} {d.purpose === "training" ? "All figures are invented." : "Check the records behind this estimate."}</p>
        </>}
    </section>
    <div className="grid gap-7 lg:grid-cols-2">
      <div>
        <Group name="First attempts including labor" facts={[
          ["Agency process",usd(d.currentCost)],["Maintained script",usd(d.scriptCost)],
          ["General AI",usd(d.agentCost)],["Lazynext",usd(d.ourCost)],
        ]}/>
        <p className="text-xs text-muted mt-2">Totals use the same cases. Missing costs stay unknown.</p>
      </div>
      <Group name="Every attempt including repeats" facts={[
        ["Wrong approvals",d.wrongPasses],["Failed setups",d.setupFailures],
        ["Missing attempts",d.incompleteAttempts],["Attempts missing full costs",d.unpricedAttempts],
        ["Lazynext median time to find an issue",d.minutesToFirstIssue === null ? "Unknown" : d.minutesToFirstIssue + " min"],
      ]}/>
    </div>
    <div className="grid gap-7 lg:grid-cols-2">
      <Group name="Reasons to return" facts={[
        ["Buyers with a value check",d.measuredBuyers + " of " + d.accepted],
        ["Both price targets met",d.mutualValue + " of " + d.measuredBuyers],
        ["Evidence of repeat needs",d.repeatNeeds],["Introductions leading to paid work",d.introductions],
      ]}/>
      <p className="text-sm text-muted">The buyer’s target is to keep at least 20% of the measured benefit after paying. Our target is to keep 81% of the price after delivery costs. Check both for the same completed first purchase. A repeat need alone cannot establish renewal.</p>
    </div>
  </div>;
}

function Results({ d }: { d: AgencySummary }) {
  const practice = d.purpose === "training";
  const progress: [string, number, number][] = [
    ["Qualified interviews", d.qualified, 20],
    ["Recent costly problems", d.costly, 8],
    ["Replay permissions", d.permissions, 5],
    ["Budget discussions held", d.budgets, 3],
    ["Full $450 payments", d.collected, 3],
    ["Accepted and cleaned up", d.accepted, 3],
    ["Returned and paid again", d.renewed, 2],
  ];
  return <div className="space-y-5 mt-6">
    <p className="rounded-lg bg-accentBg text-accentSoft text-sm px-4 py-3" role="status">
      <strong>{practice ? "Practice only · Invented results" : "Study entries · Verify privately"}</strong>
      {" · "}{d.asOf}. {practice ? "No field or sales evidence." : "Counts reflect this file only. An entry cannot prove a payment, permission or approval."}
    </p>
    <div className="grid gap-7 lg:grid-cols-2">
      <section>
        <h3 className="text-sm font-semibold mb-1">Independent agencies</h3>
        <p className="text-xs text-muted mb-4">Recorded counts against separate study goals</p>
        <ul className="space-y-3">
          {progress.map(([label, count, goal]) => <li key={label}>
            <div className="flex flex-wrap items-center justify-between text-sm gap-1 mb-1">
              <span>{label}</span><span className="tabular-nums font-medium">{count} <span className="text-muted">/ {goal}</span></span>
            </div>
            <div className="h-1.5 rounded-full bg-border overflow-hidden" aria-hidden="true">
              <div className="h-full bg-accentSoft" style={{width: Math.min(100, 100 * count / goal) + "%"}} />
            </div>
          </li>)}
        </ul>
        <p className="text-sm text-muted mt-4">Returned without help in the separate use study <strong className="text-fg">{d.returnedUnaided}</strong>. A return alone does not prove a sale.</p>
      </section>
      <div className="space-y-6">
        <Group name="Would the result hold across agencies?" facts={[
          ["Past changes / agencies", d.cases + " / " + d.agencies],
          ["Critical misses across all methods", d.criticalMisses],
          ["Checks held up after removing one agency", d.planned ? d.held + " of " + d.planned : "Unknown"],
          ["Lowest time saving", pct(d.leastSaved)],
        ]} />
        <Group name="What if the price comes under pressure?" facts={[
          ["Recurring margin across recorded months", pct(d.margin)],
          ["Largest share of payments this month", pct(d.topShare)],
          ["After direct costs if that buyer leaves", usd(d.afterExit)],
          ["This month’s margin at a 20% lower price", pct(d.lowerPriceMargin)],
        ]} />
        <p className="text-xs text-muted">Two separate examples keep delivery costs fixed for qualifying buyers. Excludes acquisition and overhead. Missing observations stay unknown.</p>
      </div>
    </div>
    <CostReview d={d} />
    <div className="p-4 bg-input text-sm rounded-lg leading-relaxed"><strong>What to check next</strong>
      <p className="mt-1">{guidance[d.format === "lazynext-agency-summary/1" && d.comparison !== "stop" ? "open" : d.comparison]}</p>
      {d.planned > 0 && <p className="mt-1">We could compare {d.checked} of {d.planned} groups with the agency’s own process. Each leaves out a different agency. Aim to save 30% of total time in every group without losing accuracy or increasing rework.</p>}
    </div>
  </div>;
}

export default function AgencyEvidence() {
  const opener = useRef<HTMLButtonElement>(null);
  const choose = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const [summary, setSummary] = useState<AgencySummary | null>(null);
  const [error, setError] = useState(false);
  function replace(d: AgencySummary | null, failed = false) {
    generation.current += 1;
    setSummary(d);
    setError(failed);
  }
  async function read(file: File) {
    replace(null);
    const id = generation.current;
    let d = null;
    try {
      if (file.size > 0 && file.size <= maxSummaryBytes) d = readAgencySummary(await file.text());
    } catch { /* Keep the name, content and error out of logs and UI. */ }
    if (id === generation.current) replace(d, !d);
  }
  return <Card>
    <section aria-labelledby="study-title">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-accentSoft font-semibold mb-2"><ShieldCheck size={15} aria-hidden /> Private study</div>
          <h2 id="study-title" className="text-xl font-semibold">Will agencies come back?</h2>
        </div>
        <Link href="/workspace" className="text-sm text-accentSoft underline underline-offset-4">Prepare a review</Link>
      </div>
      <p className="text-sm text-muted mt-2 max-w-2xl">Open the small summary from the founder study. This page keeps those numbers in this tab. It never uploads the file or changes access, payments or customer records.</p>
      <div className="flex flex-wrap gap-2 mt-5">
        <input ref={choose} type="file" accept="application/json,.json" hidden aria-label="Choose agency summary" onChange={e => {
          const file = e.target.files?.[0]; e.target.value = ""; if (file) void read(file);
        }} />
        <button ref={opener} type="button" className="inline-flex gap-2 items-center justify-center bg-accent rounded-lg px-4 py-2.5 text-sm font-semibold text-white" onClick={() => choose.current?.click()}>
          <FileUp size={16} aria-hidden /> Open summary
        </button>
        <button type="button" className={secondary} onClick={() => replace(example)}>Try invented numbers</button>
        {(summary || error) && <button type="button" className={secondary} onClick={() => {replace(null); opener.current?.focus();}}>
          <X size={16} aria-hidden /> Clear
        </button>}
      </div>
      {error ? <p role="alert" className="mt-4 text-sm">Couldn’t read this summary. Choose the small Agency-summary.json file from the study. Leave private workbooks and handovers closed.</p> :
        summary ? <Results d={summary} /> :
          <p className="text-sm mt-4 text-muted" role="status">No summary open. Missing information stays unknown.</p>}
    </section>
  </Card>;
}
