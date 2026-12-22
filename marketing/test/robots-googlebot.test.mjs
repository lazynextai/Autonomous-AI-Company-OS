// robots.txt: Googlebot named explicitly (2026-12-15).
//
// Search Console reported the new reason "Blocked due to unauthorised request"
// on 2026-12-15. A full Googlebot sweep of every host and every sitemap URL
// found exactly two crawler-reachable 401s, both on the API host (`/` and the
// bare `/api/v1` that appears as literal text on the live /docs page) — no page
// of the site was refused. What the logs *cannot* show is how Google resolved
// the robots.txt the edge serves, and that file is Cloudflare Managed Content
// (AI-crawler `Disallow: /` groups) followed by this repo's asset file.
//
// The hardening pinned here is the one that is legitimate either way: a
// dedicated `User-agent: Googlebot` group with an explicit `Allow: /`, so the
// crawler that matters most resolves to a group of its own instead of matching
// only via `User-agent: *` inside a block full of AI-crawler disallows.
//
// Note on ordering, because it is easy to get wrong: Cloudflare PREPENDS its
// managed content to this file at the edge (verified live 2026-12-15 — the
// served file opens with the Cloudflare header and ends with this asset file),
// so a repo edit cannot place the group ahead of it. That is fine and is not
// the mechanism: a crawler resolves to the group matching its product token
// and falls back to `*` only when no specific group exists (RFC 9309 §2.2.1),
// so position does not decide which group Googlebot gets — the group existing
// does. These tests therefore pin the group's contents, not its line number.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const robots = readFileSync(join(HERE, "..", "public", "robots.txt"), "utf8");
const sitemap = readFileSync(join(HERE, "..", "public", "sitemap.xml"), "utf8");

// Everything that is actually live on the apex, in the order the sitemap
// declares it. Kept here so the robots/sitemap pair is checked against the real
// page set rather than a count.
const PAGES = [
  "/",
  "/practice",
  "/outcomes",
  "/replay",
  "/retry",
  "/handover",
  "/sample",
  "/pilot",
  "/benchmark",
  "/pricing",
  "/docs",
  "/status",
  "/changelog",
  "/blog/three-times-our-own-metrics-lied-to-us/",
  "/accessibility",
  "/legal",
];

/** Rules of the group whose User-agent line is exactly `agent`, in file order. */
function groupFor(text, agent) {
  const lines = text.split("\n").map((l) => l.trim());
  const start = lines.findIndex((l) => new RegExp(`^user-agent:\\s*${agent}$`, "i").test(l));
  if (start === -1) return null;
  const rules = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^user-agent:/i.test(lines[i])) break;
    if (lines[i] === "" || lines[i].startsWith("#")) continue;
    rules.push(lines[i]);
  }
  return rules;
}

test("Googlebot has a dedicated group that allows the whole site", () => {
  const rules = groupFor(robots, "Googlebot");
  assert.ok(rules, "a `User-agent: Googlebot` group must exist");
  assert.ok(
    rules.some((r) => /^allow:\s*\/$/i.test(r)),
    "the Googlebot group must carry `Allow: /` — an empty group only allows by accident",
  );
  assert.equal(
    rules.some((r) => /^disallow:/i.test(r)),
    false,
    "the Googlebot group must not disallow anything",
  );
});

test("the Googlebot group keeps the search/AI-training reservation", () => {
  // A crawler resolves to ONE group. Once Googlebot has its own, it stops
  // reading the wildcard group's Content-Signal — so the `search=yes,
  // ai-train=no` reservation has to be repeated here or it silently lapses for
  // the one crawler Google actually runs over the site.
  const rules = groupFor(robots, "Googlebot");
  const signal = rules.find((r) => /^content-signal:/i.test(r));
  assert.ok(signal, "the Googlebot group must carry a Content-Signal line");
  assert.match(signal, /search\s*=\s*yes/i);
  assert.match(signal, /ai-train\s*=\s*no/i);
});

test("the asset file never re-opens AI training for Google-Extended", () => {
  // Googlebot (Search) and Google-Extended (AI training) are different tokens.
  // Google-Extended's `Disallow: /` lives in Cloudflare's managed block, not in
  // this asset file — so the failure to guard against is a future edit adding
  // `User-agent: Google-Extended` here to "unblock indexing", which would
  // silently grant AI-training access. Naming Googlebot must not do that.
  assert.equal(
    /^User-agent:\s*Google-Extended/im.test(robots),
    false,
    "Google-Extended must be governed by the managed block only — never named in this file",
  );
});

test("the sitemap is declared, absolute, and lists every real page", () => {
  assert.match(
    robots,
    /^Sitemap:\s*https:\/\/lazynext\.com\/sitemap\.xml$/m,
    "Sitemap: must be absolute and host-correct",
  );
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(locs.map((u) => new URL(u).pathname), PAGES);
});

test("the asset file still allows everything for the wildcard", () => {
  // If this ever flips, every crawler without its own group is blocked and the
  // site disappears from search — the failure mode this test exists for.
  const rules = groupFor(robots, "\\*");
  assert.ok(rules, "the `User-agent: *` group must exist");
  assert.ok(rules.some((r) => /^allow:\s*\/$/i.test(r)));
  assert.equal(rules.some((r) => /^disallow:\s*\//i.test(r)), false);
});
