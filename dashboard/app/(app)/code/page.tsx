"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader, Card, Empty, timeAgo } from "@/components/ui";
import { FolderGit2, GitFork, Star, ExternalLink } from "lucide-react";

interface Repo {
  name: string;
  description: string | null;
  html_url: string;
  language: string | null;
  updated_at: string;
  stargazers_count: number;
  forks_count: number;
}

const LANG_COLORS: Record<string, string> = {
  TypeScript: "#3178C6",
  JavaScript: "#F1E05A",
  Python: "#3572A5",
  HTML: "#E34C26",
  CSS: "#563D7C",
  Shell: "#89E051",
};

export default function CodePage() {
  const [repos, setRepos] = useState<Repo[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(false);
  const [saved, setSaved] = useState("");

  useEffect(() => {
    fetch("/api/code?view=list")
      .then((r) => {
        if (!r.ok) throw Error();
        setSaved(r.headers.get("x-lazynext-release-copy") || "");
        return r.json();
      })
      .then((d) => {
        setRepos(d);
        setLoading(false);
      })
      .catch(() => {
        setErr(true);
        setLoading(false);
      });
  }, []);

  return (
    <>
      <PageHeader
        title="Code"
        subtitle="Recent public company repositories. The Studio reads the code for the version in use."
      >
        <Link href="/studio?tool=questions" className="text-accentSoft font-semibold py-2 underline">
          Ask about this version
        </Link>
      </PageHeader>

      {saved && (
        <p role="status" className="text-sm mb-4 max-w-2xl">
          GitHub could not load the full list. Showing the main project saved on{" "}
          {new Date(saved).toLocaleString()}.
        </p>
      )}
      {repos.length === 0 && !loading ? (
        <Empty
          title={err ? "Couldn't reach GitHub" : "No repos yet"}
          hint="You can still use the Studio source guide or open the company project directly from Releases."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-w-5xl">
          {repos.map((r) => (
            <Link key={r.name} href={`/code/${r.name}`} className="block">
              <Card className="hover:border-accent transition h-full">
                <div className="flex items-center gap-2.5 mb-2">
                  <FolderGit2 className="w-4 h-4 text-muted" />
                  <span className="text-sm font-semibold text-accentSoft truncate">{r.name}</span>
                  <ExternalLink className="w-3 h-3 text-muted ml-auto shrink-0" />
                </div>
                <p className="text-xs text-muted line-clamp-2 min-h-[2rem]">
                  {r.description || "No description"}
                </p>
                <div className="flex items-center gap-4 mt-4 text-xs text-muted">
                  {r.language && (
                    <span className="flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ background: LANG_COLORS[r.language] || "#9C9CAA" }}
                      />
                      {r.language}
                    </span>
                  )}
                  <span className="flex items-center gap-1">
                    <Star className="w-3 h-3" />
                    {r.stargazers_count}
                  </span>
                  <span className="flex items-center gap-1">
                    <GitFork className="w-3 h-3" />
                    {r.forks_count}
                  </span>
                  <span className="ml-auto">{timeAgo(r.updated_at)}</span>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
