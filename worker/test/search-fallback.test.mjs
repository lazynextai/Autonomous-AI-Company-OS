import test from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "./helpers/lift.mjs";

const index = "https://lazynext.com/llms.txt";
const docs = [
  "- [Site](https://lazynext.com)",
  "- [Product: Accessibility Checker](https://checker.lazynext.com/)",
  "- [Docs](https://lazynext.com/docs)",
  "- [Docs](https://lazynext.com/docs)",
  "- [Docs](https://lazynext.com.forged.invalid/)",
  "- [Docs](https://x@example.invalid/)",
  "- [Docs](https://outside.invalid@lazynext.com/)",
  "- [Docs](http://lazynext.com/)",
  "- [Docs](https://lazynext.com:8888/)",
  "- [Docs](https://lazynext.com/?key=example)",
].join("\n");

function fixture(organic = [], fail = false) {
  const seen = [];
  const fetch = async (url, init) => {
    seen.push({ url, init });
    assert.ok(init.signal instanceof AbortSignal);
    if (url === index) return new Response(docs);
    if (url.includes("serper.dev") && !fail) return Response.json({ organic });
    if (url.includes("brave")) throw new Error("provider timeout");
    return new Response(null, { status: 402 });
  };
  const { handleWebSearch } = loadModule(
    "websearch.ts",
    {
      fetch,
      json: (data, status = 200) => Response.json(data, { status }),
    },
    ["handleWebSearch"],
  );
  const run = (input) => handleWebSearch({ json: async () => input }, { SERPER_API_KEY: "synthetic" });
  return { seen, run };
}

test("empty or unusable search results fall through to a scoped first-party directory", async () => {
  for (const organic of [[], [{ title: "Bad URL", link: "javascript:bad()" }]]) {
    const { seen, run } = fixture(organic);
    const data = await (await run({ q: "Lazynext accessibility checker forms", limit: 2 })).json();
    assert.equal(data.scope, "official-site");
    assert.equal(data.provider, "lazynext.com");
    assert.deepEqual(
      data.results.map((h) => h.url),
      ["https://checker.lazynext.com/"],
    );
    assert.equal(seen.at(-1).url, index);
    assert.equal(seen.at(-1).init.redirect, "manual");
    assert.ok(seen.every((call) => call.init.signal instanceof AbortSignal));
    assert.ok(!JSON.stringify(seen.at(-1)).includes("synthetic"));
  }
});

test("directory links are deduplicated and constrained to HTTPS on the company domain", async () => {
  const { run } = fixture([], true);
  const data = await (await run({ q: "site:lazynext.com docs" })).json();
  assert.deepEqual(
    data.results.map((h) => h.url),
    ["https://lazynext.com/docs"],
  );
  assert.deepEqual(
    (await (await run({ q: "Lazynext" })).json()).results.map((h) => h.url),
    ["https://lazynext.com/"],
  );
});

test("unrelated requests do not receive site hits or silently pass on empty results", async () => {
  for (const q of [
    "other products",
    "notlazynext docs",
    "lazynext.com.invalid docs",
    "Lazynext unknown page",
  ]) {
    const { run, seen } = fixture();
    const res = await run({ q });
    assert.equal(res.status, 502);
    assert.equal((await res.json()).count, 0);
    assert.equal(
      seen.some((item) => item.url === index),
      q.startsWith("Lazynext "),
    );
  }
});

test("web results win and the client limit is respected even if upstream ignores it", async () => {
  const { run, seen } = fixture(
    [1, 2].map((n) => ({ title: "Entry " + n, link: "https://example.invalid/" + n })),
  );
  const data = await (await run({ q: "Lazynext docs", limit: 1 })).json();
  assert.equal(data.provider, "serper");
  assert.equal(data.scope, "web");
  assert.equal(data.count, 1);
  assert.equal(seen.length, 1);
});

test("malformed query parameters never reach search providers", async () => {
  const { run, seen } = fixture();
  for (const input of [
    null,
    {},
    { q: 1 },
    { q: " " },
    { q: "x".repeat(1001) },
    { q: "x", limit: "2" },
    { q: "x", limit: 1.5 },
  ])
    assert.equal((await run(input)).status, 400);
  assert.equal(seen.length, 0);
});
