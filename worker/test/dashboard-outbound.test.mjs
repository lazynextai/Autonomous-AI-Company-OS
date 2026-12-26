// Test the dashboard's two read paths with the same Workers compatibility
// settings as production. Browser and Node fetch accept different options.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const dashboard = fileURLToPath(new URL("../../dashboard/", import.meta.url));
const code = "export const sample = 1;\n";
const file = "worker/src/workspace/receipts.ts";
const revision = "a".repeat(40);
const index = [{ file, hash: createHash("sha256").update(code).digest("hex") }];

const name = "Autonomous-AI-Company-OS";
const projectURL = "https://github.com/lazynextai/" + name;
const saved = "2026-01-02T00:00:00Z";
const project = {
  revision,
  saved,
  languages: { TypeScript: 10 },
  readme: "Public instructions",
  repo: {
    name,
    description: "Public description",
    language: "TypeScript",
    forks_count: 0,
    stargazers_count: 1,
    updated_at: saved,
    html_url: projectURL,
  },
  commits: [
    {
      sha: revision,
      html_url: projectURL + "/commit/" + revision,
      commit: { message: "Test release", author: { date: saved } },
    },
  ],
};

async function bundle() {
  const app = await build({
    stdin: {
      contents: `
        import {GET} from "./app/api/code/route.ts";
        import {testBillingFetch} from "./lib/worker.ts";
        import {checkoutSession} from "./lib/test-checkout.ts";
        export default {async fetch(request, env) {
          globalThis.fixture = env;
          const url = new URL(request.url);
          if (url.pathname === "/checkout") {
            const result = await checkoutSession({plan:"Team",mode:"test"},testBillingFetch);
            return Response.json(result, {status: result.status});
          }
          return GET({nextUrl:url, cookies: {get(){return {value:request.headers.has("x-guest") ? "" : "fixture"}}}});
        }};
      `,
      resolveDir: dashboard,
    },
    define: {
      "process.env.DASHBOARD_SESSION_TOKEN": JSON.stringify("fixture"),
      "process.env.DELIVERY_MODE": JSON.stringify("rehearsal"),
      "process.env.LAZYNEXT_PUBLIC_PROJECT": JSON.stringify(JSON.stringify(project)),
      "process.env.NEXT_PUBLIC_LAZYNEXT_CODE": JSON.stringify(JSON.stringify(index)),
      "process.env.NEXT_PUBLIC_LAZYNEXT_REVISION": JSON.stringify(revision),
    },
    alias: { "@": dashboard },
    plugins: [
      {
        name: "temporary-owner",
        setup(b) {
          b.onResolve({ filter: /^(next\/server|@opennextjs\/cloudflare)$/ }, (a) => ({
            path: a.path,
            namespace: "fixture",
          }));
          b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            contents: `export const NextResponse = Response;
                     export async function getCloudflareContext(){ return {env:globalThis.fixture} }`,
          }));
        },
      },
    ],
    bundle: true,
    format: "esm",
    platform: "browser",
    write: false,
    target: "es2022",
  });
  return app.outputFiles[0].text;
}

async function runtime(t) {
  const config = await readFile(join(dashboard, "wrangler.toml"), "utf8");
  const date = config.match(/^compatibility_date\s*=\s*"([\d-]+)"/m)[1];
  const flags = JSON.parse(config.match(/^compatibility_flags\s*=\s*(\[.*\])/m)[1]);
  const root = await mkdtemp(join(tmpdir(), "ln-dashboard-"));
  let mf;
  t.after(async () => {
    try {
      await mf?.dispose();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  const seen = [];
  let mock = () => new Response(null, { status: 503 });
  const intercept = (request) => {
    seen.push({
      method: request.method,
      url: request.url,
      owner: request.headers.has("cookie"),
      authorized: request.headers.get("authorization") === "Bearer dummy",
    });
    return mock(request);
  };
  mf = new Miniflare(
    await convertV4MiniflareOptions({
      port: 0,
      host: "127.0.0.1",
      resourcePersistencePath: join(root, "resources"),
      isolatedResourcePersistencePath: join(root, "isolated"),
      resourceTmpPath: join(root, "tmp"),
      workers: [
        {
          name: "dashboard",
          modules: true,
          compatibilityDate: date,
          compatibilityFlags: flags,
          script: await bundle(),
          outboundService: intercept,
          serviceBindings: { COMPANY_API: intercept },
          bindings: { CLOUDFLARE_API_TOKEN: "dummy" },
        },
      ],
    }),
  );
  return {
    seen,
    respond(handler) {
      seen.length = 0;
      mock = handler;
    },
    call: (path, options) => mf.dispatchFetch("https://dashboard.invalid" + path, options),
  };
}

test("only the owner can see the release copy and it never requests GitHub", async (t) => {
  const f = await runtime(t);
  const path = "/api/code?view=release";
  assert.equal((await f.call(path, { headers: { "x-guest": "1" } })).status, 401);
  assert.equal((await f.call(path + "&repo=other")).status, 400);
  const response = await f.call(path);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), project);
  assert.deepEqual(f.seen, []);
});

test("only this public project can fall back to a dated copy, never a pinned file", async (t) => {
  const f = await runtime(t);
  const base = "/api/code?repo=" + name + "&view=";
  for (const status of [403, 429, 500, 503]) {
    f.respond(() => new Response(null, { status }));
    for (const view of ["repo", "languages", "commits", "readme", "list"]) {
      const r = await f.call(view === "list" ? "/api/code?view=list" : base + view);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("x-lazynext-release-copy"), saved);
      assert.equal(r.headers.get("cache-control"), "private, no-store");
      const value = view === "readme" ? await r.text() : await r.json();
      assert.deepEqual(value, view === "list" ? [project.repo] : project[view]);
    }
    assert.equal((await f.call("/api/code?repo=other&view=repo")).status, 502);
    assert.equal((await f.call("/api/code?view=file&path=" + file)).status, 502);
    assert.ok(f.seen.every((req) => req.method === "GET" && !req.authorized && !req.owner));
  }
  for (const status of [302, 404]) {
    f.respond(() => new Response(null, { status }));
    assert.equal((await f.call(base + "repo")).status, 502);
  }
  f.respond(() => Response.json({ ...project.repo, name, private: true, owner: { login: "lazynextai" } }));
  assert.equal((await f.call(base + "repo")).status, 503);
  f.respond(() =>
    Response.json({
      ...project.repo,
      description: "Live description",
      private: false,
      owner: { login: "lazynextai" },
    }),
  );
  const live = await f.call(base + "repo");
  assert.equal(live.status, 200);
  assert.equal(live.headers.has("x-lazynext-release-copy"), false);
  assert.equal((await live.json()).description, "Live description");
});

test("the dashboard reads a pinned public file without forwarding owner data or following redirects", async (t) => {
  const f = await runtime(t);
  const url = "/api/code?view=file&path=" + file;
  f.respond(() => new Response(code));
  const r = await f.call(url);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), code);
  assert.deepEqual(f.seen, [
    {
      method: "GET",
      owner: false,
      authorized: false,
      url: "https://raw.githubusercontent.com/lazynextai/Autonomous-AI-Company-OS/" + revision + "/" + file,
    },
  ]);
  f.respond(() => new Response("wrong version"));
  assert.equal((await f.call(url)).status, 409);
  f.respond(() => Response.redirect("https://example.invalid/other", 302));
  assert.equal((await f.call(url)).status, 502);
  assert.equal(f.seen.length, 1);
});

test("test checkout reads the catalogue and detail, creates once and refuses any redirect", async (t) => {
  const f = await runtime(t);
  const price = {
    type: "recurring_price",
    price: 4900,
    currency: "USD",
    payment_frequency_count: 1,
    payment_frequency_interval: "Month",
    trial_period_days: 0,
  };
  const info = { product_id: "pdt_Sample1", name: "Team", is_recurring: true };
  const address = "https://test.checkout.dodopayments.com/session/cks_Sample1";
  const root = "https://ai-company.lazynext.com/api/v1/billing/";
  const replies = [
    { items: [{ ...info, currency: "USD", price: 4900, price_detail: price }] },
    { ...info, price },
    { session_id: "cks_Sample1", checkout_url: address, mode: "test" },
  ];
  const requests = ["products", "products/pdt_Sample1", "checkout"].map((path, i) => ({
    method: i === 2 ? "POST" : "GET",
    url: root + path,
    authorized: true,
    owner: false,
  }));
  for (const stopAt of [0, 1, 2, 3]) {
    f.respond(() => {
      const i = f.seen.length - 1;
      if (i === stopAt) return Response.redirect("https://example.invalid/unexpected", 307);
      return Response.json(replies[i] ?? {});
    });
    const r = await f.call("/checkout");
    assert.equal(r.status, stopAt < 3 ? 503 : 200);
    assert.deepEqual(f.seen, requests.slice(0, stopAt + 1));
    if (stopAt === 3) assert.equal((await r.json()).checkout_url, address);
  }
});
