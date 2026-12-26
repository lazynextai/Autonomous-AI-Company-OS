"use client";

import type { Kind, Draft, Palette, Edition, CopyKey } from "@/lib/studio";
import { useState } from "react";
import { field, quiet, tag, ToolButton, Panel, saveFile } from "@/components/OwnerTools";
import { goals, palettes, cents, pageFile, samples, validDraft, money, prepare } from "@/lib/studio";
import { Download } from "lucide-react";

type Field = "brand" | "audience" | "brief" | "headline" | "detail" | "next";
const fields: [Field, string, number, number][] = [
  ["brand", "Project name", 32, 1],
  ["audience", "Who is it for?", 70, 1],
  ["brief", "What do you want to do?", 420, 3],
  ["headline", "Headline", 86, 2],
  ["detail", "What does it offer?", 280, 3],
  ["next", "Next step", 200, 2],
];

export function Builder({
  value,
  set,
  build,
  replace,
}: {
  value: Edition;
  set: (value: Edition) => void;
  build: () => void;
  replace: (d: Draft) => void;
}) {
  const { draft } = value;
  const [daily, amount] = useState(money(draft.daily).slice(1));
  const [duration, days] = useState(String(draft.days));
  const p = palettes[draft.palette],
    kind = goals[draft.kind];
  const good = validDraft(draft);
  function write(patch: Partial<Draft>) {
    set({ ...value, draft: { ...draft, ...patch } });
  }
  return (
    <div className="grid gap-5 xl:grid-cols-[.96fr_1.04fr] items-start">
      <Panel title="Tell us about the work" label="Practice brief">
        <p className={quiet}>
          Start with an example or edit the fields. Use invented details and keep contact information out.
        </p>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(samples) as Kind[]).map((k) => (
            <ToolButton key={k} onClick={() => replace(samples[k])}>
              {goals[k].label} example
            </ToolButton>
          ))}
        </div>
        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          <label className="sm:col-span-2">
            Page type
            <select
              className={field + " mt-1"}
              value={draft.kind}
              onChange={(e) => write({ kind: e.target.value as Kind })}
            >
              {Object.entries(goals).map(([k, g]) => (
                <option value={k} key={k}>
                  {g.label}
                </option>
              ))}
            </select>
          </label>
          {fields.map(([key, label, max, rows]) => {
            const props = {
              className: field + " mt-1",
              value: draft[key],
              maxLength: max,
              onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                write({ [key]: e.target.value }),
            };
            return (
              <label key={key} className={rows === 1 ? "" : "sm:col-span-2"}>
                {label}
                {rows === 1 ? <input {...props} /> : <textarea rows={rows} {...props} />}
              </label>
            );
          })}
          <label>
            Daily limit in dollars
            <input
              value={daily}
              inputMode="decimal"
              className={field + " mt-1"}
              maxLength={10}
              onChange={(e) => {
                amount(e.target.value);
                write({ daily: cents(e.target.value) });
              }}
            />
          </label>
          <label>
            Days in this plan
            <input
              value={duration}
              inputMode="numeric"
              className={field + " mt-1"}
              maxLength={2}
              onChange={(e) => {
                days(e.target.value);
                write({ days: /^[1-9]\d?$/.test(e.target.value) ? Number(e.target.value) : -1 });
              }}
            />
          </label>
        </div>
        <fieldset>
          <legend className="text-sm mb-2">Colour palette</legend>
          <div className="flex gap-2 flex-wrap">
            {(Object.keys(palettes) as Palette[]).map((k) => (
              <ToolButton
                key={k}
                aria-pressed={draft.palette === k}
                onClick={() => write({ palette: k })}
                className={draft.palette === k ? "ring-2 ring-accentSoft" : ""}
              >
                <span
                  className="size-4 rounded-full border border-border"
                  style={{ background: palettes[k].light }}
                />
                {palettes[k].label}
              </ToolButton>
            ))}
          </div>
        </fieldset>
        {!good && (
          <p role="alert" className={quiet}>
            Check all six fields. Use a name with 2 characters, an audience with 3, a brief and offer with 12,
            a headline with 5 and a next step with 10 or more. Leave out links, addresses and long numbers.
            Set up to $100,000 a day for 1 to 90 days.
          </p>
        )}
        <ToolButton primary disabled={!good} onClick={build}>
          Build all six drafts
        </ToolButton>
      </Panel>
      <div className="space-y-4 min-w-0 xl:sticky xl:top-5">
        <p className={tag}>Interactive page preview</p>
        <article
          style={{ background: p.mist, color: p.ink }}
          className="isolate overflow-hidden relative p-6 sm:p-10 rounded-2xl [overflow-wrap:anywhere]"
        >
          <header className="text-sm font-bold flex gap-4 flex-wrap justify-between border-b pb-5">
            <span>{draft.brand || "Your project"}</span>
            <span>{kind.label} · Draft</span>
          </header>
          <div
            aria-hidden
            className="absolute -z-10 top-20 right-6 rotate-[18deg] size-36 opacity-60 rounded-[100%_15%]"
            style={{ background: p.light, boxShadow: "1em -1em 0 -3px " + p.light }}
          />
          <h2 className="text-3xl sm:text-5xl font-bold tracking-tight leading-tight mt-16 mb-6 max-w-md">
            {draft.headline}
          </h2>
          <p className="mb-8 leading-relaxed">{draft.detail}</p>
          <details>
            <summary
              style={{ background: p.accent }}
              className="px-4 py-3 rounded-xl text-white font-semibold w-fit cursor-pointer list-inside"
            >
              {kind.action}
            </summary>
            <h3 className="mt-5 mb-2 font-semibold">{kind.prompt}</h3>
            <p>{draft.next}</p>
          </details>
          <p className="mt-14 text-sm">No information is collected. This example cannot place an order.</p>
        </article>
        <p className={quiet}>
          Try the button. Save a working, self-contained HTML page and open it offline. You can edit the
          source in a text editor.
        </p>
        <div className="flex gap-2 flex-wrap">
          <ToolButton primary onClick={build} disabled={!good}>
            Build all
          </ToolButton>
          <ToolButton
            onClick={() => saveFile("studio-page.html", pageFile(draft), "text/html;charset=utf-8")}
            disabled={!good}
          >
            <Download size={15} aria-hidden />
            Save page
          </ToolButton>
        </div>
      </div>
    </div>
  );
}

export function Writing({ value, set }: { value: Edition; set: (e: Edition) => void }) {
  const [copy, choose] = useState<CopyKey>("Email");
  const { draft: d, edits } = value;
  const current = edits[copy] ?? prepare(d, copy);
  return (
    <div className="grid xl:grid-cols-2 gap-5 items-start">
      <Panel title="Write for each channel" label="Unsent drafts">
        <div className="flex flex-wrap gap-2">
          {(["Email", "Social", "Support"] as const).map((k) => (
            <ToolButton key={k} primary={k === copy} aria-pressed={k === copy} onClick={() => choose(k)}>
              {k}
            </ToolButton>
          ))}
        </div>
        <label className="block text-sm">
          {copy} draft
          <textarea
            className={field + " mt-1"}
            value={current}
            rows={12}
            maxLength={3500}
            onChange={(e) => set({ ...value, edits: { ...edits, [copy]: e.target.value } })}
          />
        </label>
        <p className={quiet}>
          {current.length} characters ·{" "}
          {Object.hasOwn(edits, copy)
            ? "Edited copy stays in place when the brief changes. Check it again before handover."
            : "Built from this brief."}
        </p>
        <div className="flex gap-2 flex-wrap">
          <ToolButton
            disabled={!Object.hasOwn(edits, copy)}
            onClick={() => {
              const next = { ...edits };
              delete next[copy];
              set({ ...value, edits: next });
            }}
          >
            Use original draft
          </ToolButton>
          <ToolButton
            onClick={() => saveFile("studio-" + copy.toLowerCase() + ".txt", current)}
            disabled={!current.trim()}
          >
            Save text
          </ToolButton>
        </div>
      </Panel>
      <Panel title={d.brand} label={copy + " preview"}>
        <p className="whitespace-pre-wrap leading-relaxed p-4 rounded-xl bg-input">{current}</p>
        <p className={quiet}>
          {copy === "Social" && current.length > 280 ? "Long for a short post. Try a shorter opening. " : ""}
          Nothing is scheduled or sent. For another version, ask for a draft or translation in Questions.
        </p>
      </Panel>
    </div>
  );
}
