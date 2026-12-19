"use client";

import { useEffect, useState } from "react";
import { queryApi, MUTATE_HEADERS } from "@/lib/api";
import { PageHeader, Card } from "@/components/ui";
import { CreditCard, Activity, Key, Rocket, BookOpen, TrendingUp } from "lucide-react";
import { toast } from "@/components/Toast";

const PLANS = [
  { name: "Founder", desc: "Reset the local plan label. Existing test subscriptions remain unchanged." },
  { name: "Team", desc: "Exercise the Team sandbox product with test data." },
  { name: "Scale", desc: "Exercise the Scale sandbox product with test data." },
];

export default function BillingPage() {
  const [m, setM] = useState({ tasks: 0, keys: 0, deploys: 0, chunks: 0, messages: 0 });
  const [plan, setPlan] = useState("Unavailable");
  const [planOpen, setPlanOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [subs, setSubs] = useState<any[] | null>(null);
  const [funnel, setFunnel] = useState<any>(null);

  useEffect(() => {
    Promise.all([
      queryApi<any>("SELECT COUNT(*) c FROM task_log"),
      queryApi<any>("SELECT COUNT(*) c FROM api_keys WHERE revoked_at IS NULL"),
      queryApi<any>("SELECT COUNT(*) c FROM milestone_log WHERE milestone_type LIKE '%deploy%' OR milestone_type LIKE '%ship%'"),
      queryApi<any>("SELECT COUNT(*) c FROM knowledge_chunks"),
      queryApi<any>("SELECT COUNT(*) c FROM bus_messages"),
    ])
      .then(([t, k, d, c, b]) =>
        setM({
          tasks: t[0]?.c ?? 0,
          keys: k[0]?.c ?? 0,
          deploys: d[0]?.c ?? 0,
          chunks: c[0]?.c ?? 0,
          messages: b[0]?.c ?? 0,
        })
      )
      .catch(() => {})
      .finally(() => setLoading(false));
    fetch("/api/kv", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "get", key: "plan" }),
    })
      .then((r) => r.json())
      .then((d) => { if (d.value) setPlan(JSON.parse(d.value).name ?? "Founder"); })
      .catch(() => {});
    fetch("/api/billing")
      .then((r) => r.json())
      .then((d) => { if (Array.isArray(d.subscriptions)) setSubs(d.subscriptions); })
      .catch(() => {});
    fetch("/api/funnel")
      .then((r) => r.json())
      .then((d) => { if (d && !d.error) setFunnel(d); })
      .catch(() => {});
  }, []);

  const changePlan = async (name: string) => {
    // Local label or explicitly configured test products only.
    if (name === "Founder") {
      const r = await fetch("/api/kv", {
        method: "POST",
        headers: MUTATE_HEADERS,
        body: JSON.stringify({ action: "put", key: "plan", value: JSON.stringify({ name }) }),
      });
      if (r.ok) { setPlan(name); setPlanOpen(false); toast(`Plan → ${name}`); }
      else toast("Plan change failed");
      return;
    }
    const r = await fetch("/api/billing", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plan: name }),
    });
    const d = await r.json();
    if (r.ok && d.mode === "test" && d.checkout_url) {
      window.location.href = d.checkout_url; // sandbox only
    } else {
      toast(d.error ?? "The sandbox product is unavailable.");
    }
  };

  const USAGE = [
    { icon: Activity, label: "Tasks run", value: m.tasks },
    { icon: Key, label: "Active API keys", value: m.keys },
    { icon: Rocket, label: "Deploys", value: m.deploys },
    { icon: BookOpen, label: "Knowledge chunks", value: m.chunks },
    { icon: CreditCard, label: "Bus messages", value: m.messages },
  ];

  return (
    <>
      <PageHeader title="Billing" subtitle="Dodo is in test mode. Trials, checkouts and test subscriptions do not represent collected revenue." />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 max-w-4xl">
        <Card>
          <h2 className="text-sm font-semibold mb-3">Sandbox plan</h2>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold text-fg">{plan}</span>
            <span className="text-xs font-semibold text-accentSoft bg-accentBg px-2 py-1 rounded-md">test data</span>
          </div>
          <p className="text-xs text-muted mt-2">
            Use test data only. Your own hosting, compute and email providers can still charge for usage.
          </p>
          <button
            onClick={() => setPlanOpen(true)}
            className="mt-4 text-xs text-accentSoft hover:underline font-medium"
          >
            Open sandbox →
          </button>
        </Card>

        <Card>
          <h2 className="text-sm font-semibold mb-3">Usage</h2>
          <div className="space-y-2.5">
            {USAGE.map((u) => (
              <div key={u.label} className="flex items-center gap-2.5">
                <u.icon className="w-3.5 h-3.5 text-muted" />
                <span className="text-xs text-muted flex-1">{u.label}</span>
                <span className="text-sm font-semibold text-fg">{loading ? "…" : u.value}</span>
              </div>
            ))}
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <h2 className="text-sm font-semibold mb-3">Test subscriptions</h2>
          {subs === null ? <p className="text-sm">No provider data available.</p> : subs.length === 0 ? (
            <p className="text-xs text-muted">None active.</p>
          ) : (
            <div className="space-y-2.5">
              {subs.map((s: any) => (
                <div key={s.subscription_id} className="flex items-center gap-3 text-xs">
                  <span className="font-semibold text-fg flex-1 truncate">{s.customer?.email ?? "n/a"}</span>
                  <span className="text-muted">{s.product_name ?? s.product_id}</span>
                  {s.trial_period_days > 0 && (
                    <span className="text-accentSoft bg-accentBg px-1.5 py-0.5 rounded">{s.trial_period_days}d trial</span>
                  )}
                  <span className="text-muted">test renewal {s.next_billing_date ? new Date(s.next_billing_date).toLocaleDateString() : "n/a"}</span>
                  <span className="text-accentSoft font-semibold">{s.status}</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="lg:col-span-2">
          <h2 className="text-sm font-semibold mb-3 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-accentSoft" /> Product activity
          </h2>
          {!funnel ? (
            <p className="text-sm opacity-80">No activity snapshot available.</p>
          ) : (
            <>
              <dl className="grid sm:grid-cols-2 gap-4">
                {[
                  ["Stored reports, 30 days", funnel.scans_30d],
                  ["Reports for external hosts", funnel.scans_external_30d],
                  ["Historical waiting list", funnel.waitlist],
                  ["Historical lead records", funnel.leads],
                  ["Test trials", funnel.trials_active],
                  ["Test subscriptions", funnel.subscriptions_active],
                ].map(([label, count]) => (
                  <div key={label} className="rounded-lg p-3 border border-border">
                    <dt className="text-xs opacity-80">{label}</dt>
                    <dd className="font-semibold text-xl">{count ?? "Unavailable"}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-4 text-sm opacity-80">
                A host can appear many times. These counts cover different groups and time periods.
                Measure paying renewals separately with reconciled collections and direct delivery costs.
              </p>
            </>
          )}
        </Card>
      </div>

      {planOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => setPlanOpen(false)}>
          <div className="bg-card border border-border rounded-2xl p-6 w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-bold text-fg mb-5">Choose a test plan</h2>
            <div className="space-y-3">
              {PLANS.map((p) => (
                <button
                  key={p.name}
                  onClick={() => changePlan(p.name)}
                  className={`w-full text-left p-4 rounded-xl border transition ${
                    plan === p.name
                      ? "border-accent bg-accentBg"
                      : "border-border bg-input hover:border-accentDim"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-fg">{p.name}</span>
                    <span className="text-sm font-bold text-accentSoft">Test only</span>
                  </div>
                  <p className="text-xs text-muted mt-1">{p.desc}</p>
                </button>
              ))}
            </div>
            <p className="text-[10px] text-muted mt-4">Only Dodo test products are supported. Use sandbox payment details only.</p>
          </div>
        </div>
      )}
    </>
  );
}
