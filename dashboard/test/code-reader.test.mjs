import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sourceIndex } from "../source-guide.mjs";
import { destination, matchesSource, publicDetails, sourceLines } from "../lib/code-reader.ts";

const index = sourceIndex(),
  rev = "b".repeat(40);
const route = (q, v = rev) => destination(new URLSearchParams(q), v, index);

test("file views only read the exact approved checkout, including after a stale page or file", async () => {
  assert.ok(index.length >= 15);
  assert.equal(new Set(index.map((x) => x.file)).size, index.length);
  for (const { file, hash } of index) {
    const url = "view=file&path=" + encodeURIComponent(file);
    assert.equal(
      route(url).path,
      "https://raw.githubusercontent.com/lazynextai/Autonomous-AI-Company-OS/" + rev + "/" + file,
    );
    assert.equal(route(url, "main"), null);
    const b = await readFile(new URL("../../" + file, import.meta.url));
    assert.ok(await matchesSource(new Uint8Array(b).buffer, hash));
    b[0] ^= 1;
    assert.equal(await matchesSource(new Uint8Array(b).buffer, hash), false);
  }
  for (const path of [
    "README.md",
    "../file.ts",
    "dashboard/.env",
    ".git/config",
    "worker/src/workspace/receipts.ts&x=1",
    "https://example.invalid",
  ]) {
    assert.equal(route("view=file&path=" + path), null);
  }
  assert.equal(route("view=file&path=" + index[0].file + "&path=" + index[1].file), null);
});
test("public repository requests never follow a supplied host or arbitrary address", () => {
  assert.match(route("view=list").path, /^https:\/\/api\.github\.com\/users\/lazynextai\/repos\?/);
  for (const view of ["repo", "commits", "languages", "readme"])
    assert.ok(
      route("view=" + view + "&repo=company-os").path.startsWith(
        "https://api.github.com/repos/lazynextai/company-os",
      ),
    );
  for (const q of [
    "view=constructor&repo=my-repo",
    "view=__proto__&repo=my-repo",
    "view=list&repo=owner",
    "view=commits&repo=../other",
    "view=repo&repo=a/b",
    "view=repo&repo=bad%3Fref=main",
    "view=readme&repo=https%3A%2F%2Fexample.invalid",
    "view=file&repo=a",
  ]) {
    assert.equal(route(q), null);
  }
});
test("only the company's public details appear, without account fields", () => {
  const repo = {
    name: "foo",
    private: false,
    owner: { login: "LazynextAI" },
    url: "unrelated",
    contact: "private-field",
  };
  assert.equal(publicDetails("list", undefined, [repo])[0].html_url, "https://github.com/lazynextai/foo");
  for (const payload of [
    { ...repo, private: true },
    { ...repo, owner: { login: "outsider" } },
  ])
    assert.throws(() => publicDetails("list", undefined, [payload]));
  assert.throws(() => publicDetails("repo", "mismatch", repo));
  const result = publicDetails("commits", "foo", [
    {
      sha: rev,
      commit: {
        message: "One line\nprivate-field",
        author: { name: "private-field", email: "private-field", date: "today" },
      },
    },
  ]);
  assert.ok(!JSON.stringify(result).includes("private-field"));
  assert.equal(result[0].commit.message, "One line");
  assert.throws(() => publicDetails("languages", "foo", { C: -1 }));
});
test("literal source search keeps context, limits size, and never evaluates text", () => {
  const lines = sourceLines("first\nExample()\nline\nlast\n\n\n".repeat(21), " EXAMPLE() ");
  assert.equal(lines[0].line, 2);
  assert.equal(lines[0].start, 1);
  assert.equal(lines.length, 10);
  assert.equal(sourceLines("a".repeat(10000), "a")[0].excerpt.length, 2500);
  assert.deepEqual(sourceLines("one", "   "), []);
  assert.deepEqual(sourceLines("one", "o.*"), []);
});
