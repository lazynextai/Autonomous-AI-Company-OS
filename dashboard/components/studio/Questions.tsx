"use client";

import { useRef, useState } from "react";
import CodeReader from "./CodeReader";
import { Check, ArrowUpRight } from "lucide-react";
import { field, link, Panel, quiet, saveFile, ToolButton } from "@/components/OwnerTools";
import { MUTATE_HEADERS } from "@/lib/api";
import { answerCompany, clean, companyFigures, figuresFile, isRecord, money, references } from "@/lib/studio";
import type { CompanyFigures, Reference } from "@/lib/studio";
import { fullVersion, project } from "@/lib/release-record";

const modes = {
  write: "Write a draft",
  plan: "Plan this work",
  reply: "Suggest a reply",
  translate: "Translate",
  research: "Compare excerpts",
  code: "Explain code",
};
type Mode = keyof typeof modes;
type Topic = { title: string; tags: string; source: string; answer: string; line: number; file: string };
const topics = JSON.parse(process.env.NEXT_PUBLIC_LAZYNEXT_GUIDE || "[]") as Topic[];
const build = process.env.NEXT_PUBLIC_LAZYNEXT_REVISION;

function Figures() {
  const [figures, set] = useState<CompanyFigures | null>(null);
  const [note, say] = useState("");
  const epoch = useRef(0);
  const [question, ask] = useState("");
  function clear() {
    epoch.current++;
    ask("");
    set(null);
    say("");
  }
  async function load(file: File) {
    clear();
    const id = epoch.current;
    try {
      if (file.size > 16000000) throw Error();
      const result = await companyFigures(await file.text());
      if (id === epoch.current) set(result);
    } catch {
      if (id === epoch.current) say("No figures loaded. Choose an unchanged company export.");
    }
  }

  return (
    <Panel title="How much work is waiting?" label="On this device">
      <p className={quiet}>
        In the practice workspace, choose Company settings and Export company work. Open that file here for
        totals. It stays on this device and never enters the AI box.
      </p>
      <label className="block text-sm">
        Open company export
        <input
          type="file"
          accept=".json"
          className={field + " mt-1"}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void load(file);
          }}
        />
      </label>
      <p role="status" className={quiet}>
        {note}
      </p>
      {figures && (
        <>
          <h3 className="font-semibold">
            {figures.jobs} jobs · {figures.minutes} minutes · {money(figures.cents)} in recorded costs
          </h3>
          <p>
            {figures.stages.review || 0} waiting for review. {figures.stages.shared || 0} waiting for
            acceptance.
          </p>
          <ul className="space-y-2">
            {Object.entries(figures.stages).map(([name, count]) => (
              <li key={name} className="flex justify-between border-b border-border py-1 capitalize text-sm">
                <span>{name}</span>
                <strong>{count}</strong>
              </li>
            ))}
          </ul>
          <p className={quiet}>
            These totals describe the saved file. Later changes will appear in the next export.
          </p>
          <label className="block text-sm">
            Ask about this file
            <input
              className={field + " mt-1"}
              type="search"
              value={question}
              onChange={(e) => ask(e.target.value)}
              maxLength={140}
              placeholder="What did jobs in review cost?"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            {["How many open jobs?", "What did jobs in review cost?", "Average time per accepted job?"].map(
              (q) => (
                <ToolButton key={q} onClick={() => ask(q)}>
                  {q}
                </ToolButton>
              ),
            )}
          </div>
          <p role="status" className="bg-input rounded-xl p-3 leading-relaxed text-sm">
            {question.trim()
              ? answerCompany(figures, question)
              : "Choose a question or type one. These answers use a fixed calculation on this device."}
          </p>
          <div className="flex gap-2 flex-wrap">
            <ToolButton
              onClick={() => saveFile("job-totals.csv", figuresFile(figures), "text/csv;charset=utf-8")}
            >
              Save totals
            </ToolButton>
            <ToolButton onClick={clear}>Clear figures</ToolButton>
          </div>
        </>
      )}
    </Panel>
  );
}

function Source({ onPick }: { onPick: (s: string) => void }) {
  const [q, query] = useState("");
  const words =
    q
      .toLowerCase()
      .match(/[a-z0-9]+/g)
      ?.filter((w) => w.length > 2 || w === "ai") || [];
  const matches = topics
    .map((topic) => ({
      topic,
      score: words.reduce(
        (n, w) => n + Number((topic.title + " " + topic.tags).toLowerCase().includes(w)),
        0,
      ),
    }))
    .filter((x) => !words.length || x.score > 0)
    .sort((a, b) => b.score - a.score);
  return (
    <Panel title="Ask about Lazynext" label="Source guide">
      <label className="block text-sm">
        Find a question about this version
        <input
          type="search"
          className={field + " mt-1"}
          placeholder="How does rollback work?"
          maxLength={140}
          value={q}
          onChange={(e) => query(e.target.value)}
        />
      </label>
      <p className={quiet} role="status">
        {matches.length} of {topics.length} explanations. These use the source included at build time.
      </p>
      <div className="divide-y divide-border">
        {matches.map(({ topic: t }) => (
          <details key={t.file} className="py-2 text-sm">
            <summary className="cursor-pointer py-2 font-semibold">{t.title}</summary>
            <p className="leading-relaxed my-3">{t.answer}</p>
            <pre className="whitespace-pre-wrap p-3 rounded-xl text-xs bg-input mb-2">{t.source}</pre>
            <p className="my-3">
              {fullVersion(build) ? (
                <a
                  className={link}
                  href={project + "/blob/" + build + "/" + t.file + "#L" + t.line}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t.file} · line {t.line}
                </a>
              ) : (
                t.file + " · Local build"
              )}
            </p>
            <ToolButton onClick={() => onPick(t.title + "\n\n" + t.source)}>Put excerpt in AI box</ToolButton>
          </details>
        ))}
      </div>
    </Panel>
  );
}

function Search({ onPick }: { onPick: (s: string) => void }) {
  const [q, query] = useState("");
  const [items, show] = useState<Reference[]>([]);
  const [note, say] = useState("");
  const [busy, set] = useState(false);
  const pending = useRef(false);
  async function search() {
    if (pending.current || !clean(q, 4, 180)) return;
    pending.current = true;
    set(true);
    say("Looking up the public topic…");
    show([]);
    try {
      const r = await fetch("/api/websearch", {
        method: "POST",
        headers: MUTATE_HEADERS,
        body: JSON.stringify({ q: q.trim(), limit: 4 }),
        signal: AbortSignal.timeout(25000),
      });
      if (!r.ok) throw Error();
      const sources = references(await r.json());
      if (!sources.length) throw Error();
      show(sources);
      say("Check each source before relying on an excerpt.");
    } catch {
      say("No usable results. You can enter your own numbered excerpts instead.");
    } finally {
      pending.current = false;
      set(false);
    }
  }
  return (
    <Panel title="Look up a public topic" label="Optional research">
      <p className={quiet}>
        Search sends only your topic to the company search service and its providers. Leave out private
        details.
      </p>
      <label className="block text-sm">
        Public topic
        <input
          value={q}
          className={field + " mt-1"}
          maxLength={180}
          disabled={busy}
          onChange={(e) => {
            query(e.target.value);
            show([]);
            say("");
          }}
        />
      </label>
      <ToolButton disabled={busy || !clean(q, 4, 180)} onClick={search}>
        Search the web
      </ToolButton>
      <p role="status" className={quiet}>
        {note}
      </p>
      {!!items.length && (
        <>
          <ol className="space-y-3 text-sm">
            {items.map((s, i) => (
              <li key={s.url}>
                {i + 1}.{" "}
                <a className={link} href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.title}
                  <ArrowUpRight size={14} className="inline" aria-hidden />
                </a>
                <p className={quiet}>{new URL(s.url).hostname}</p>
                <p className="mt-1">{s.snippet}</p>
              </li>
            ))}
          </ol>
          <div className="flex gap-2 flex-wrap">
            <ToolButton
              onClick={() =>
                onPick(items.map((s, i) => "[" + (i + 1) + "] " + s.title + "\n" + s.snippet).join("\n\n"))
              }
            >
              Review excerpts for AI
            </ToolButton>
            <ToolButton
              onClick={() =>
                saveFile(
                  "studio-sources.txt",
                  q +
                    "\n\n" +
                    items.map((s, i) => [i + 1, s.title, s.url, s.snippet].join("\n")).join("\n\n"),
                )
              }
            >
              Save sources
            </ToolButton>
          </div>
        </>
      )}
    </Panel>
  );
}

export default function Questions({ brief }: { brief: string }) {
  const [mode, select] = useState<Mode>("plan");
  const [text, write] = useState("");
  const [answer, show] = useState("");
  const [checked, confirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, say] = useState("");
  const [usage, tell] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const pending = useRef(false);
  function change(m: Mode, s: string, focus = false) {
    if (pending.current) return;
    select(m);
    write(s.slice(0, 3600));
    confirm(false);
    say("");
    show("");
    if (focus) box.current?.focus();
  }
  async function ask(send: boolean) {
    if (pending.current || (send && (!checked || !clean(text, 12, 3600)))) return;
    pending.current = true;
    setBusy(true);
    say(send ? "Preparing a draft…" : "Checking the shared limit…");
    tell("");
    if (send) {
      confirm(false);
      show("");
    }
    try {
      const result = await fetch(
        "/api/studio",
        send
          ? {
              method: "POST",
              headers: MUTATE_HEADERS,
              body: JSON.stringify({ mode, text, confirm: true }),
              signal: AbortSignal.timeout(40000),
            }
          : { cache: "no-store", signal: AbortSignal.timeout(15000) },
      );
      const r: unknown = await result.json();
      if (result.status === 429) {
        say("The shared limit has been reached. Try tomorrow.");
        return;
      }
      if (result.status === 400) {
        say("Check the example for private details, links or missing information.");
        return;
      }
      if (!result.ok || !isRecord(r) || typeof r.used !== "number" || typeof r.maximum !== "number")
        throw Error();
      tell(
        (r.enabled === false ? "AI off · " : "") +
          r.used +
          " of " +
          r.maximum +
          " attempts used today. Resets at midnight UTC.",
      );
      if (send) {
        if (typeof r.answer !== "string" || !r.answer.trim()) throw Error();
        show(r.answer);
        say("Suggestion only. Check facts and figures before using.");
      } else say("");
    } catch {
      say(
        send
          ? "No answer confirmed. An attempt may have counted. Check the allowance first."
          : "Could not check the allowance. You can keep working locally.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-5 xl:grid-cols-2 items-start">
      <div className="grid gap-5 min-w-0">
        <Panel title="Draft with AI" label="Optional · One request at a time">
          <p className={quiet}>
            Ten attempts per day across your workspaces and Studio. Only the text you review below goes to
            Cloudflare AI with the chosen task. A failed answer can count.
          </p>
          <div className="flex flex-wrap gap-2">
            <ToolButton onClick={() => ask(false)} disabled={busy}>
              Check allowance
            </ToolButton>
            <ToolButton onClick={() => change("plan", brief, true)} disabled={busy}>
              Use current brief
            </ToolButton>
          </div>
          <p className={quiet} role="status">
            {usage}
          </p>
          <label className="block text-sm">
            Task
            <select
              value={mode}
              disabled={busy}
              className={field + " mt-1"}
              onChange={(e) => change(e.target.value as Mode, text)}
            >
              {Object.entries(modes).map(([m, label]) => (
                <option key={m} value={m}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            Text for AI
            <textarea
              ref={box}
              disabled={busy}
              className={field + " mt-1"}
              value={text}
              rows={7}
              maxLength={3600}
              placeholder={
                mode === "translate"
                  ? "Give a language and the draft."
                  : "Use invented details. Leave out contacts, links and passwords."
              }
              onChange={(e) => change(mode, e.target.value)}
            />
          </label>
          {!!text && !clean(text, 12, 3600) && (
            <p className={quiet}>Use 12 to 3,600 characters without private details or links.</p>
          )}
          <label className="flex items-start gap-3 text-sm">
            <input
              className="size-4 shrink-0 mt-0.5"
              type="checkbox"
              checked={checked}
              disabled={busy || !clean(text, 12, 3600)}
              onChange={(e) => confirm(e.target.checked)}
            />
            I checked the text. Use one AI attempt for this draft.
          </label>
          <ToolButton primary disabled={busy || !checked} onClick={() => ask(true)}>
            Ask once
          </ToolButton>
          <p role="status" className={quiet}>
            {note}
          </p>
          {answer && (
            <div className="space-y-3">
              <p className="whitespace-pre-wrap bg-input rounded-xl p-4">{answer}</p>
              <ToolButton onClick={() => saveFile("studio-suggestion.txt", answer)}>
                <Check size={16} aria-hidden />
                Save suggestion
              </ToolButton>
            </div>
          )}
        </Panel>
        <Search onPick={(s) => change("research", s, true)} />
      </div>
      <div className="grid gap-5 min-w-0">
        <Figures />
        <Source onPick={(s) => change("code", s, true)} />
        <CodeReader onPick={(s) => change("code", s, true)} />
      </div>
    </div>
  );
}
