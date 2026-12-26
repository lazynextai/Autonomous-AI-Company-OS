"use client";

import { useEffect, useState } from "react";
import { FileDown, RefreshCw, Monitor, ShieldCheck, RotateCcw } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { Panel, ToolNav, ToolButton, tag, quiet, link } from "@/components/OwnerTools";
import { fullVersion, project, releaseRecord } from "@/lib/release-record";
import { queryApi, parseJson } from "@/lib/api";

type Note = { id: number; milestone_type: string; description: string; created_at: string };
const steps = [
  [
    Monitor,
    "Choose the update",
    "On the owner’s Mac, open Lazynext → Publish Lazynext. Choose Review update. Check the version and sites.",
  ],
  [
    ShieldCheck,
    "Check or publish",
    "Check only builds a private copy. Publish runs the checks, verifies the approved version and switches each site.",
  ],
  [
    RotateCcw,
    "Recover if needed",
    "Lazynext tries to restore the previous version if a site check fails. On the Mac, use Review release to check sites or restore. If interrupted, use Review recovery.",
  ],
] as const;

function History() {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [failed, fail] = useState(false);
  async function load() {
    fail(false);
    try {
      const rows = await queryApi<Note>(
        "SELECT id, milestone_type, description, achieved_at AS created_at FROM milestone_log WHERE milestone_type LIKE '%deploy%' OR milestone_type LIKE '%ship%' ORDER BY achieved_at DESC LIMIT 50",
      );
      setNotes(rows);
    } catch {
      fail(true);
    }
  }
  return (
    <details
      className="rounded-2xl border border-border bg-card px-5 py-4"
      onToggle={(e) => {
        if (e.currentTarget.open && !notes) void load();
      }}
    >
      <summary className="font-semibold cursor-pointer py-1">Earlier company activity</summary>
      <p className={quiet}>
        These notes can include requests or announcements. Use a release record to check what actually
        shipped.
      </p>
      <div className="my-3">
        <ToolButton onClick={load}>Refresh activity</ToolButton>
      </div>
      {failed ? (
        <p role="alert">Couldn’t load company activity.</p>
      ) : notes?.length === 0 ? (
        <p>No earlier entries.</p>
      ) : (
        notes?.map((row) => (
          <details key={row.id} className="border-t py-3 text-sm">
            <summary className="cursor-pointer break-words">
              {row.created_at} · {row.milestone_type}
            </summary>
            <pre className="whitespace-pre-wrap [overflow-wrap:anywhere] text-muted mt-3 max-h-64 overflow-auto">
              {JSON.stringify(parseJson(row.description, row.description), null, 2)}
            </pre>
          </details>
        ))
      )}
    </details>
  );
}

export default function DeploymentsPage() {
  const [current, set] = useState("");
  const [pending, waiting] = useState(false);
  const [file, show] = useState<ReturnType<typeof releaseRecord> | null>(null);
  const [warning, warn] = useState("");
  async function check() {
    waiting(true);
    try {
      const r = await fetch("/api/release", { cache: "no-store", redirect: "error" });
      const result = await r.json();
      if (!r.ok || !fullVersion(result.revision)) throw Error();
      set(result.revision);
    } catch {
      set("");
    } finally {
      waiting(false);
    }
  }
  useEffect(() => {
    void check();
  }, []);
  return (
    <div className="max-w-5xl mx-auto text-fg pb-12">
      <ToolNav />
      <PageHeader
        title="Software releases"
        subtitle="Approve one version. Lazynext builds, checks, publishes and checks again."
      />
      <div className="space-y-5">
        <div className="bg-accentBg border border-border rounded-2xl p-5 sm:p-7 space-y-3">
          <p className={tag}>Owner dashboard · Serving this request</p>
          <p role="status" className="font-semibold text-xl tracking-tight">
            {pending
              ? "Checking the online version…"
              : current
                ? "Version " + current.slice(0, 12)
                : "Version unavailable"}
          </p>
          {!!current && <p className="break-all font-mono text-xs">{current}</p>}
          <div className="flex flex-wrap gap-4 items-center text-sm">
            <ToolButton onClick={check} disabled={pending}>
              <RefreshCw size={16} aria-hidden />
              Check again
            </ToolButton>
            {!!current && (
              <>
                <a className={link} rel="noreferrer" href={project + "/commit/" + current}>
                  See changes
                </a>
                <a
                  className={link + " flex gap-2 items-center"}
                  rel="noreferrer"
                  href={project + "/archive/" + current + ".zip"}
                >
                  <FileDown size={16} aria-hidden />
                  Download source
                </a>
              </>
            )}
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {steps.map(([Icon, title, text], i) => (
            <div className="rounded-2xl p-5 bg-card border border-border" key={title}>
              <Icon size={21} className="text-accentSoft mb-4" aria-hidden />
              <h2 className="font-semibold mb-2">
                {i + 1}. {title}
              </h2>
              <p className={quiet}>{text}</p>
            </div>
          ))}
        </div>
        <Panel title="Compare a release record" label="On this device">
          <p className={quiet}>
            Choose a file from Lazynext → Release records. The file stays here. A file can be edited. It
            cannot publish software or prove the current state of every site.
          </p>
          <input
            type="file"
            aria-label="Choose release record"
            accept=".json,application/json"
            className="max-w-full text-sm file:mr-3 file:rounded-xl file:bg-accentBg file:px-4 file:py-3 file:text-accentSoft file:font-semibold"
            onChange={async (e) => {
              const item = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (!item) return;
              show(null);
              warn("");
              try {
                if (item.size > 128000) throw Error();
                show(releaseRecord(await item.text()));
              } catch {
                warn("Couldn’t read this record. Choose an original Lazynext release file.");
              }
            }}
          />
          {warning && (
            <p role="alert" className="text-warn">
              {warning}
            </p>
          )}
          {file && (
            <div className="space-y-3">
              <h3 className="font-semibold">
                {file.label} · {file.revision.slice(0, 12)}
              </h3>
              <p role="status" className="text-sm">
                {file.dashboard && current
                  ? current === file.revision
                    ? "This dashboard is serving the same revision."
                    : "This dashboard is serving a different revision."
                  : "No dashboard match established."}
              </p>
              <div className="flex gap-2 flex-wrap">
                {file.sites.map((s) => (
                  <span key={s.name} className="bg-input rounded-lg p-3 text-sm">
                    {s.name}
                    {s.files ? " · " + s.files + " files checked" : ""}
                  </span>
                ))}
              </div>
              <details>
                <summary className="cursor-pointer text-accentSoft py-2">Show all steps</summary>
                <ol>
                  {file.items.map((event, i) => (
                    <li key={i} className="py-1 text-sm">
                      {event.time} · {event.step} {event.site}
                    </li>
                  ))}
                </ol>
              </details>
              <ToolButton onClick={() => show(null)}>Clear record</ToolButton>
            </div>
          )}
        </Panel>
        <p className={quiet}>
          The release tool covers the public website, private practice workspace and owner dashboard. It
          cannot restore databases, purchases or saved downloads. It never changes the automatic company
          workers.
        </p>
        <History />
      </div>
    </div>
  );
}
