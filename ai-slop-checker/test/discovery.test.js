"use strict";
/**
 * Discovery-file regression tests (sitemap + robots.txt).
 *
 * The hosted web checker must be crawlable: GET /sitemap.xml answers 200 with
 * a well-formed <urlset> carrying at least one <loc>, and GET /robots.txt
 * answers 200 with a `Sitemap:` line pointing at that file. Both routes are
 * served by the Workers entry (api/worker.js) — the assets binding passes the
 * byte-exact files through when bound, with the embedded constants as the
 * env-less fallback (unit tests) — and by the local Node server.
 *
 * Removing either route (or the Sitemap line) fails these tests. Runs
 * in-process via the Workers Request/Response API — no network.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const worker = require("../api/worker.js");
const embedded = require("../api/embedded-assets.js");

const ROOT = path.join(__dirname, "..");
const base = "https://slop.lazynext.com";
const SITEMAP_URL = "https://slop.lazynext.com/sitemap.xml";

async function call(pathname, { method = "GET", headers = {} } = {}) {
  const req = new Request(base + pathname, { method, headers });
  return worker.fetch(req, {}, {});
}

/** All <loc> values in a sitemap body. */
function locs(xml) {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
}

test("discovery: GET /sitemap.xml is 200 and well-formed XML", async () => {
  const res = await call("/sitemap.xml");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /xml/);
  const xml = await res.text();
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<urlset\s+xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(xml, /<\/urlset>\s*$/);
});

test("discovery: sitemap lists at least one absolute https <loc>", async () => {
  const xml = await (await call("/sitemap.xml")).text();
  const found = locs(xml);
  assert.ok(found.length >= 1, "sitemap must carry at least one <loc>");
  for (const loc of found) {
    assert.match(loc, /^https:\/\/slop\.lazynext\.com\//, `<loc> must be on the canonical host: ${loc}`);
  }
  assert.ok(found.includes(`${base}/`), "the product page (/) must be listed");
});

test("discovery: GET /robots.txt is 200 and declares the sitemap", async () => {
  const res = await call("/robots.txt");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /text\/plain/);
  const txt = await res.text();
  assert.match(txt, /^User-agent: \*$/m);
  assert.match(txt, /^Allow: \/$/m);
  assert.match(txt, new RegExp(`^Sitemap: ${SITEMAP_URL}$`, "m"));
});

test("discovery: robots.txt + sitemap.xml answer HEAD (house HEAD-parity)", async () => {
  for (const p of ["/robots.txt", "/sitemap.xml"]) {
    const res = await call(p, { method: "HEAD" });
    assert.equal(res.status, 200, `HEAD ${p} should be 200`);
  }
});

test("discovery: the served bytes match the repo files (single source of truth)", async () => {
  assert.equal(await (await call("/robots.txt")).text(), fs.readFileSync(path.join(ROOT, "robots.txt"), "utf8"));
  assert.equal(await (await call("/sitemap.xml")).text(), fs.readFileSync(path.join(ROOT, "sitemap.xml"), "utf8"));
  // …and the embedded fallbacks are regenerated from those same files.
  assert.equal(embedded.ROBOTS_TXT, fs.readFileSync(path.join(ROOT, "robots.txt"), "utf8"));
  assert.equal(embedded.SITEMAP_XML, fs.readFileSync(path.join(ROOT, "sitemap.xml"), "utf8"));
});

test("discovery: both files pass through env.ASSETS when the binding is present", async () => {
  const seen = [];
  const ASSETS = {
    fetch: async (reqOrUrl) => {
      const url = typeof reqOrUrl === "string" ? reqOrUrl : reqOrUrl.url;
      seen.push(url);
      return new Response(fs.readFileSync(path.join(ROOT, new URL(url).pathname.slice(1)), "utf8"), {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    },
  };
  for (const p of ["/robots.txt", "/sitemap.xml"]) {
    const res = await worker.fetch(new Request(base + p), { ASSETS }, {});
    assert.equal(res.status, 200);
    assert.ok(seen.some((u) => u.endsWith(p)), `${p} should be fetched from ASSETS`);
  }
});
