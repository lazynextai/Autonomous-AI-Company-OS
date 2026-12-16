// API-root descriptor: the platform host answers GET/HEAD `/` with a 200
// machine-readable descriptor carrying `X-Robots-Tag: noindex` instead of a
// bare 401. Every other path on the host keeps the internal bearer gate.
//
// Why this is pinned: Search Console reported "Blocked due to unauthorised
// request" for the domain property (2026-12-15), and a full Googlebot sweep of
// the site found exactly two crawler-reachable 401s, both on this host — `/`
// and the bare `/api/v1` that appears as literal text on the live /docs page.
// A root that 401s is the signature of that reason. Reverting this
// re-introduces it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { loadModule, readJson } from "./helpers/lift.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const indexSource = readFileSync(join(HERE, "..", "src", "index.ts"), "utf8");
const jsonFn = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...extra },
  });

const root = loadModule("root.ts", { json: jsonFn }, ["isApiRoot", "apiRootDescriptor"]);

test("the descriptor answers GET and HEAD on / and /index.html only", () => {
  for (const path of ["/", "/index.html"]) {
    assert.equal(root.isApiRoot("GET", path), true, `GET ${path}`);
    assert.equal(root.isApiRoot("HEAD", path), true, `HEAD ${path}`);
  }
  for (const path of ["/health", "/query", "/kv/get", "/decision/packages", "/api/v1/tasks", "/admin"]) {
    assert.equal(root.isApiRoot("GET", path), false, `GET ${path} must stay behind the gate`);
  }
});

test("a mutating method on the root never takes the anonymous branch", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    assert.equal(root.isApiRoot(method, "/"), false, `${method} / must stay behind the gate`);
  }
});

test("the descriptor is a 200 noindex response naming the public surfaces", async () => {
  const res = root.apiRootDescriptor(jsonFn, "https://ai-company.lazynext.com");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("x-robots-tag") ?? "", /noindex/);
  const body = await readJson(res);
  assert.equal(body.status, "ok");
  assert.match(body.urls.docs, /^https:\/\/ai-company\.lazynext\.com\//);
  assert.match(body.urls.openapi, /openapi\.json$/);
  assert.match(body.urls.health, /\/health$/);
  // The origin is taken from the request, so the descriptor never hardcodes a host.
  const other = await readJson(root.apiRootDescriptor(jsonFn, "http://localhost:8787"));
  assert.match(other.urls.docs, /^http:\/\/localhost:8787\//);
});

test("index.ts dispatches the root ahead of the bearer gate", () => {
  const gateLine = indexSource.indexOf("if (auth !== `Bearer ${env.API_TOKEN}`) return unauthorized();");
  const rootBranch = indexSource.indexOf("else if (isApiRoot(req.method, path)) res = apiRootDescriptor(json, url.origin);");
  const routeCall = indexSource.indexOf("res = await route(req, env, ctx, path);");
  assert.ok(gateLine > 0 && rootBranch > 0 && routeCall > 0, "all three anchors must exist");
  assert.ok(rootBranch < gateLine, "the root branch must sit before the internal bearer gate");
  assert.ok(rootBranch < routeCall, "and before route() — the internal surface stays gated");
  assert.match(indexSource, /import \{ isApiRoot, apiRootDescriptor \} from "\.\/root";/);
});
