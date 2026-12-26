import { test } from "node:test";
import assert from "node:assert/strict";
import { readProject, mainProject, savedView } from "../lib/release-project.ts";

const revision = "d".repeat(40);
const base = "https://github.com/lazynextai/" + mainProject;
const saved = "2026-12-01T11:40:10Z";
const project = {
  saved,
  revision,
  repo: {
    name: mainProject,
    description: "Public change",
    html_url: base,
    forks_count: 1,
    stargazers_count: 2,
    updated_at: saved,
    language: "Python",
  },
  readme: "About the project",
  languages: { Python: 412, "C++": 22 },
  commits: [
    {
      sha: revision,
      html_url: base + "/commit/" + revision,
      commit: { author: { date: saved }, message: "First change" },
    },
  ],
};
test("a validated public copy has the exact release, paths and display fields", () => {
  const data = JSON.stringify(project);
  const copy = readProject(data, revision);
  assert.deepEqual(copy, project);
  assert.equal(readProject(data, "a".repeat(40)), null);
  assert.equal(readProject(data), null);
  assert.equal(readProject("{", revision), null);
  assert.equal(readProject(data.repeat(100), revision), null);
  for (const v of ["repo", "commits", "languages", "readme"]) {
    assert.deepEqual(savedView(copy, v, mainProject), project[v]);
    assert.equal(savedView(copy, v, "unrelated"), undefined);
  }
  assert.equal(savedView(copy, "file", mainProject), undefined);
  assert.deepEqual(savedView(copy, "list"), [project.repo]);
});

test("unrelated or malformed data cannot be shown as the approved project", () => {
  for (const change of [
    (c) => (c.extra = "not a display field"),
    (c) => (c.repo.name = "another"),
    (c) => (c.repo.html_url = "https://example.invalid"),
    (c) => (c.saved = "yesterday"),
    (c) => (c.repo.forks_count = -1),
    (c) => (c.repo.updated_at = ""),
    (c) => (c.readme = ""),
    (c) => (c.readme = "x".repeat(4001)),
    (c) => (c.repo.language = "Rust"),
    (c) => (c.languages = { Python: 0 }),
    (c) => (c.languages.Python = 1.1),
    (c) => (c.languages["a\\nb"] = 1),
    (c) => (c.commits[0].commit.author.email = "test@example.invalid"),
    (c) => (c.commits[0].commit.message = "title\nbody"),
    (c) => (c.commits[0].commit.message = "name@example.invalid"),
    (c) => (c.commits[0].sha = "b".repeat(40)),
    (c) => (c.commits[0].html_url = base),
    (c) => (c.commits = []),
    (c) => c.commits.push(c.commits[0]),
  ]) {
    const copy = structuredClone(project);
    change(copy);
    assert.equal(readProject(JSON.stringify(copy), revision), null);
  }
});
