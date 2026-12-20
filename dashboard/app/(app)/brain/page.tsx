"use client";

import { useEffect, useState } from "react";
import { offering } from "@/lib/offering";
import { queryApi, parseJson } from "@/lib/api";
import { PageHeader, Card, } from "@/components/ui";

export default function BrainPage() {
  const [brain, setBrain] = useState<any>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const rows = await queryApi<any>("SELECT product_name, metrics, tech_stack, current_sprint, open_bugs, shipped_features, blockers FROM company_brain LIMIT 1");
        const d = rows[0];
        if (d) {
          setBrain({
            ...d,
            metrics: parseJson(d.metrics, {}),
            tech_stack: parseJson(d.tech_stack, {}),
            current_sprint: parseJson(d.current_sprint, {}),
            open_bugs: parseJson(d.open_bugs, []),
            shipped_features: parseJson(d.shipped_features, []),
            blockers: parseJson(d.blockers, []),
          });
        }
      } catch {
        // poller keeps retrying; empty states render when brain is null
      }
    };
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  const metrics = brain?.metrics || {};
  const techStack = brain?.tech_stack || {};
  const shipped = brain?.shipped_features || [];
  const bugs = brain?.open_bugs || [];
  const blockers = brain?.blockers || [];

  return (
    <>
      <PageHeader title="Brain" subtitle="The current agency offer and separate operating records." />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card>
          <h2 className="text-sm font-semibold mb-4">Product</h2>
          <div className="space-y-3 text-sm">
            {[["Name", offering.name], ["Mission", offering.mission], ["Review process", offering.work]].map(([k, v]) => (
              <div key={k}>
                <div className="text-xs text-muted">{k}</div>
                <div className="text-fg mt-0.5">{v || "n/a"}</div>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <h2 className="text-sm font-semibold mb-1">Recorded metrics</h2>
          <p className="text-xs opacity-80 mb-4">Internal records for {brain?.product_name || "the maintenance project"}. Check agency payments separately. Tool activity cannot prove a sale.</p>
          <div className="grid grid-cols-2 gap-4">
            {[
              ["Users", metrics.users ?? "Unknown"],
              ["MRR", metrics.mrr == null ? "Unknown" : `$${metrics.mrr}`],
              ["Uptime", metrics.uptime_pct == null ? "Unknown" : `${metrics.uptime_pct}%`],
              ["Deploys", metrics.deploy_count ?? "Unknown"],
              ["Error rate", metrics.error_rate == null ? "Unknown" : `${metrics.error_rate}%`],
              ["Revenue", metrics.revenue == null ? "Unknown" : `$${metrics.revenue}`],
            ].map(([l, v]) => (
              <div key={l}>
                <div className="text-xs text-muted">{l}</div>
                <div className="text-lg font-semibold text-fg">{v}</div>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <h2 className="text-sm font-semibold mb-4">Tech stack</h2>
          {Object.keys(techStack).length === 0 ? (
            <p className="text-sm text-muted">Not set yet.</p>
          ) : (
            Object.entries(techStack).map(([k, v]) => (
              <div key={k} className="flex justify-between py-1.5 text-sm">
                <span className="text-muted capitalize">{k}</span>
                <span className="text-fg">{String(v)}</span>
              </div>
            ))
          )}
        </Card>

        <Card>
          <h2 className="text-sm font-semibold mb-4">Maintenance history ({shipped.length})</h2>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {shipped.length === 0 ? (
              <p className="text-sm text-muted">No recorded items available.</p>
            ) : (
              shipped.map((f: any, i: number) => (
                <div key={i} className="bg-input rounded-lg px-3 py-2 text-xs text-fg">
                  {typeof f === "string" ? f : f.description || JSON.stringify(f)}
                </div>
              ))
            )}
          </div>
        </Card>

        <Card>
          <h2 className="text-sm font-semibold mb-4">Open bugs ({bugs.length})</h2>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {bugs.length === 0 ? (
              <p className="text-sm text-muted">None open.</p>
            ) : (
              bugs.map((b: any, i: number) => (
                <div key={i} className="bg-badBg rounded-lg px-3 py-2 text-xs text-fg">
                  <span className="text-bad font-semibold">{b.severity || "BUG"}</span>{" "}
                  {typeof b === "string" ? b : b.description || JSON.stringify(b)}
                </div>
              ))
            )}
          </div>
        </Card>

        <Card>
          <h2 className="text-sm font-semibold mb-4">Blockers ({blockers.length})</h2>
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {blockers.length === 0 ? (
              <p className="text-sm text-muted">Clear. Nothing blocking.</p>
            ) : (
              blockers.map((b: any, i: number) => (
                <div key={i} className="bg-warnBg rounded-lg px-3 py-2 text-xs text-fg">
                  {typeof b === "string" ? b : b.description || JSON.stringify(b)}
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    </>
  );
}
