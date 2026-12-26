"use client";

import { useRef, useState } from "react";
import { field, link, Panel, quiet, ToolButton } from "@/components/OwnerTools";
import { listFiles, matchesSource, sourceLines } from "@/lib/code-reader";
import { fullVersion, project } from "@/lib/release-record";
import { clean } from "@/lib/studio";

const revision = process.env.NEXT_PUBLIC_LAZYNEXT_REVISION;
const index = listFiles();

export default function CodeReader({ onPick }: { onPick: (text: string) => void }) {
  const [choice, choose] = useState(index[0]?.file || "");
  const [source, open] = useState("");
  const [q, query] = useState("");
  const [note, say] = useState("");
  const [busy, loading] = useState(false);
  const pending = useRef(false);
  async function read() {
    if (pending.current || !fullVersion(revision)) return;
    const item = index.find((x) => x.file === choice);
    if (!item) return;
    pending.current = true;
    loading(true);
    open("");
    say("Comparing this file with your version…");
    try {
      const res = await fetch("/api/code?view=file&path=" + encodeURIComponent(item.file), {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(14000),
      });
      if (!res.ok || !res.headers.get("content-type")?.startsWith("text/plain")) throw Error();
      const bytes = await res.arrayBuffer();
      if (!(await matchesSource(bytes, item.hash))) throw Error();
      const s = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      open(s);
      say(`Matched all ${s.split("\n").length} lines to version ${revision.slice(0, 9)}.`);
    } catch {
      say("Couldn’t confirm the file for this version. Reload or use the source guide above.");
    } finally {
      pending.current = false;
      loading(false);
    }
  }
  const matches = sourceLines(source, q);
  return (
    <Panel label="Version check" title="Search this version">
      <p className={quiet}>
        Open one of {index.length} public Lazynext files. Your search stays here. Only text you review in the
        AI box can be sent for an explanation.
      </p>
      <label className="block text-sm">
        Source file
        <select
          className={field + " mt-1 min-w-0"}
          value={choice}
          disabled={busy}
          onChange={(e) => {
            if (!pending.current) {
              choose(e.target.value);
              open("");
              say("");
            }
          }}
        >
          {index.map((x) => (
            <option key={x.file} value={x.file}>
              {x.file}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <ToolButton disabled={busy || !fullVersion(revision)} onClick={read}>
          Check and open file
        </ToolButton>
        {fullVersion(revision) ? (
          <a
            className={link + " text-sm"}
            href={project + "/blob/" + revision + "/" + choice}
            target="_blank"
            rel="noreferrer"
          >
            On GitHub
          </a>
        ) : (
          <p className={quiet}>A published version is required.</p>
        )}
      </div>
      <p className={quiet} role="status">
        {note}
      </p>
      {source && (
        <>
          <label className="block text-sm">
            Search within file
            <input
              type="search"
              maxLength={100}
              className={field + " mt-1"}
              value={q}
              onChange={(e) => query(e.target.value)}
              placeholder="Try summarize"
            />
          </label>
          {q.trim() && (
            <p role="status" className={quiet}>
              {matches.length ? "Showing up to ten matching sections." : "No matching lines."}
            </p>
          )}
          {matches.map((m) => {
            const text = `Explain the code near line ${m.line} in ${choice}.\n\n${m.excerpt}`;
            return (
              <div key={m.line} className="space-y-2 min-w-0">
                <a
                  className={link + " text-sm"}
                  href={project + "/blob/" + revision + "/" + choice + "#L" + m.line}
                  target="_blank"
                  rel="noreferrer"
                >
                  Line {m.line}
                </a>
                <pre className="text-xs rounded-xl bg-input p-3 whitespace-pre-wrap break-all">
                  {m.excerpt}
                </pre>
                {clean(text, 12, 3600) ? (
                  <ToolButton onClick={() => onPick(text)}>Explain line {m.line} in AI box</ToolButton>
                ) : (
                  <p className={quiet}>Keep this excerpt local. It may contain a link or sensitive text.</p>
                )}
              </div>
            );
          })}
          <details className="min-w-0 text-sm">
            <summary className="cursor-pointer py-2 font-semibold">Read complete source</summary>
            <pre
              className="max-h-96 overflow-auto rounded-xl bg-input p-3 text-xs"
              tabIndex={0}
              aria-label="Verified source"
            >
              {source}
            </pre>
          </details>
        </>
      )}
    </Panel>
  );
}
