// Server-only reader for a single dated public release. The build copies no account profiles.
export const mainProject = "Autonomous-AI-Company-OS";
const base = "https://github.com/lazynextai/" + mainProject;

export type ProjectInfo = {
  name: string;
  html_url: string;
  description: string | null;
  language: string | null;
  updated_at: string;
  stargazers_count: number;
  forks_count: number;
};
export type ProjectChange = {
  sha: string;
  html_url: string;
  commit: { message: string; author: { date: string } };
};
export type Project = {
  repo: ProjectInfo;
  commits: ProjectChange[];
  readme: string;
  languages: Record<string, number>;
};
export type SavedProject = Project & { revision: string; saved: string };

const shape = (value: unknown, keys: string): value is Record<string, unknown> =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).sort().join(",") === keys;
const moment = (v: unknown) =>
  typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(v) && Number.isFinite(Date.parse(v));
const count = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

export function readProject(raw?: string, revision?: string): SavedProject | null {
  if (!raw || raw.length > 48000 || !revision || !/^[0-9a-f]{40}$/.test(revision)) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (
      !shape(data, "commits,languages,readme,repo,revision,saved") ||
      data.revision !== revision ||
      !moment(data.saved) ||
      typeof data.readme !== "string" ||
      !data.readme.trim() ||
      Array.from(data.readme).length > 4000
    )
      return null;
    const { repo, commits, languages } = data;
    if (
      !shape(repo, "description,forks_count,html_url,language,name,stargazers_count,updated_at") ||
      repo.name !== mainProject ||
      repo.html_url !== base ||
      !count(repo.forks_count) ||
      !count(repo.stargazers_count) ||
      !moment(repo.updated_at) ||
      typeof repo.description !== "string" ||
      repo.description.length > 800 ||
      typeof repo.language !== "string" ||
      !languages ||
      typeof languages !== "object" ||
      Array.isArray(languages) ||
      !Object.hasOwn(languages, repo.language) ||
      Object.keys(languages).length > 100 ||
      !Object.values(languages).some((n) => count(n) && n > 0) ||
      !Object.entries(languages).every(
        ([k, n]) => /^[A-Za-z0-9][+.#/A-Za-z0-9 _-]{0,49}$/.test(k) && count(n),
      )
    )
      return null;
    if (
      !Array.isArray(commits) ||
      commits[0]?.sha !== revision ||
      commits.length > 10 ||
      !commits.every(
        (c) =>
          shape(c, "commit,html_url,sha") &&
          typeof c.sha === "string" &&
          /^[0-9a-f]{40}$/.test(c.sha) &&
          c.html_url === base + "/commit/" + c.sha &&
          shape(c.commit, "author,message") &&
          shape(c.commit.author, "date") &&
          moment(c.commit.author.date) &&
          typeof c.commit.message === "string" &&
          c.commit.message.length <= 480 &&
          !/[\r\n@]/.test(c.commit.message),
      ) ||
      new Set(commits.map((c) => c.sha)).size !== commits.length
    )
      return null;
    return data as SavedProject;
  } catch {
    return null;
  }
}

export function savedView(copy: SavedProject | null, view: string, name?: string) {
  if (!copy) return;
  if (view === "list") return [copy.repo];
  if (name !== mainProject) return;
  if (view === "repo" || view === "readme" || view === "languages" || view === "commits") return copy[view];
}
