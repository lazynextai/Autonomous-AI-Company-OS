import { FormEvent, ReactNode, useState } from "react";
import { ChevronDown, LockKeyhole, ShieldOff } from "lucide-react";
import { Command, Detail, Scope } from "./types";

const field = "w-full border border-border rounded-lg bg-input text-fg focus:outline focus:outline-2 focus:outline-accentSoft px-3 py-2.5 text-sm";
export const primary = "bg-[#075cd6] hover:bg-[#064caf] text-white font-semibold rounded-lg inline-flex justify-center items-center gap-2 px-4 py-2.5 text-sm disabled:opacity-60";
export const secondary = "rounded-lg inline-flex items-center justify-center gap-2 border border-border bg-card hover:bg-cardHover text-fg px-3 py-2 text-sm font-semibold disabled:opacity-60";
const grid = "grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3";
const idPattern = "[a-zA-Z0-9][a-zA-Z0-9_\\-]{0,62}";
const read = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
type Edit = { command: Command; busy: boolean };

function Field({ name, title, hint, example, value, min, max, label }: {
  name: string; title: string; hint?: string; example?: string; value?: string | number;
  min?: number; max?: number; label?: boolean;
}) {
  return <label className="block text-sm font-medium space-y-1.5 min-w-0">
    <span>{title}</span>
    <input className={field} name={name} type={min !== undefined ? "number" : "text"}
      placeholder={example} defaultValue={value} pattern={min === undefined && !label ? idPattern : undefined}
      maxLength={label ? 250 : 63} min={min} max={max} required autoComplete="off" />
    {hint && <span className="block text-xs font-normal opacity-80">{hint}</span>}
  </label>;
}

function Confirm({ children, name = "confirmed" }: { children: ReactNode; name?: string }) {
  return <label className="flex items-start gap-2.5 text-sm leading-relaxed">
    <input className="mt-1 size-4 shrink-0 accent-[#075cd6]" type="checkbox" name={name} required />
    <span>{children}</span>
  </label>;
}

export function Proposal({ scope, command, busy, close, linked }: Edit & {
  scope: Scope; close: () => void; linked?: { job: string; check: string };
}) {
  const example = scope.mode === "fixture" && linked;
  function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const data = {
      task: read(f, "task"), kind: read(f, "kind"), path: read(f, "path"), form: read(f, "form"),
      labels: read(f, "labels").split("|").map(s => s.trim()), button: read(f, "button"),
      confirmation: read(f, "confirmation"), reviewer: scope.reviewer,
      maxRuns: Number(f.get("maxRuns")), retainDays: Number(f.get("retainDays")),
    };
    void command(read(f, "id"), 0, "propose", data);
  }

  return <form onSubmit={propose} className="space-y-5">
    <div>
      <p className="text-xs font-semibold uppercase tracking-widest text-accentSoft mb-2">New check</p>
      <h2 className="text-xl font-semibold">Agree on the outcome</h2>
      <p className="text-sm opacity-80 mt-2">Use identifiers and public interface labels only. This saves a proposal. A separate approval is needed to submit a test.</p>
    </div>
    <fieldset className="space-y-4" disabled={busy}>
      <div className={grid}>
        <Field name="id" title="Check ID" example="check-41" value={example ? example.check : undefined} />
        <Field name="task" title="Source issue ID" example="WEB-41" value={example ? example.job : undefined} />
        <label className="block text-sm font-medium space-y-1.5">
          <span>Journey</span>
          <select className={field} name="kind">
            <option value="newsletter">Newsletter signup</option>
            <option value="inquiry">Inquiry request</option>
            <option value="booking">Booking request</option>
            <option value="support">Support request</option>
          </select>
          <span className="block text-xs font-normal opacity-80">One email field and a test inbox only.</span>
        </label>
        <Field name="path" title="Preview path" example="/landing" value={example ? "/landing" : undefined} hint="Path only, without query parameters" label />
        <Field name="form" title="Form ID" example="newsletter" value={example ? "newsletter" : undefined} />
        <Field name="labels" title="Approved field names" example="Email | Work email" value={example ? "Email" : undefined} hint="Separate up to three exact labels with |" label />
        <Field name="button" title="Submit button name" example="Subscribe" value={example ? "Subscribe" : undefined} label />
        <Field name="confirmation" title="Visible status message" example="Subscribed" value={example ? "Subscribed" : undefined} label />
        <Field name="maxRuns" title="Maximum runs" value={example ? 1 : 2} min={1} max={scope.mode === "pilot" ? 2 : 30} hint="One run can submit once per width. Rechecking counts as another review." />
        <Field name="retainDays" title="Retention in days" value={example ? 1 : 30} min={1} max={90} hint="Starts as soon as you save this proposal." />
      </div>
      <div className="rounded-lg bg-input p-4 text-sm space-y-1 break-words">
        <p className="font-semibold flex items-center gap-2"><LockKeyhole size={15} /> Fixed for this check</p>
        <p>{scope.origin} → {scope.destination}</p>
        <p>Reviewer {scope.reviewer} · 390 and 1280 px · {scope.windowSeconds} s observation window</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button className={primary}>Save proposal</button>
        <button type="button" className={secondary} onClick={close}>Cancel</button>
      </div>
    </fieldset>
  </form>;
}

export function Controls({ current: item, command, busy, practiceBuild }: Edit & { current: Detail; practiceBuild?: string }) {
  const linked = item.current.spec.mode === "fixture" && !item.attempts && practiceBuild;
  const { run, costRun } = item.current;
  const [confirm, setConfirm] = useState("");
  const active = ["running", "awaiting"].includes(item.status);
  const canRecord = !!run?.startedAt && run.id !== costRun && !active;
  const canAuthorize = !active && !canRecord && !item.reconcile && item.attempts < item.maxRuns &&
    !["verified", "authorized", "revoked"].includes(item.status);
  function send(action: string, convert: (f: FormData) => Record<string, unknown>) {
    return (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      void command(item.id, item.revision, action, convert(new FormData(event.currentTarget)));
    };
  }

  if (item.status === "revoked") return <details className="rounded-xl border border-border p-4">
    <summary className="text-sm font-semibold cursor-pointer">Permanently erase this check</summary>
    <form className="space-y-3 mt-3" onSubmit={send("erase", () => ({ confirm }))}>
      <p className="text-sm">This deletes the active evidence and history. Remove independent copies and destination records under the retention agreement.</p>
      <label className="block text-sm">Type <strong>{item.id}</strong> to confirm
        <input className={field + " mt-1"} required autoComplete="off" value={confirm} onChange={e => setConfirm(e.target.value)} />
      </label>
      <button className={primary + " !bg-[#b42318]"} disabled={busy || confirm !== item.id}>Erase permanently</button>
    </form>
  </details>;

  return <fieldset className="space-y-4 min-w-0" disabled={busy}>
    {!item.compatible && <p role="alert">Pilot settings changed. Revoke this check and create a new scope.</p>}
    {item.compatible && canRecord && <form className="space-y-3" onSubmit={send("cost", f => ({
      humanMinutes: Number(f.get("humanMinutes")), directCents: Number(f.get("directCents")), run: run.id,
    }))}>
      <h3 className="font-semibold">Record effort for {run.release}</h3>
      <p className="text-sm opacity-80">Include investigation, repair and review time. Enter the final totals once before the next release.</p>
      <div className={grid}>
        <Field title="Human minutes" name="humanMinutes" min={0} max={10080} />
        <Field title="Other direct costs in US cents" name="directCents" min={0} max={10000000} />
      </div>
      <button className={secondary}>Record costs</button>
    </form>}
    {item.compatible && item.reconcile && <form className="bg-input rounded-xl p-4 space-y-3"
      onSubmit={send("reconcile", f => ({ reference: read(f, "reference"), confirmed: f.has("confirmed") }))}>
      <h3 className="font-semibold">Resolve the prior submission</h3>
      <p className="text-sm opacity-80">If only the inbox was unavailable, rerun the observer first. Closing this investigation prevents further observations on this run.</p>
      <Field title="Investigation reference" name="reference" example="QA-32" />
      <Confirm>I checked the original traces, accounted for any side effects and confirmed another test is safe.</Confirm>
      <button className={secondary}>Record reconciliation</button>
    </form>}
    {item.compatible && ["blocked", "reopened"].includes(item.status) && <form className="space-y-2"
      onSubmit={send("repair", f => ({ reference: read(f, "reference") }))}>
      <Field title="Draft repair reference" hint="This only attaches a reference. The release owner chooses what ships." name="reference" example="PR-42" />
      <button className={secondary}>Attach draft</button>
    </form>}
    {item.compatible && canAuthorize && <form className="space-y-3" onSubmit={send("authorize", f => ({
      permission: read(f, "permission"), release: read(f, "release"), minutes: Number(f.get("minutes")),
      sandboxConfirmed: f.has("confirmed"),
      ...(item.current.spec.mode === "pilot" ? { readiness: {
        planDigest: read(f, "planDigest"), owner: read(f, "owner"), incidentOwner: read(f, "incidentOwner"),
        safetyRef: read(f, "safetyRef"), erasureRef: read(f, "erasureRef"),
        clearance: f.has("clearance"), isolation: f.has("isolation"), cleanup: f.has("cleanup"),
      } } : {}),
    }))}>
      <h3 className="font-semibold">{item.attempts ? "Approve another release" : "Approve a release"}</h3>
      <div className={grid}>
        <Field title="Exact build ID" name="release" example="build-101" value={linked || undefined} />
        <Field title="Fresh permission reference" name="permission" example="permit-1" value={linked ? "practice-" + item.id : undefined} />
        <Field title="Permission duration in minutes" name="minutes" value={60} min={5} max={1440} />
      </div>
      {item.current.spec.mode === "pilot" && <fieldset className="space-y-3">
        <legend className="font-semibold">Before access</legend>
        <p className="text-sm">Compare the approved plan with this release. Use reference codes only. Keep documents, names and credentials private.</p>
        <label className="block text-sm">Reviewed plan digest
          <input className={field} name="planDigest" pattern="[a-f0-9]{64}" maxLength={64} autoComplete="off" required />
        </label>
        <div className={grid}>
          <Field name="owner" title="Delivery owner code" />
          <Field name="incidentOwner" title="Emergency contact code" />
          <Field name="safetyRef" title="Safety record reference" />
          <Field name="erasureRef" title="Deletion plan reference" />
        </div>
        <Confirm name="clearance">I checked the client’s authority, privacy and ownership issues, time limit, cost limit and independent reviewer. No unresolved issue prevents this test.</Confirm>
        <Confirm name="isolation">The test site and destination are isolated. Only invented addresses can be used. Messages, customer updates, payments and other actions are off.</Confirm>
        <Confirm name="cleanup">We have a way to stop, revoke access and confirm deletion, including copies and backups.</Confirm>
      </fieldset>}
      <Confirm>{item.current.spec.mode === "fixture"
        ? "I authorize one synthetic rehearsal at both widths in this test inbox. This does not approve a client release."
        : "I have the client’s authorization for this exact release, two test submissions and the three extra display samples."}</Confirm>
      <button className={primary}>Authorize one run</button>
    </form>}
    {!active && item.attempts >= item.maxRuns && <p className="text-sm opacity-80">Run allowance used. Further testing needs a new scope.</p>}
    <details className="border-t border-border pt-3">
      <summary className="cursor-pointer text-sm font-semibold flex items-center gap-2"><ShieldOff size={16} /> Revoke access <ChevronDown size={15} /></summary>
      <form className="space-y-3 mt-3" onSubmit={send("revoke", f => ({ reference: read(f, "reference") }))}>
        <p className="text-sm">Stop future reservations and decisions. Verify any action already in flight with the destination owner.</p>
        <Field title="Stop reference" name="reference" example="pause-1" />
        <Confirm>Close this check to future submissions and observations.</Confirm>
        <button className={primary + " !bg-[#b42318]"}>Revoke this check</button>
      </form>
    </details>
  </fieldset>;
}
