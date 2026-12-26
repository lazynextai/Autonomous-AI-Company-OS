export type SourceFile = { file: string; hash: string };
export const listFiles = (): SourceFile[] => JSON.parse(process.env.NEXT_PUBLIC_LAZYNEXT_CODE || "[]");

const validName = (v: unknown): v is string =>
  typeof v === "string" && /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}$/.test(v) && !v.includes("..");
const sha = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{40}$/.test(v);
const repo = "lazynextai/Autonomous-AI-Company-OS";
export function destination(q: URLSearchParams, revision: string | undefined, index = listFiles()) {
  const view = q.get("view"),
    name = q.get("repo");
  if (view === "file" && q.size === 2 && sha(revision)) {
    const item = index.find((x) => x.file === q.get("path"));
    if (!item || !/^[a-zA-Z0-9_/-]+\.(ts|py|js)$/.test(item.file) || !/^[a-f0-9]{64}$/.test(item.hash))
      return null;
    return {
      view,
      path: "https://raw.githubusercontent.com/" + repo + "/" + revision + "/" + item.file,
      hash: item.hash,
    } as const;
  }
  if (view === "list" && q.size === 1)
    return { view, path: "https://api.github.com/users/lazynextai/repos?sort=updated&per_page=30" } as const;
  const suffix = { repo: "", commits: "/commits?per_page=10", languages: "/languages", readme: "/readme" };
  if (q.size !== 2 || !view || !Object.hasOwn(suffix, view) || !validName(name)) return null;
  return {
    view,
    name,
    path: "https://api.github.com/repos/lazynextai/" + name + suffix[view as keyof typeof suffix],
  } as const;
}
export async function matchesSource(bytes: ArrayBuffer, hash: string) {
  return (
    bytes.byteLength > 0 &&
    bytes.byteLength <= 96000 &&
    Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (x) =>
      x.toString(16).padStart(2, "0"),
    ).join("") === hash
  );
}
const row = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function repository(r: unknown) {
  if (
    !row(r) ||
    r.private !== false ||
    !validName(r.name) ||
    !row(r.owner) ||
    typeof r.owner.login !== "string" ||
    r.owner.login.toLowerCase() !== "lazynextai"
  )
    throw Error();
  const { name, description, language, stargazers_count, forks_count, updated_at } = r;
  return {
    name,
    description,
    language,
    stargazers_count,
    forks_count,
    updated_at,
    html_url: "https://github.com/lazynextai/" + name,
  };
}
// Drop emails, application links and other fields the code page never uses.
export function publicDetails(view: string, name: string | undefined, payload: unknown) {
  if (view === "list" && Array.isArray(payload)) return payload.map(repository);
  if (view === "repo") {
    const r = repository(payload);
    if (r.name !== name) throw Error();
    return r;
  }
  if (view === "commits" && validName(name) && Array.isArray(payload))
    return payload.map((c) => {
      if (
        !row(c) ||
        !sha(c.sha) ||
        !row(c.commit) ||
        !row(c.commit.author) ||
        typeof c.commit.message !== "string"
      )
        throw Error();
      const { date } = c.commit.author;
      return {
        sha: c.sha,
        html_url: "https://github.com/lazynextai/" + name + "/commit/" + c.sha,
        commit: { author: { date }, message: c.commit.message.split("\n")[0].slice(0, 240) },
      };
    });
  if (
    view === "languages" &&
    row(payload) &&
    Object.values(payload).every((n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)
  )
    return payload;
  throw Error();
}

export function sourceLines(s: string, query: string) {
  const q = query.trim().toLowerCase();
  const lines = s.split(/\r?\n/);
  if (!q) return [];
  const matches = [];
  let after = -1;
  for (let i = 0; i < lines.length && matches.length < 10; i++) {
    if (i <= after || !lines[i].toLowerCase().includes(q)) continue;
    const start = Math.max(0, i - 2);
    after = i + 4;
    matches.push({
      line: i + 1,
      start: start + 1,
      excerpt: lines
        .slice(start, after + 1)
        .join("\n")
        .slice(0, 2500),
    });
  }
  return matches;
}
