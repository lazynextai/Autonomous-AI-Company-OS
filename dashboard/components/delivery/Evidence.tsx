import { FileDown, Laptop, Smartphone, ArrowRight, CheckCircle2, CircleHelp, AlertTriangle } from "lucide-react";
import { Controls, secondary } from "./Forms";
import { Command, date, Detail, words } from "./types";

export function State({ status }: { status: string }) {
  const color = ["accepted", "pass"].includes(status) ? "bg-okBg"
    : ["blocked", "reopened", "revoked"].includes(status) ? "bg-badBg"
    : ["unknown", "expired"].includes(status) ? "bg-warnBg" : "bg-accentBg";
  return <span className={"inline-flex rounded-md px-2 py-1 font-medium text-xs text-fg capitalize " + color}>
    {status === "verified" ? "Review needed" : words(status)}
  </span>;
}

function Cue({ current: t }: { current: Detail }) {
  const role = t.status === "authorized" ? "browser" :
    t.status === "awaiting" || (t.status === "unknown" && t.current.run?.observeAfter && !t.current.run.resolvedBy)
      ? "receive" : t.status === "verified" ? "review" : null;
  return <div className="bg-input p-4 rounded-xl space-y-1.5">
    <h3 className="font-semibold">{t.title}</h3>
    <p className="text-sm opacity-90">{t.next}</p>
    {role && t.current.spec.mode === "pilot" && <div className="pt-2 text-sm">
      <p className="opacity-75 mb-1">For the {role === "review" ? "designated reviewer" : role === "receive" ? "receipt observer" : "approved runner"}</p>
      <code className="block break-all select-all">python -m verification {role} {t.id}</code>
    </div>}
    {role && t.current.spec.mode === "fixture" && <p className="text-xs opacity-80">Use the local fixture runner for this step. Pilot credentials are disabled here.</p>}
    {t.status === "verified" && <p className="text-xs opacity-80">Acceptance requires a separate reviewer credential. The reviewer must confirm the visible text and reply on this version. Do not submit again.</p>}
  </div>;
}

export default function Evidence({ item, command, busy, practiceBuild }: {
  item: Detail; command: Command; busy: boolean; practiceBuild?: string;
}) {
  const { spec, run, firstFailure, repair, lastAccepted, review } = item.current;
  const spent = item.costs;
  return <div className="space-y-5 min-w-0 break-words">
    <div className="flex flex-wrap justify-between items-start gap-3">
      <div>
        <div className="flex items-center flex-wrap gap-2">
          <h2 className="font-semibold text-xl">{item.id}</h2>
          <State status={item.status} />
        </div>
        <p className="mt-1 text-sm opacity-80">Issue {item.task} · Revision {item.revision}</p>
      </div>
      <a className={secondary} href={"/api/delivery?view=export&id=" + item.id} download>
        <FileDown size={16} /> Export JSON
      </a>
    </div>
    <Cue current={item} />
    <section className="space-y-2 text-sm">
      <h3 className="font-semibold text-base">Agreed outcome</h3>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono break-all">{spec.path} · #{spec.form}</span>
        <ArrowRight size={14} aria-hidden />
        <span className="font-mono break-all">{spec.destination}</span>
      </div>
      <p>Reach “{spec.labels.join("” or “")}” by keyboard, press “{spec.button}” and see “{spec.confirmation}”. Find one record per width after {spec.windowSeconds} s.{spec.mode === "pilot" && " Confirm each saved test address matches the one entered."}</p>
      <p>Only 390 and 1280 px allow submissions. Extra display samples reuse the same page. Phone hardware, email delivery and later changes need separate checks.</p>
      <p className="opacity-75">Reviewer {spec.reviewer} · {item.attempts} of {item.maxRuns} runs · Delete by {date(item.retainUntil)}</p>
    </section>
    {run && <section className="space-y-3 text-sm">
      <h3 className="text-base font-semibold">Release {run.release}</h3>
      <p className="opacity-80">Permission {run.permission} · Expires {date(run.expiresAt)}</p>
      {run.probes.length > 0 && <div className="grid sm:grid-cols-2 gap-3">
        {run.probes.map((p, i) => {
          const device = p.width === 390 ? <Smartphone size={17} /> : <Laptop size={18} />;
          const result = item.checks[i]?.result ?? "unobserved";
          const pending = ["running", "awaiting"].includes(item.status);
          const unknown = pending || (!p.receipt?.available && result !== "retry_conflict") || ["unobserved", "unavailable", "outside_scope",
            "receipt_unknown", "version_mismatch", "visibility_unknown", "contrast_unknown", "layout_review", "unsupported_form"].includes(result);
          const Icon = result === "pass" ? CheckCircle2 : unknown ? CircleHelp : AlertTriangle;
          return <div className="p-3.5 rounded-xl border border-border flex flex-col gap-3" key={p.width}>
            <h4 className="flex items-center gap-2 font-semibold">{device} {p.width} px</h4>
            <div className="space-y-1">
              <p>Browser · {p.browser ? words(p.browser.signal) : "Pending"}</p>
              {p.browser?.reviewWidth && <p>Check {p.browser.reviewWidth} px by hand. Display sample only.</p>}
              {p.browser?.stableMs && p.browser?.displayWidths && <>
                <p>Reply stayed visible for {p.browser.stableMs / 1000} s</p>
                <p>Display only · {p.browser.displayWidths.join(", ")} px</p>
              </>}
              <p>Inbox · {result === "retry_conflict" ? "Conflicting retry" : p.receipt?.available ? p.receipt.matches + " matched, " + p.receipt.other + " other" :
                p.receipt ? "Unknown" : "Pending"}</p>
              {spec.mode === "pilot" && <p>Test address · {!p.receipt ? "Pending" :
                p.receipt.mapping === "matched" ? "Matched" :
                p.receipt.mapping === "different" ? "Different" : "Unverified"}</p>}
            </div>
            <p className="font-medium flex gap-2 items-center mt-auto"><Icon size={16} aria-hidden />
              {pending ? "Waiting for evidence" : words(result)}</p>
          </div>;
        })}
      </div>}
      {run.observeAfter && <p className="opacity-80">Check inbox after {date(run.observeAfter)} · Observed {date(run.observedAt)}</p>}
      {run.tool && <p className="opacity-80">{run.tool.browser} · Runner {run.tool.runner}</p>}
      {run.tool?.runner.startsWith("1.") && ["1.0.0", "1.1.0"].includes(run.tool.runner) &&
        <p>Earlier check. Arrange a fresh review before relying on the display or confirmation.</p>}
      {firstFailure && <p>First failure · {firstFailure.release} · {words(firstFailure.reason)}</p>}
      {repair && <p>Draft {repair.reference} for {repair.release}</p>}
      {run.resolvedBy && <p>Reconciliation · {run.resolvedBy}</p>}
      {lastAccepted && <p>Last acceptance · {lastAccepted.release} · {lastAccepted.reference} · {date(lastAccepted.at)}</p>}
      {review?.visualReview && <p>Reviewer confirmed the visible form and reply · {date(review.at)}</p>}
      {review && !review.accepted && <p>Reviewer follow-up · {review.reference} · {date(review.at)}</p>}
      <p>Recorded effort · {spent.humanMinutes} min · USD {(spent.directCents / 100).toFixed(2)} other direct costs across {spent.recordedRuns} of {item.attempts} runs</p>
    </section>}
    <Controls current={item} command={command} busy={busy} practiceBuild={practiceBuild} />
    <details className="border-t border-border pt-4">
      <summary className="cursor-pointer text-sm font-semibold">History and evidence digest ({item.events.length})</summary>
      <ol className="mt-3 space-y-2 text-sm">
        {item.events.slice().reverse().map(e => <li key={e.revision} className="border-l-2 border-border pl-3">
          <div className="font-semibold">{e.revision}. {words(e.action)} · {e.actor}</div>
          <div className="text-xs opacity-80">{date(e.at)}</div>
        </li>)}
      </ol>
      <p className="mt-3 text-xs opacity-80">Save this digest separately to compare with the exported chain.</p>
      <code className="block mt-2 text-xs break-all select-all">{item.digest}</code>
    </details>
  </div>;
}
