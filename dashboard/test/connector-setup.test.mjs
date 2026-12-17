import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { connectorIds, connectorSetup, signInApps } from "../lib/connector-setup.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const page = read("../app/(app)/settings/page.tsx");

test("the owner summary only reports known providers and booleans", () => {
  const summary = connectorSetup(["conn:github", "conn:invisible", "conn:github:app", "conn:x:app", "conn:__proto__", "unrelated"]);
  assert.deepEqual(summary.github, { saved: true });
  assert.deepEqual(summary.x, { saved: false, app: true });
  assert.deepEqual(summary.linkedin, { saved: false, app: false });
  assert.deepEqual(Object.keys(summary), connectorIds);
  assert.deepEqual(connectorIds, [...page.matchAll(/\{ id: "([a-z0-9_]+)", name: /g)].map(m => m[1]));
  assert.ok(Object.values(summary).every(s => Object.values(s).every(v => typeof v === "boolean")));
  assert.doesNotMatch(JSON.stringify(summary), /conn:|invisible|__proto__|unrelated/);
});

test("a missing, partial or malformed inventory stays unavailable", () => {
  for (const input of [null, undefined, "conn:github", {}, ["conn:github", null], [{name: "conn:x"}]]) {
    assert.equal(connectorSetup(input), null);
  }
  assert.equal(connectorSetup([]).github.saved, false);
});

test("shared app registration is separate from access to each account", () => {
  const shared = connectorSetup(["conn:google_app", "conn:meta_app", "conn:tumblr"]);
  for (const id of ["youtube", "gmb", "whatsapp", "instagram", "threads", "facebook", "meta"]) {
    assert.deepEqual(shared[id], { saved: false, app: true });
  }
  assert.deepEqual(shared.tumblr, { saved: true, app: false });
  assert.deepEqual(shared.tiktok, { saved: false, app: false });
  assert.deepEqual(connectorSetup(["conn:instagram:app"]).facebook, { saved: false, app: false });
});

test("the providers and shared registrations match the worker", () => {
  const worker = read("../../worker/src/connect_oauth.ts");
  const apps = Object.fromEntries([...worker.matchAll(/^  (\w+): \{\n    authUrl:([\s\S]*?)^  \},/gm)].map(
    ([, id, body]) => [id, body.match(/appFallback: "([^"]+)"/)?.[1] ?? null]
  ));
  assert.deepEqual(apps, signInApps);
  for (const id of Object.keys(apps)) assert.ok(connectorIds.includes(id));
});

test("settings cannot run the old company-wide demo purge or claim blanket success", () => {
  assert.doesNotMatch(page, /mutateQuery|DELETE FROM|UPDATE company_brain|Clear demo data|plan live|ok: true/);
  assert.match(page, /Test mode only/);
  assert.match(page, /Sign in with/);
  assert.match(page, /Status unavailable/);
  assert.match(page, /500 rows per table/);
});
