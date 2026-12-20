"use client";

import { useEffect, useState } from "react";
import { queryApi } from "@/lib/api";
import { activitySql, summarizeTasks, type Row } from "@/lib/task-summary";
import { PageHeader, Card, Empty } from "@/components/ui";
import {
  BarChart, Bar, LineChart, Line, PieChart, Pie,
  XAxis, YAxis, Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import AgencyEvidence from "./AgencyEvidence";

const tick = { fill: "var(--muted)", fontSize: 11 };
const tip = { background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 };

function Activity() {
  const [tasks, setTasks] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const rows = await queryApi<Row>(activitySql);
        if (!stopped) { setTasks(rows); setFailed(false); }
      } catch {
        if (!stopped) setFailed(true);
      } finally {
        if (!stopped) timer = setTimeout(load, 15000);
      }
    }
    void load();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);
  if (failed) return <p className="my-4 text-sm" role="status">Task totals unavailable. We’ll check again shortly.</p>;
  if (!tasks) return <p className="my-4 text-sm text-muted" role="status">Loading task totals…</p>;
  if (!tasks.length) return <Empty title="No internal tasks yet" hint="Charts will appear when there are tasks." />;
  const { days, statuses, scores } = summarizeTasks(tasks);
  return <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mt-4">
    <Card className="min-w-0">
      <h3 className="text-sm font-semibold mb-4">Last 14 active days</h3>
      <ResponsiveContainer width="100%" height={200}>
        <BarChart data={days} title="Tasks by day">
          <XAxis dataKey="day" tick={tick} axisLine={false} tickLine={false} />
          <YAxis tick={tick} width={34} axisLine={false} tickLine={false} allowDecimals={false} />
          <Tooltip contentStyle={tip} cursor={{ fill: "var(--cardHover)" }} />
          <Bar dataKey="count" fill="var(--accent)" radius={[4,4,0,0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
      <details className="mt-3 text-sm"><summary>Daily totals</summary>
        <ul>{days.map(d => <li key={d.date}>{d.date} · {d.count}</li>)}</ul>
      </details>
    </Card>
    <Card className="min-w-0">
      <h3 className="text-sm font-semibold mb-4">All tasks by status</h3>
      <ResponsiveContainer width="100%" height={200}>
        <PieChart title="Task status">
          <Pie data={statuses} dataKey="value" nameKey="name" innerRadius={40} outerRadius={61} strokeWidth={1} stroke="var(--card)" isAnimationActive={false} />
          <Tooltip contentStyle={tip} />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{fontSize:12}} formatter={label => <span className="text-fg">{label}</span>} />
        </PieChart>
      </ResponsiveContainer>
      <details className="mt-3 text-sm"><summary>Status totals</summary>
        <ul>{statuses.map(s => <li key={s.name}>{s.name} · {s.value}</li>)}</ul>
      </details>
    </Card>
    <Card className="lg:col-span-2 min-w-0">
      <h3 className="text-sm font-semibold mb-4">Latest 30 task scores</h3>
      {!scores.length ? <p className="text-sm text-muted">No score has been recorded.</p> : <>
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={scores} title="Scores in order of task creation">
            <XAxis dataKey="i" tick={false} axisLine={false} />
            <YAxis domain={[0,100]} width={34} tick={tick} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={tip} />
            <Line type="linear" dataKey="score" stroke="var(--accentSoft)" strokeWidth={2} dot={{r:2}} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
        <details className="mt-3 text-sm"><summary>Scores from oldest to newest</summary>
          <p>{scores.map(s => s.score).join(", ")}</p>
        </details>
      </>}
    </Card>
  </div>;
}

export default function AnalyticsPage() {
  return <>
    <PageHeader title="Analytics" subtitle="Compare agency results and review internal activity." />
    <AgencyEvidence />
    <section className="mt-9" aria-labelledby="operations">
      <h2 className="font-semibold text-xl" id="operations">Company operations</h2>
      <p className="text-muted mt-1 text-sm">These are internal tasks. They cannot establish customer approvals or sales.</p>
      <Activity />
    </section>
  </>;
}
