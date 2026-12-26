"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { mainProject } from "@/lib/release-project";
import type { Project, ProjectInfo, SavedProject } from "@/lib/release-project";
import { PageHeader, Card, Empty, timeAgo } from "@/components/ui";
import { FolderGit2, Star, GitFork, GitCommit, ExternalLink, ArrowLeft } from "lucide-react";

const LANG_COLORS: Record<string, string> = {
  TypeScript: "#3178C6",
  JavaScript: "#F1E05A",
  Python: "#3572A5",
  HTML: "#E34C26",
  CSS: "#563D7C",
  Shell: "#89E051",
};

type Display = Project & Partial<Pick<SavedProject, "saved" | "revision">>;

async function loadProject(name: string, signal: AbortSignal): Promise<Display> {
  const base = `/api/code?repo=${encodeURIComponent(name)}&view=`;
  const parts = await Promise.all(
    ["repo", "readme", "commits", "languages"].map((view) => fetch(base + view, { signal })),
  );
  if (parts.some((part) => part.status === 401)) throw Error();
  // Use one complete release when live and saved parts would otherwise be mixed.
  if (
    name === mainProject &&
    parts.some((part) => part.status >= 500 || part.headers.has("x-lazynext-release-copy"))
  ) {
    const response = await fetch("/api/code?view=release", { signal });
    if (!response.ok) throw Error();
    const copy: SavedProject = await response.json();
    if (copy.repo.name !== name || copy.commits[0]?.sha !== copy.revision) throw Error();
    return copy;
  }
  const [repo, readme, commits, langs] = parts;
  if (!repo.ok) throw Error();
  const info: ProjectInfo = await repo.json();
  if (info.name !== name) throw Error();
  return {
    repo: info,
    readme: readme.ok ? (await readme.text()).slice(0, 4000) : "",
    commits: commits.ok ? await commits.json() : [],
    languages: langs.ok ? await langs.json() : {},
  };
}

export default function RepoPage() {
  const { name } = useParams<{ name: string }>();
  const [loaded, setLoaded] = useState<{ name: string; data: Display | null }>();

  useEffect(() => {
    const controller = new AbortController();
    loadProject(name, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setLoaded({ name, data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoaded({ name, data: null });
      });
    return () => controller.abort();
  }, [name]);

  if (!loaded || loaded.name !== name) return <p role="status">Opening the project…</p>;
  if (!loaded.data)
    return <Empty title="Repository unavailable" hint="Check the public repository or try again later." />;
  const { repo, readme, commits, languages: langs, saved, revision } = loaded.data;
  const total = Object.values(langs).reduce((a, b) => a + b, 0) || 1;

  return (
    <>
      <Link href="/code" className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-fg mb-4">
        <ArrowLeft className="w-3.5 h-3.5" /> All repos
      </Link>

      <PageHeader title={repo?.name || "…"} subtitle={repo?.description || ""}>
        <a
          href={repo?.html_url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 bg-card hover:bg-cardHover border border-border text-sm font-medium px-4 py-2.5 rounded-lg transition"
        >
          <FolderGit2 className="w-4 h-4" /> Open on GitHub
        </a>
      </PageHeader>

      {saved && revision && (
        <div
          role="status"
          className="mb-5 max-w-6xl rounded-xl border border-border bg-card px-5 py-4 text-sm"
        >
          <strong>Saved release copy</strong>
          <p className="mt-1">
            GitHub could not load every section. These details were saved on{" "}
            <time dateTime={saved}>{new Date(saved).toLocaleString()}</time> for version{" "}
            <a
              className="underline text-accentSoft"
              href={repo.html_url + "/tree/" + revision}
              target="_blank"
              rel="noreferrer"
            >
              {revision.slice(0, 12)}
            </a>
            . Open GitHub to check for newer changes.
          </p>
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 max-w-6xl">
        <Card className="lg:col-span-2 p-0 overflow-hidden min-w-0">
          <h2 id="project-notes" className="px-5 py-4 border-b border-border text-sm font-semibold">
            Project notes · README
          </h2>
          <pre
            role="region"
            aria-labelledby="project-notes"
            tabIndex={0}
            className="px-5 py-4 text-sm text-muted whitespace-pre-wrap break-words font-mono leading-relaxed max-h-[60vh] overflow-y-auto focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-accentSoft"
          >
            {readme || "No README"}
          </pre>
        </Card>

        <div className="space-y-5 min-w-0">
          <Card>
            <h2 className="text-sm font-semibold mb-3">Stats</h2>
            <div className="flex items-center gap-4 text-xs text-muted mb-4">
              <span className="flex items-center gap-1">
                <Star className="w-3.5 h-3.5" />
                {repo?.stargazers_count ?? 0}
              </span>
              <span className="flex items-center gap-1">
                <GitFork className="w-3.5 h-3.5" />
                {repo?.forks_count ?? 0}
              </span>
              <span className="ml-auto">updated {timeAgo(repo?.updated_at)}</span>
            </div>
            {/* language bar */}
            <div className="h-2 rounded-full overflow-hidden flex bg-input">
              {Object.entries(langs).map(([l, n]) => (
                <div
                  key={l}
                  style={{ width: `${(n / total) * 100}%`, background: LANG_COLORS[l] || "#9C9CAA" }}
                  title={l}
                />
              ))}
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2">
              {Object.entries(langs).map(([l, n]) => (
                <span key={l} className="text-[11px] text-muted flex items-center gap-1">
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ background: LANG_COLORS[l] || "#9C9CAA" }}
                  />
                  {l} {Math.round((n / total) * 100)}%
                </span>
              ))}
            </div>
          </Card>

          <Card className="p-0 overflow-hidden min-w-0">
            <div className="px-5 py-4 border-b border-border text-sm font-semibold flex items-center gap-2">
              <GitCommit className="w-4 h-4 text-accentSoft" /> Recent commits
            </div>
            {!commits.length && <p className="px-5 py-4 text-sm">No recent changes available.</p>}
            {commits.map((c) => (
              <a
                key={c.sha}
                href={c.html_url}
                target="_blank"
                rel="noreferrer"
                className="flex items-start gap-3 px-5 py-3 border-b border-border last:border-0 hover:bg-cardHover transition"
              >
                <code className="text-[11px] text-accentSoft font-mono shrink-0 mt-0.5">
                  {c.sha.slice(0, 7)}
                </code>
                <div className="min-w-0">
                  <div className="text-xs text-fg truncate">{c.commit.message.split("\n")[0]}</div>
                  <div className="text-[11px] text-muted">{timeAgo(c.commit.author.date)}</div>
                </div>
                <ExternalLink className="w-3 h-3 text-muted ml-auto shrink-0 mt-1" />
              </a>
            ))}
          </Card>
        </div>
      </div>
    </>
  );
}
