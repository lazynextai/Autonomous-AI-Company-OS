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

test("an explicit site filter keeps only the requested host and its subdomains", async () => {
  const { run } = fixture([
    { title: "Docs", link: "https://account.brave.com/" },
    { title: "Docs", link: "https://example.invalid.other.invalid/" },
    { title: "Docs", link: "https://anotherexample.invalid/" },
    { title: "Docs", link: "https://evil.invalid@example.invalid/" },
    { title: "Docs", link: "https://example.invalid/" },
    { title: "Docs again", link: "https://example.invalid/" },
    { title: "More docs", link: "https://docs.example.invalid/" },
  ]);
  const data = await (await run({ q: "docs SITE:Example.invalid" })).json();
  assert.deepEqual(
    data.results.map((item) => item.url),
    ["https://example.invalid/", "https://docs.example.invalid/"],
  );
});

test("explicit company navigation checks the official directory first without exposing the query", async () => {
  const { run, seen } = fixture([{ title: "Docs", link: "https://other.invalid/" }]);
  const data = await (await run({ q: "site:lazynext.com docs" })).json();
  assert.equal(data.scope, "official-site");
  assert.deepEqual(
    data.results.map((x) => x.url),
    ["https://lazynext.com/docs"],
  );
  assert.deepEqual(
    seen.map((item) => item.url),
    [index],
  );
});

test("provider login pages and unrelated result cards cannot masquerade as successful searches", async () => {
  const { run } = fixture([{ title: "Log in", link: "https://account.brave.com/" }]);
  assert.equal((await run({ q: "accessibility guidelines" })).status, 502);
});

test("a standards fallback only references genuine relevant entries on the WAI site", async () => {
  const directory = "https://www.w3.org/WAI/standards-guidelines/";
  const fetch = async (url, init) => {
    if (url === directory) {
      assert.equal(init.redirect, "manual");
      return new Response(
        [
          '<a href="https://foreign.invalid/">Web accessibility guidelines</a>',
          '<a href="/WAI/standards-guidelines/wcag/">WCAG Overview</a>',
          '<a href="/WAI/standards-guidelines/wcag/">WCAG duplicate</a>',
          '<a href="/WAI/standards-guidelines/atag/">ATAG Overview</a>',
          '<a href="/WAI/standards-guidelines/unrelated/">Conferences</a>',
        ].join(""),
      );
    }
    if (String(url).includes("search.brave.com"))
      return new Response(
        '<div class="snippet svelte-abc"><a href="https://account.brave.com/"><div class="title x">WCAG</div></a></div>',
      );
    return new Response(null, { status: 503 });
  };
  const { searchWeb } = loadModule("websearch.ts", { fetch }, ["searchWeb"]);
  const data = await searchWeb({}, "W3C web accessibility guidelines", 5);
  assert.equal(data.provider, "w3.org");
  assert.equal(data.scope, "official-site");
  assert.deepEqual(
    data.results.map((x) => x.url),
    [directory + "wcag/"],
  );
  assert.equal(await searchWeb({}, "W3C unknown requirement for lunch", 5), null);
  assert.equal(await searchWeb({}, "site:other.invalid WCAG", 5), null);
});

test("invalid site filters are rejected without making a request", async () => {
  const { run, seen } = fixture();
  for (const q of ["site:", "site:invalid..org", "site:ftp://example.invalid", "site:user@example.invalid"]) {
    assert.equal((await run({ q })).status, 400);
  }
  assert.equal(seen.length, 0);
});

test("a generic product term cannot substitute for a branded HTML result", async () => {
  const fetch = async (url) => {
    if (url === index) return new Response(docs);
    if (String(url).includes("search.brave.com"))
      return new Response(
        '<div class="snippet svelte-abc"><a href="https://unrelated.invalid/"><div class="title x">Accessibility checker for forms</div></a></div>',
      );
    return new Response(null, { status: 503 });
  };
  const { searchWeb } = loadModule("websearch.ts", { fetch }, ["searchWeb"]);
  assert.equal((await searchWeb({}, "Lazynext accessibility checker forms", 3)).provider, "lazynext.com");
  assert.equal((await searchWeb({}, "Accessibility checker forms", 3)).provider, "brave");
  assert.equal((await searchWeb({}, "docs site:lazynext.com/", 3)).provider, "lazynext.com");
});
