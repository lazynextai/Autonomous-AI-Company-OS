"use client";

import { useState, useRef, useEffect } from "react";
import { ChevronRight, Download, FolderOpen, Play, Undo2 } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { ToolNav, ToolButton, Panel, quiet, link, field, saveFile } from "@/components/OwnerTools";
import { Builder, Writing } from "@/components/studio/Builder";
import Artwork from "@/components/studio/Artwork";
import Questions from "@/components/studio/Questions";
import Budget from "@/components/studio/Budget";
import DraftDesk from "@/components/studio/DraftDesk";
import {
  buildAll,
  changes,
  deliverables,
  empty,
  example,
  handover,
  projectFile,
  readProject,
  validDraft,
  validInbox,
  validEdition,
  workspaceBrief,
} from "@/lib/studio";
import type { Edition, Draft } from "@/lib/studio";

const tabs = ["Brief", "Writing", "Inbox", "Artwork", "Budget", "Questions", "Review"] as const;
type Tab = (typeof tabs)[number];

function Review({ e, version }: { e: Edition; version: number }) {
  const items = buildAll(e);
  return (
    <div className="grid gap-5 xl:grid-cols-[1.15fr_1fr] items-start">
      <Panel title="Six drafts for review" label={"Version " + version + " · " + e.draft.brand}>
        <p className={quiet}>
          Open each part and compare it with the brief. No one has approved or received this work.
        </p>
        {deliverables.map((k, i) => (
          <details className="group border-t border-border pt-2" key={k}>
            <summary className="list-none flex gap-3 items-center cursor-pointer py-2 min-h-11 font-semibold">
              <span className="text-xs text-muted font-mono">0{i + 1}</span>
              {k}
              {Object.hasOwn(e.edits, k) && <span className="text-xs text-muted">Edited</span>}
              <ChevronRight aria-hidden size={16} className="ml-auto group-open:rotate-90" />
            </summary>
            <p className="text-sm whitespace-pre-wrap leading-relaxed py-3">{items[k]}</p>
          </details>
        ))}
        <ToolButton
          onClick={() => saveFile("studio-review-" + version + ".txt", handover(e.draft, version, items))}
        >
          <Download aria-hidden size={16} />
          Save review pack
        </ToolButton>
      </Panel>
      <Panel label="Practice only" title="Open a workspace request">
        <ol className="list-decimal ml-5 space-y-4 text-sm leading-relaxed">
          <li>Save the request file. It includes this brief, the page text and the checks you want.</li>
          <li>
            In{" "}
            <a className={link} href="/workspace" target="_blank" rel="noreferrer">
              Workspace
            </a>
            , choose your practice company and start a new request.
          </li>
          <li>
            Choose your Studio file. Check the fields, then save when ready. Keep the review pack for the
            person doing the work.
          </li>
        </ol>
        <ToolButton
          primary
          onClick={() =>
            saveFile("studio-request-" + version + ".json", workspaceBrief(e.draft), "application/json")
          }
        >
          Save workspace request
        </ToolButton>
        <p className={quiet}>
          This carries no login, team membership, permission or decision. Customer access stays closed.
        </p>
      </Panel>
    </div>
  );
}

export default function Studio() {
  const [tab, visit] = useState<Tab>("Brief");
  const [edit, update] = useState<Edition>(empty(example));
  const [history, remember] = useState<Edition[]>([]);
  const [restore, select] = useState(0);
  const [note, tell] = useState("");
  const [unsaved, dirty] = useState(false);
  const [loaded, reset] = useState(0);
  const [incoming, open] = useState<Edition[] | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const serial = useRef(0);
  const [pending, loading] = useState(false);
  const last = history.at(-1);
  const diff = last ? changes(last, edit) : [];
  const current = !!last && !diff.length;
  const valid = validEdition(edit);
  const warning = !validDraft(edit.draft)
    ? "Review the page details and daily limit in Brief."
    : edit.inbox && !validInbox(edit.inbox)
      ? "Check the greeting, keyword and reply drafts in Inbox."
      : Object.values(edit.edits).some(
            (t) => !t || t.trim().length < 5 || t.length > 3500 || /(?:@|https?:\/\/|www\.)/i.test(t),
          )
        ? "Check Writing. Use at least five characters per edit and leave out links and private details."
        : "Check the budget against the existing entries and remove private details from edited text.";
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tool") !== "questions") return;
    const frame = window.requestAnimationFrame(() => visit("Questions"));
    return () => window.cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    if (!unsaved) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
  function change(value: Edition) {
    update(value);
    dirty(true);
    tell("");
    if (tab === "Review") visit("Brief");
  }
  function swap(value: Edition) {
    change(value);
    reset((v) => v + 1);
    visit("Brief");
  }
  function versions() {
    if (!valid) {
      tell(warning);
      return;
    }
    if (current) return history;
    if (history.length === 30) {
      if (
        !window.confirm(
          "This file has 30 versions. Save an earlier copy first if needed. Drop the oldest version?",
        )
      )
        return;
      return [...history.slice(1), edit];
    }
    return [...history, edit];
  }
  function build(download = false) {
    const next = versions();
    if (!next) return;
    buildAll(edit);
    let body = "";
    try {
      body = projectFile(next);
    } catch {
      tell("This project is too large. Shorten the longest drafts and try again.");
      return;
    }
    remember(next);
    select(next.length - 1);
    dirty(!download);
    if (download) saveFile("studio-project.json", body, "application/json");
    else visit("Review");
    tell(
      download
        ? "Project prepared for download. Check your saved file."
        : "Six drafts ready for version " + next.length + ". Save your project before leaving.",
    );
  }
  function replace(d: Draft) {
    if (unsaved && !current) {
      if (!valid || history.length >= 30) {
        if (!window.confirm("Replace the current edits with a fresh example? Saved versions will remain."))
          return;
      } else {
        remember([...history, edit]);
        select(history.length);
      }
    }
    swap(empty(d));
    tell("New example ready. Choose Build all to create a version.");
  }
  function resume(value: Edition) {
    if (unsaved && !current && !window.confirm("Replace unsaved edits with the selected version?")) return;
    swap(value);
    tell("Version opened for editing. Your other versions are still available.");
  }
  async function load(file: File) {
    const id = ++serial.current;
    loading(true);
    open(null);
    tell("");
    try {
      if (file.size > 5400000) throw Error();
      const list = readProject(await file.text());
      if (id === serial.current) open(list);
    } catch {
      if (id === serial.current)
        tell("No changes made. Choose an original Studio project with valid drafts and costs.");
    } finally {
      if (id === serial.current) loading(false);
    }
  }
  const canUse = validDraft(edit.draft);
  const budgetOK = validEdition({ ...edit, edits: {} });
  return (
    <div className="max-w-6xl mx-auto text-fg pb-12 [overflow-wrap:anywhere]">
      <ToolNav />
      <PageHeader
        title="Company Studio"
        subtitle="Turn one practice brief into a page, writing and a plan. Nothing is sent or published."
      >
        <ToolButton disabled={pending} onClick={() => input.current?.click()}>
          <FolderOpen aria-hidden size={16} />
          Open project
        </ToolButton>
        <input
          type="file"
          ref={input}
          hidden
          accept=".json"
          aria-label="Choose Studio project"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void load(file);
          }}
        />
        <ToolButton onClick={() => build(true)}>
          <Download aria-hidden size={16} />
          Save project
        </ToolButton>
      </PageHeader>
      {incoming && (
        <div className="rounded-xl bg-accentBg p-4 space-y-3 mb-4">
          <p>
            Open {incoming.at(-1)!.draft.brand} with {incoming.length} saved{" "}
            {incoming.length === 1 ? "version" : "versions"}? This replaces the project in this tab. Save your
            current work first.
          </p>
          <div className="flex flex-wrap gap-2">
            <ToolButton onClick={() => open(null)}>Keep current project</ToolButton>
            <ToolButton
              primary
              onClick={() => {
                swap(incoming.at(-1)!);
                select(incoming.length - 1);
                remember(incoming);
                open(null);
                dirty(false);
                tell("File opened for editing. No work started and no approvals carried over.");
              }}
            >
              Open saved project
            </ToolButton>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 justify-between mb-2">
        <p className={quiet}>
          {current
            ? "Version " + history.length + " · "
            : history.length
              ? "Changed draft · "
              : "New draft · "}
          {unsaved
            ? "Save a project file to keep these changes."
            : "Edits stay in this tab until you save a file."}
        </p>
        <div className="flex gap-2 flex-wrap items-center">
          {!!history.length && (
            <details className="w-full sm:w-auto text-sm">
              <summary className="py-2 min-h-11 cursor-pointer font-semibold">
                Version history ({history.length})
              </summary>
              <div className="space-y-3 p-3 max-w-md rounded-xl bg-card border border-border">
                <label>
                  Earlier drafts
                  <select className={field} value={restore} onChange={(e) => select(Number(e.target.value))}>
                    {history.map((e, i) => (
                      <option key={i} value={i}>
                        Version {i + 1} · {e.draft.brand}
                      </option>
                    ))}
                  </select>
                </label>
                <p>{history[restore].draft.headline}</p>
                <p className={quiet}>
                  Changes from this version · {changes(history[restore], edit).join(", ") || "None"}
                </p>
                <ToolButton onClick={() => resume(history[restore])}>
                  <Undo2 aria-hidden size={16} />
                  Restore draft
                </ToolButton>
              </div>
            </details>
          )}
          {tab !== "Brief" && tab !== "Review" && (
            <ToolButton onClick={() => build()} primary>
              <Play size={15} aria-hidden />
              Build all
            </ToolButton>
          )}
        </div>
      </div>
      <p role="status" className="mb-3 text-sm">
        {note || (!valid ? warning : "")}
      </p>
      <nav className="flex gap-1 mb-5 border-b border-border pb-2 flex-wrap" aria-label="Studio sections">
        {tabs.map((t) => (
          <button
            type="button"
            key={t}
            aria-current={t === tab ? "page" : undefined}
            onClick={() => {
              if (t === "Review") {
                if (!current) {
                  build();
                  return;
                }
              }
              if (
                (!canUse && (t === "Writing" || t === "Inbox" || t === "Artwork")) ||
                (t === "Budget" && !budgetOK)
              ) {
                tell(
                  "Update the limits in Brief so they cover the current entries. Check the other page fields too.",
                );
                return;
              }
              visit(t);
              tell("");
            }}
            className={
              "min-h-11 rounded-lg px-3 text-sm font-semibold " +
              (tab === t ? "bg-accentBg text-accentSoft" : "text-muted hover:text-fg")
            }
          >
            {t}
          </button>
        ))}
      </nav>
      {tab === "Brief" && (
        <Builder key={loaded} value={edit} set={change} build={() => build()} replace={replace} />
      )}
      {tab === "Writing" && canUse && <Writing value={edit} set={change} />}
      {tab === "Inbox" && canUse && <DraftDesk key={loaded} value={edit} set={change} />}
      {tab === "Artwork" && canUse && <Artwork draft={edit.draft} />}
      {tab === "Budget" && budgetOK && <Budget value={edit} onRows={(rows) => change({ ...edit, rows })} />}
      <div hidden={tab !== "Questions"}>
        <Questions key={loaded} brief={edit.draft.brief} />
      </div>
      {tab === "Review" && valid && current && <Review e={edit} version={history.length} />}
    </div>
  );
}
