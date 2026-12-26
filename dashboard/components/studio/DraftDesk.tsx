"use client";

import { useState, useEffect, useEffectEvent } from "react";
import { field, quiet, Panel, saveFile, ToolButton, tag } from "@/components/OwnerTools";
import { channels, clean, contactStates, validInbox, prepare } from "@/lib/studio";
import type { Edition, Enquiry, Inbox } from "@/lib/studio";
import { blankInbox, sampleInbox, replyFile, responseRule, runDesk, week } from "@/lib/draft-desk";

const utcDate = (t: number) => new Date(t).toISOString().slice(0, 10);
const starting = { prompt: "", channel: "Email", status: "New", age: "0" } as const;
type Form = { prompt: string; channel: Enquiry["channel"]; status: Enquiry["status"]; age: string };

export default function DraftDesk({ value, set }: { value: Edition; set: (e: Edition) => void }) {
  const { draft: d } = value;
  const box = value.inbox || blankInbox();
  const [form, edit] = useState<Form>(starting);
  const [editing, begin] = useState(-1);
  const [previous, undo] = useState<Inbox | null>(null);
  const [today, follow] = useState("");
  const [when, clock] = useState(Date.now);
  const [note, say] = useState("");
  const valid = validInbox(box);
  const states = box.messages.map((m) => responseRule(m, box, when));
  const ready = states.filter((s) => s === "Ready to draft").length;
  const written = states.filter((s) => s === "Draft saved").length;
  const schedule = week(
    d,
    value.edits.Email || prepare(d, "Email"),
    value.edits.Social || prepare(d, "Social"),
  );
  const age = Number(form.age);
  const add = valid && box.messages.length < 16 && clean(form.prompt, 2, 240) && /^\d{1,2}$/.test(form.age);
  function put(inbox: Inbox) {
    set({ ...value, inbox });
    undo(null);
    say("");
    clock(Date.now());
  }
  function run(only?: number, at = Date.now()) {
    begin(-1);
    clock(at);
    if (!valid) {
      follow("");
      say("Check the greeting, keyword and drafts. Daily drafting is off.");
      return;
    }
    const next = runDesk(box, d, at, only);
    const n = next.messages.filter((m, i) => m !== box.messages[i]).length;
    if (n) {
      set({ ...value, inbox: next });
      undo(box);
    }
    say(
      n === 0
        ? "No new eligible messages. Existing drafts are unchanged."
        : n + " new drafts for review. No messages sent.",
    );
  }
  const tick = useEffectEvent(() => {
    const now = Date.now();
    clock(now);
    if (today && today < utcDate(now) && !document.hidden) {
      follow(utcDate(now));
      run(undefined, now);
    }
  });
  useEffect(() => {
    const timer = setInterval(() => tick(), 30000);
    const refresh = () => tick();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  const collection = box.messages.length;
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] items-start">
      <div className="grid gap-5 min-w-0">
        <Panel label="Private examples" title="Build a practice inbox">
          <p className={quiet}>
            Use invented text only. This inbox has no addresses, connected accounts or send button. Save the
            project to keep your drafts.
          </p>
          {!collection && (
            <ToolButton onClick={() => put(sampleInbox(Date.now()))}>Load seven examples</ToolButton>
          )}
          <div className="grid grid-cols-2 gap-2">
            <label className="text-sm">
              Channel
              <select
                className={field}
                value={form.channel}
                onChange={(e) => edit({ ...form, channel: e.target.value as Enquiry["channel"] })}
              >
                {channels.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              Days ago
              <input
                className={field}
                inputMode="numeric"
                maxLength={2}
                value={form.age}
                onChange={(e) => edit({ ...form, age: e.target.value })}
              />
            </label>
          </div>
          <label className="text-sm block">
            Contact status
            <select
              className={field}
              value={form.status}
              onChange={(e) => edit({ ...form, status: e.target.value as Enquiry["status"] })}
            >
              {contactStates.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="text-sm block">
            Sample question
            <textarea
              className={field}
              maxLength={240}
              rows={3}
              value={form.prompt}
              placeholder="How does this work?"
              onChange={(e) => edit({ ...form, prompt: e.target.value })}
            />
          </label>
          <ToolButton
            disabled={!add}
            onClick={() => {
              if (!add) return;
              const m: Enquiry = {
                prompt: form.prompt.trim(),
                status: form.status,
                channel: form.channel,
                received: Date.now() - age * 86400000,
                reply: "",
              };
              put({ ...box, messages: [...box.messages, m] });
              edit(starting);
            }}
          >
            Add example
          </ToolButton>
          <p className={quiet}>
            {collection} of 16 examples. Leave out links, email addresses and personal information.
          </p>
        </Panel>
        <Panel label="Reply rules" title="What needs a person?">
          <label className="text-sm block">
            Opening for email and direct messages
            <input
              className={field}
              maxLength={90}
              value={box.greeting}
              onChange={(e) => put({ ...box, greeting: e.target.value })}
            />
          </label>
          <label className="text-sm block">
            Comment keyword
            <input
              className={field}
              maxLength={20}
              value={box.keyword}
              onChange={(e) => put({ ...box, keyword: e.target.value })}
            />
          </label>
          <p className={quiet}>
            Use one word with 2–20 letters or digits. Skip handled, blocked or old examples. Hold questions
            about money and accounts. These simple English rules can miss details. Check every draft yourself.
          </p>
          {!valid && <p role="status">Check the greeting, keyword and any unfinished drafts.</p>}
        </Panel>
      </div>
      <div className="grid gap-5 min-w-0">
        <Panel label="Practice only · Free" title="Review the inbox">
          <p className="font-semibold">
            {ready} waiting · {written} drafts · {collection - ready - written} held or skipped
          </p>
          <p className={quiet}>
            Run now drafts eligible replies from your brief. Daily also runs now, then once on each new UTC
            day this panel is visible. Leaving this panel stops it. Existing drafts stay as written.
          </p>
          <div className="flex flex-wrap gap-2">
            <ToolButton primary disabled={!ready || !valid} onClick={() => run()}>
              Draft waiting replies
            </ToolButton>
            <ToolButton
              disabled={!today && !valid}
              onClick={() => {
                if (today) {
                  follow("");
                  say("Daily drafting paused. Existing drafts are unchanged.");
                  return;
                }
                follow(utcDate(Date.now()));
                run();
              }}
            >
              {today ? "Pause daily drafting" : "Draft daily while open"}
            </ToolButton>
            {previous && (
              <ToolButton
                onClick={() => {
                  begin(-1);
                  put(previous);
                  follow("");
                  say("Last batch undone. Daily drafting is off.");
                }}
              >
                Undo last batch
              </ToolButton>
            )}
          </div>
          <p role="status" className={quiet}>
            {today && "Daily drafting on. "}
            {note}
          </p>
          {!collection && <p>Load examples or add a question to begin.</p>}
          {box.messages.map((m, i) => {
            const status = states[i];
            const copy = (reply: string) =>
              put({ ...box, messages: box.messages.map((x, n) => (i === n ? { ...x, reply } : x)) });
            return (
              <article key={i} className="border-t border-border pt-4 grid gap-2 min-w-0">
                <p className={tag}>
                  {i + 1} · {m.channel} · {status}
                </p>
                <p>{m.prompt}</p>
                {(m.reply || editing === i) && (
                  <label className="block text-sm">
                    Reply draft {i + 1}
                    <textarea
                      rows={4}
                      className={field}
                      maxLength={1200}
                      value={m.reply}
                      onChange={(e) => {
                        begin(i);
                        copy(e.target.value);
                      }}
                    />
                  </label>
                )}
                <div className="flex gap-2 flex-wrap">
                  {status === "Ready to draft" && (
                    <ToolButton disabled={!valid} onClick={() => run(i)}>
                      Draft example {i + 1}
                    </ToolButton>
                  )}
                  {(m.reply || editing === i) && (
                    <ToolButton
                      onClick={() => {
                        begin(-1);
                        copy("");
                      }}
                    >
                      Discard draft {i + 1}
                    </ToolButton>
                  )}
                  <ToolButton
                    onClick={() => {
                      begin(-1);
                      put({ ...box, messages: box.messages.filter((_, n) => i !== n) });
                      undo(box);
                      follow("");
                    }}
                  >
                    Remove example {i + 1}
                  </ToolButton>
                </div>
              </article>
            );
          })}
          {!!collection && (
            <ToolButton
              disabled={!written || !valid}
              onClick={() => {
                try {
                  saveFile("reply-drafts.txt", replyFile(box, Date.now()));
                } catch {
                  clock(Date.now());
                  say("No eligible drafts left. Check the age of each example.");
                }
              }}
            >
              Save reply drafts
            </ToolButton>
          )}
        </Panel>
        <Panel label="Seven-day plan" title="Plan this week">
          <p className={quiet}>
            Based on your current page and writing. This is a draft calendar. Nothing is scheduled on an
            outside service.
          </p>
          {schedule.map(([day, type, text]) => (
            <details key={day}>
              <summary className="cursor-pointer font-medium min-h-11">
                {day} · {type}
              </summary>
              <p className="text-sm whitespace-pre-line pb-2">{text}</p>
            </details>
          ))}
          <ToolButton
            onClick={() =>
              saveFile(
                "weekly-drafts.txt",
                "PRACTICE · Unsent\n\n" +
                  schedule.map(([day, type, text]) => day + " · " + type + "\n" + text).join("\n\n"),
              )
            }
          >
            Save seven-day plan
          </ToolButton>
        </Panel>
      </div>
    </div>
  );
}
