"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ClipboardCheck, Plus, RotateCw, ShieldCheck, Unplug } from "lucide-react";
import { Card, PageHeader } from "@/components/ui";
import Evidence, { State } from "@/components/delivery/Evidence";
import { primary, Proposal, secondary } from "@/components/delivery/Forms";
import { Board, Command, Detail } from "@/components/delivery/types";

async function api<T>(query: string, data?: object): Promise<T> {
  const received = await fetch("/api/delivery" + query, {
    method: data ? "POST" : "GET", cache: "no-store",
    headers: { "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined,
  });
  const value = await received.json();
  if (received.status === 401) throw new Error("Open this page with the owner account to manage checks.");
  if (!received.ok) throw new Error(value.error || "Unable to load release checks.");
  return value as T;
}
function message(e: unknown) {
  return e instanceof Error && !(e instanceof SyntaxError || e instanceof TypeError) ? e.message :
    "The connection was interrupted. Check the current revision before retrying.";
}

function Start({ configured, add }: { configured: boolean; add: () => void }) {
  return <div className="space-y-5">
    <div className="flex items-center gap-3">
      <span className="grid place-items-center w-11 h-11 rounded-xl bg-accentBg text-accentSoft">
        {configured ? <ClipboardCheck size={22} /> : <Unplug size={22} />}
      </span>
      <h2 className="font-semibold text-lg">{configured ? "Start with one issue" : "Connect an isolated pilot"}</h2>
    </div>
    <ol className="space-y-5 text-sm">
      {[
        ["Agree on the test", "Pin one preview, test inbox, reviewer and release. Choose when evidence should expire."],
        ["Follow the submission", "Use a keyboard at two widths, inspect three more without submitting and watch the reply for 2.5 seconds. Check for one test record per submission."],
        ["Hand over the evidence", "Resolve missing or duplicate records. The designated reviewer checks the visible form and reply before accepting this version."],
      ].map(([title, hint], i) => <li key={title} className="flex gap-3">
        <span className="w-6 h-6 rounded-full shrink-0 bg-accentBg text-accentSoft text-xs font-semibold grid place-items-center">{i + 1}</span>
        <div><h3 className="font-semibold mb-1">{title}</h3><p className="opacity-80">{hint}</p></div>
      </li>)}
    </ol>
    {configured ? <button className={primary} onClick={add}>Propose a check <ArrowRight size={16} /></button> :
      <div className="space-y-2 rounded-xl bg-input p-4">
        <p className="text-sm">Try the disposable agency from the repository after installing the local dependencies.</p>
        <code className="text-sm block select-all text-accentSoft">make demo</code>
        <p className="text-xs opacity-80">Setup and data boundaries are in docs/delivery/README.md.</p>
      </div>}
  </div>;
}

export default function DeliveryPage() {
  const [board, setBoard] = useState<Board>();
  const [item, setItem] = useState<Detail>();
  const [cursors, setCursors] = useState([""]);
  const [creating, setCreating] = useState(false);
  const [linked, setLinked] = useState<{ job: string; check: string; build?: string }>();
  const [fromWorkspace, setFromWorkspace] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [removal, setRemoval] = useState("");
  const generation = useRef(0);
  const section = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);

  function focusPanel() {
    requestAnimationFrame(() => {
      section.current?.focus({ preventScroll: true });
      if (window.innerWidth < 1280) section.current?.scrollIntoView({ block: "start" });
    });
  }
  async function refresh(selected?: string, pages = cursors) {
    const seq = ++generation.current;
    setBusy(true);
    setError("");
    try {
      const cursor = pages[pages.length - 1];
      const updated = await api<Board>("?view=board" + (cursor ? "&after=" + cursor : ""));
      if (seq !== generation.current) return;
      setBoard(updated);
      // A link can only prefill a synthetic proposal. It cannot create a
      // ticket, allow a submission or assert any evidence.
      const pair = /^#job=(LN-[a-f0-9]{32})&check=(LN-[a-f0-9]{32})(?:&build=([a-zA-Z0-9][a-zA-Z0-9_-]{0,62}))?$/.exec(window.location.hash);
      setLinked(updated.scope.mode === "fixture" && pair && pair[1] !== pair[2] ?
        { job: pair[1], check: pair[2], build: pair[3] } : undefined);
      setCursors(pages);
      if (selected) {
        const detail = await api<Detail>("?view=ticket&id=" + selected);
        if (seq !== generation.current) return;
        setItem(detail);
        setCreating(false);
      } else {
        setItem(undefined);
      }
    } catch (e) {
      if (seq !== generation.current) return;
      setError(message(e));
      setItem(undefined);
      setBoard(undefined);
    } finally {
      if (seq === generation.current) setBusy(false);
    }
  }
  useEffect(() => {
    void refresh();
    return () => { generation.current++; };
  }, []);

  function add() {
    setFromWorkspace(false);
    setCreating(true);
    setItem(undefined);
    setNote("");
    setError("");
    focusPanel();
  }

  const command: Command = async (id, revision, action, data) => {
    if (inFlight.current || busy) return;
    inFlight.current = true;
    setBusy(true);
    setNote("");
    setError("");
    try {
      const erase = action === "erase";
      const response = await api<Record<string, unknown>>("", erase ? { id, revision, action, confirm: data.confirm }
        : { id, revision, action, data, operation: crypto.randomUUID() });
      if (erase) {
        const { protocol, revokedHead, deletedEvents, remaining, checkedAt } = response;
        if (protocol !== "control-erasure/1" || revokedHead !== item?.digest ||
            deletedEvents !== revision || remaining !== 0 || !Number.isSafeInteger(checkedAt)) {
          await refresh(undefined, [""]);
          throw new Error("Deletion could not be confirmed. Reconcile the saved reference before trying again.");
        }
        setRemoval(JSON.stringify({ protocol, revokedHead, deletedEvents, remaining, checkedAt }, null, 2));
      } else setRemoval("");
      setCreating(false);
      await refresh(erase ? undefined : id, action === "propose" || erase ? [""] : cursors);
      setNote(erase ? "The active evidence for " + id + " was deleted." : "Recorded " + action + " for " + id + ".");
      focusPanel();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    } finally {
      inFlight.current = false;
    }
  };
  const scope = board?.scope;
  const rows = board?.items ?? [];
  return <div className="max-w-[1450px] mx-auto space-y-5 text-fg">
    <PageHeader title="Release checks" subtitle="Verify a preview form and its test inbox before client handover.">
      <button className={secondary} disabled={busy} onClick={() => { setNote(""); void refresh(item?.id); }}>
        <RotateCw size={15} className={busy ? "animate-spin motion-reduce:animate-none" : ""} /> Refresh
      </button>
      {scope && <button className={primary} onClick={add} disabled={busy || creating}><Plus size={16} /> New check</button>}
    </PageHeader>
    {scope && board && <Card className="flex flex-wrap justify-between gap-x-8 gap-y-3 items-center">
      <div className="flex gap-3 items-center min-w-0">
        <ShieldCheck className="text-accentSoft shrink-0" size={24} />
        <div className="min-w-0">
          <p className="text-sm font-semibold break-words">{scope.space} · {scope.mode === "fixture" ? "Synthetic workspace" : "Supervised pilot"}</p>
          <p className="text-sm opacity-80 break-all">{scope.origin} → {scope.destination}</p>
          {scope.mode === "fixture" && <p className="text-sm mt-1">Use test identifiers only. A rehearsal cannot approve a client release.</p>}
        </div>
      </div>
      <div className="min-w-[180px] text-sm space-y-1.5">
        <p>{board.runs24h} of {board.dailyLimit} runs in 24 hours</p>
        <progress className="block h-1.5 w-full accent-[#2678e9]" aria-label="Daily run allowance used" max={board.dailyLimit} value={board.runs24h} />
        {board.runs24h >= board.dailyLimit && <p className="font-semibold">Daily limit reached</p>}
      </div>
    </Card>}
    {error && <p role="alert" className="text-sm rounded-xl p-4 bg-warnBg">{error}</p>}
    <p role="status" className={note ? "text-sm" : "sr-only"}>{busy ? "Loading release checks…" : note}</p>
    {removal && <Card className="space-y-2 text-sm">
      <h2 className="font-semibold">Active evidence removed</h2>
      <p>The remaining count was zero. Save this record privately before the next change. The test list, exports, backups and access still need separate checks.</p>
      <a className={secondary} download="control-erasure.json"
        href={"data:application/json;charset=utf-8," + encodeURIComponent(removal)}>Save deletion record</a>
    </Card>}
    {linked && scope?.mode === "fixture" && <Card className="space-y-3 text-sm">
      <h2 className="font-semibold">Practice check for a workspace job</h2>
      <p className="break-all">Job {linked.job} · Check {linked.check}</p>
      <p>Use the exact version shown in the job. Review and approve each step separately. Return to the job and refresh to see the outcome.</p>
      <div className="flex items-center gap-2 flex-wrap">
        {!rows.some(row => row.id === linked.check) && <button className={primary} disabled={busy}
          onClick={() => { add(); setFromWorkspace(true); }}>Prepare linked proposal</button>}
        <button className={secondary} disabled={busy}
          onClick={() => void refresh(linked.check).then(focusPanel)}>Open existing check</button>
        <a className={secondary} href={"https://workspace.lazynext.com/#" + linked.job}>Return to job</a>
      </div>
    </Card>}
    {!board && !busy && <Card className="max-w-2xl"><Start configured={false} add={add} /></Card>}
    {board && scope && <div className="grid xl:grid-cols-[minmax(270px,1fr)_minmax(0,2.15fr)] items-start gap-5">
      <Card className="min-w-0">
        <h2 className="font-semibold flex items-center justify-between gap-2 mb-3">Checks <span className="text-xs font-normal opacity-75">{rows.length} on this page</span></h2>
        {rows.length === 0 && <p className="text-sm opacity-80">No checks on this page.</p>}
        <ul className="space-y-2">
          {rows.map(t => <li key={t.id}>
            <button className={"w-full text-left px-3 py-3 text-sm rounded-xl border space-y-1.5 " +
              (item?.id === t.id ? "bg-accentBg border-accentDim" : "bg-input border-transparent hover:border-border")}
              onClick={() => { setNote(""); void refresh(t.id).then(focusPanel); }}
              disabled={busy} aria-pressed={item?.id === t.id}>
              <span className="flex flex-wrap gap-2 items-center justify-between"><b className="break-all">{t.id}</b><State status={t.status} /></span>
              <span className="block text-xs opacity-80 break-words">{t.task} · {t.release ?? "No release"} · {t.attempts}/{t.maxRuns} runs</span>
              <span className="block text-sm">{t.title}</span>
            </button>
          </li>)}
        </ul>
        {(cursors.length > 1 || board.next) && <div className="flex flex-wrap gap-2 mt-4">
          <button className={secondary} disabled={busy || cursors.length === 1}
            onClick={() => void refresh(undefined, cursors.slice(0, -1))}><ArrowLeft size={15} /> Back</button>
          <button className={secondary} disabled={busy || !board.next}
            onClick={() => void refresh(undefined, [...cursors, board.next!])}>Next <ArrowRight size={15} /></button>
        </div>}
      </Card>
      <div tabIndex={-1} ref={section} className="scroll-mt-20 min-w-0 rounded-xl focus:outline-none">
        <Card className="min-w-0">
          {creating ? <Proposal key={fromWorkspace ? linked?.check : "custom"} linked={fromWorkspace ? linked : undefined}
            command={command} scope={scope} busy={busy} close={() => setCreating(false)} /> :
            item ? <Evidence key={item.id + item.revision} item={item} command={command} busy={busy}
              practiceBuild={linked?.check === item.id && linked?.job === item.task ? linked?.build : undefined} /> :
            <Start configured add={add} />}
        </Card>
      </div>
    </div>}
  </div>;
}
