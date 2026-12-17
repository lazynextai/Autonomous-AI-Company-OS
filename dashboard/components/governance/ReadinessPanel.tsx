"use client";

import { Card, timeAgo } from "@/components/ui";
import { Pill, type Tone } from "./Pill";
import { useGov } from "./useGov";
import type { CapabilityState, ReadinessResponse } from "@/lib/governance";
import { Activity } from "lucide-react";
import { useState } from "react";
import { CONFIRM_HEADER, CONFIRM_VALUE } from "@/lib/blast_radius";

const STATES: { state: CapabilityState; label: string; tone: Tone }[] = [
  { state: "probe-ok", label: "Probe ok", tone: "ok" },
  { state: "probe-failed", label: "Probe failed", tone: "bad" },
  { state: "stale", label: "Stale", tone: "warn" },
  { state: "configured-unprobed", label: "Configured, unprobed", tone: "accent" },
  { state: "documented-only", label: "Documented only", tone: "muted" },
  { state: "absent", label: "Absent", tone: "muted" },
];

const STATE_TONE: Record<CapabilityState, Tone> = {
  "probe-ok": "ok",
  "probe-failed": "bad",
  stale: "warn",
  "configured-unprobed": "accent",
  "documented-only": "muted",
  absent: "muted",
};

function age(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

export function ReadinessPanel() {
  const { data, error, loading } = useGov<ReadinessResponse>("/capability/matrix");
  const rows = data?.connectors ?? [];
  const services = data?.services ?? [];
  const summary = data?.summary ?? {};
  const [filter, setFilter] = useState<"all" | "attention" | "linked">("all");
  const [query, setQuery] = useState("");
  const [working, setWorking] = useState("");
  const [notice, setNotice] = useState("");
  const visible = rows.filter(row => row.capability.includes(query.toLowerCase().trim()) &&
    (filter === "all" || (filter === "linked" ? !!row.linked_via?.length : row.state !== "probe-ok")));

  async function check(capability: string) {
    setWorking(capability);
    setNotice("");
    try {
      const result = await fetch("/api/readiness", {
        method: "POST", headers: { "content-type": "application/json", [CONFIRM_HEADER]: CONFIRM_VALUE },
        body: JSON.stringify({ capability }),
      });
      if (!result.ok) throw new Error("Check unavailable");
      const read = await result.json();
      const verdict = read.ok === true ? "passed" : read.ok === false ? "failed" : "unavailable";
      const scope = read.scope ?? "configuration";
      setNotice(`${capability} ${scope} check ${verdict}. ${read.cached ? "Using a result from the last five minutes." : "The table updates automatically."} ${read.next_step ?? ""}`);
    } catch {
      setNotice(`Could not check ${capability}. Refresh the dashboard and try again.`);
    } finally {
      setWorking("");
    }
  }

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-fg flex items-center gap-2">
            <Activity className="w-4 h-4 text-accentSoft" /> Capability readiness
          </h2>
          <p className="text-xs text-muted mt-1">
            Authenticated reads run every six hours. Public profiles, service availability and links
            through another provider are shown separately. No check here sends a message or proves delivery.
          </p>
        </div>
        {data?.generated_at && (
          <span className="text-[10px] text-muted shrink-0">built {timeAgo(data.generated_at)}</span>
        )}
      </div>

      {error && <p className="text-xs text-bad mt-3">Could not load capability matrix: {error}</p>}
      {loading && !data && <p className="text-xs text-muted mt-3">Loading capability matrix…</p>}

      {data && (
        <>
          <div className="flex flex-wrap items-center gap-2 mt-4">
            <span className="text-[11px] text-muted">
              <b className="text-fg">{summary.total ?? rows.length}</b> capabilities
            </span>
            {STATES.map((s) => (
              <Pill key={s.state} tone={s.tone}>
                {s.label}: {summary[s.state] ?? 0}
              </Pill>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap gap-2 items-center text-xs">
            <input type="search" aria-label="Find connector" placeholder="Find connector" value={query}
              onChange={event => setQuery(event.target.value)}
              className="min-w-0 max-w-full bg-input text-fg px-3 py-2 rounded-lg border border-border" />
            <select aria-label="Show connectors" value={filter} onChange={event => setFilter(event.target.value as typeof filter)}
              className="bg-input text-fg px-3 py-2 rounded-lg border border-border">
              <option value="all">All connectors</option>
              <option value="attention">Without a passed read</option>
              <option value="linked">Linked through a provider</option>
            </select>
            <span className="text-muted">{visible.length} of {rows.length}</span>
          </div>
          <p role="status" className="text-xs mt-2 text-fg">{working ? `Checking ${working}…` : notice}</p>
          <div className="mt-3 border border-border rounded-lg overflow-hidden">
            <div className="max-h-[460px] overflow-y-auto">
              <div className="divide-y divide-border">
                {visible.length === 0 && <p className="px-4 py-3 text-xs text-muted">No matching connectors.</p>}
                {visible.map(row => (
                  <div key={row.capability} className="grid grid-cols-1 gap-2 md:grid-cols-[150px_1fr_auto] px-4 py-3 text-xs items-center">
                    <div className="flex flex-wrap md:flex-col items-start gap-1.5">
                      <span className="text-fg font-mono">{row.capability}</span>
                      <Pill tone={STATE_TONE[row.state] ?? "muted"}>{row.state}</Pill>
                    </div>
                    <div className="min-w-0 space-y-1 text-muted">
                      <p>{row.configured ? "Configured" : "Not connected"}
                        {row.scope && ` · ${row.scope} read`}
                        {row.observed_at && ` ${row.observed_ok ? "passed" : "failed"} ${timeAgo(row.observed_at)}`}
                      </p>
                      {!!row.linked_via?.length && <p className="text-accentSoft">Linked via {row.linked_via.join(", ")}</p>}
                      {row.last_error && <p className="text-bad">{row.last_error}</p>}
                      {row.next_step && <p>{row.next_step}</p>}
                    </div>
                    {row.scope && row.configured && (
                      <button type="button" onClick={() => check(row.capability)} disabled={!!working}
                        aria-label={`Check ${row.capability} ${row.scope}`}
                        className="justify-self-start rounded-lg border border-border py-2 px-3 text-fg disabled:opacity-50 hover:bg-input">
                        {working === row.capability ? "Checking…" : "Check now"}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-4">
            <div className="text-[11px] font-bold text-muted uppercase tracking-wide mb-2">
              Service breadcrumbs
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
              {services.map((s) => (
                <div key={s.key} className="flex items-center gap-2 text-xs py-1 border-b border-border/60">
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${s.stale ? "bg-bad" : "bg-ok"}`} />
                  <span className="text-fg/80 flex-1 truncate">{s.label}</span>
                  <span className="text-muted text-[10px]">{s.at ? `${age(s.age_ms)} ago` : "missing"}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
