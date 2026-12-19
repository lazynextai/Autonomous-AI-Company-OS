// The status page used to paint 90 green bars and a hardcoded
// "All systems operational" badge with no stored history behind either.
// These assertions lock the honest replacement: static service rows,
// a summary that waits for the checks, and no fabricated uptime chart.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const status = readFileSync(join(HERE, "..", "public", "status.html"), "utf8");
const statement = readFileSync(join(HERE, "..", "public", "accessibility.html"), "utf8");

const staticHtml = status.split("<script>")[0];

test("status page does not publish a fabricated 90-day uptime chart", () => {
  assert.equal(/<h2>90-day uptime<\/h2>/.test(status), false);
  assert.equal(status.includes("with 90-day uptime"), false);
  assert.equal(status.includes("all green"), false);
  assert.equal(/for\s*\(\s*let i=0;i<90/.test(status), false);
  assert.equal(staticHtml.includes('id="bars"'), false);
  assert.match(staticHtml, /does not keep a 90-day history/);
  assert.match(status, /does not store a 90-day uptime history/);
});

test("summary reports only the addresses observed after all checks settle", () => {
  assert.match(staticHtml, /Live status needs JavaScript/);
  assert.equal(status.includes("All systems operational"), false);
  assert.equal(staticHtml.includes("All listed HTTP checks succeeded"), false);
  assert.match(staticHtml, /No readings yet/);
  assert.match(status, /new Date\(\).toISOString\(\)/);
  assert.match(status, /Checking live status/);
  assert.match(status, /Some services need attention/);
  assert.match(status, /Promise\.all\(checks\.map/);
  assert.match(status, /overallText\.textContent=bad\?'Some services need attention':'All listed HTTP checks succeeded'/);
});

test("every monitored service is in the page without JavaScript", () => {
  const urls = [...staticHtml.matchAll(/data-check="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(urls, [
    "https://dashboard.lazynext.com/login",
    "https://ai-company.lazynext.com/api/v1/health",
    "https://lazynext.com",
    "https://checker.lazynext.com/health",
    "https://api.lazynext.com/health",
    "https://checker.lazynext.com/",
    "https://slop-checker.lazynext.com/",
    "https://checker.lazynext.com/.well-known/agent.json",
    "https://penpot.lazynext.com/",
    "https://workspace.lazynext.com/",
  ]);
  const pills = staticHtml.match(/data-check="[^"]+">needs JavaScript</g) ?? [];
  assert.equal(pills.length, urls.length);
  assert.match(staticHtml, /id="history-note"/);
});

test("accessibility statement describes the status page that ships", () => {
  assert.match(statement, /does not store or draw a 90-day uptime history/);
  assert.equal(statement.includes('rows stay at "checking…"'), false);
  assert.match(statement, /datetime="2026-11-21"/);
  assert.match(statement, /last reviewed on 21 November 2026/);
});

const publicPages = Array.from(staticHtml.matchAll(/data-server data-check="([^"]+)"/g), (m) => m[1]);
const workerSource = readFileSync(join(HERE, "..", "src", "index.js"), "utf8");
function serverChecks() {
  const calls = [];
  const writes = [];
  const cache = new Map();
  const ctx = { waitUntil: p => writes.push(p) };
  const worker = new Function("fetch", "caches", workerSource.replace(/export\s+default/, "return"))(
    async (url, options) => {
      calls.push({ url, options });
      if (url === publicPages[3]) throw new Error("timeout");
      return new Response(null, { status: [200, 503, 302, null, 200][publicPages.indexOf(url)] });
    },
    { default: {
      async match(key) { return cache.get(key.url)?.clone(); },
      async put(key, value) { cache.set(key.url, value); },
    } },
  );
  const get = (method = "GET", query = "") => worker.fetch(new Request(
    "https://lazynext.com/status/pages.json" + query,
    { method, headers: { Cookie: "synthetic", Authorization: "synthetic" } },
  ), {}, ctx);
  return { calls, writes, get };
}

test("server checks only five public pages and carries no visitor credentials", async () => {
  const { get, calls, writes } = serverChecks();
  const response = await get();
  const result = await response.json();
  assert.equal(publicPages.length, 5);
  assert.deepEqual(calls.map(c => c.url), publicPages);
  assert.ok(calls.every(({ options }) => options.method === "HEAD" && !options.headers &&
    options.redirect === "manual" && options.cache === "no-store" && options.signal));
  assert.ok(Number.isFinite(Date.parse(result.checkedAt)));
  assert.deepEqual(result.pages.map(row => row.url), publicPages);
  assert.deepEqual(result.pages.map(row => row.status), [200, 503, null, null, 200]);
  assert.match(response.headers.get("cache-control"), /s-maxage=45/);
  await Promise.all(writes);
  assert.deepEqual(await (await get()).json(), result);
  assert.equal(await (await get("HEAD")).text(), "");
  assert.equal(calls.length, 5);
});

test("status readings reject target overrides and writes before any request", async () => {
  const { get, calls } = serverChecks();
  assert.equal((await get("GET", "?url=https://example.org")).status, 400);
  assert.equal((await get("POST")).status, 405);
  assert.equal(calls.length, 0);
});
