// Check the compiled dashboard locally before an upload. Only the public
// release copy is supplied to this process. All network replies are fixtures.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const [file, revision] = process.argv.slice(2);
const copy = JSON.parse(process.env.EXPECTED_PUBLIC_COPY);
assert.match(revision, /^[0-9a-f]{40}$/);
assert.equal(copy.revision, revision);
assert.equal(copy.commits[0].sha, revision);
const host = "dashboard.lazynext.com";
const base = "https://api.github.com/repos/lazynextai/Autonomous-AI-Company-OS";
const config = await readFile(new URL("../../dashboard/wrangler.toml", import.meta.url), "utf8");
const date = config.match(/^compatibility_date\s*=\s*"([\d-]+)"/m)[1];
const flags = JSON.parse(config.match(/^compatibility_flags\s*=\s*(\[.*\])/m)[1]);
const token = randomBytes(32).toString("hex");
const temp = await mkdtemp(join(tmpdir(), "ln-copy-"));
let runtime;
const calls = [];
try {
  const refuse = () => {
    calls.push("unexpected");
    return new Response(null, { status: 403 });
  };
  function github(req) {
    if (req.method !== "GET" || req.headers.has("cookie") || req.headers.has("authorization")) return refuse();
    calls.push(req.url);
    if (req.url === base + "/readme") return new Response("Live text");
    return new Response(null, { status: 503 });
  }
  runtime = new Miniflare(
    await convertV4MiniflareOptions({
      port: 0,
      host: "127.0.0.1",
      resourcePersistencePath: join(temp, "resources"),
      isolatedResourcePersistencePath: join(temp, "isolated"),
      resourceTmpPath: join(temp, "tmp"),
      workers: [
        {
          name: "local",
          modules: true,
          compatibilityDate: date,
          serviceBindings: { DASH: "dashboard" },
          // Forward only to the local bundle with the dashboard's normal Host.
          script: `export default {async fetch(req, env) {
            const request = new Request(req);
            request.headers.set("Host", "dashboard.lazynext.com");
            return env.DASH.fetch(request);
          }}`,
          outboundService: refuse,
        },
        {
          name: "dashboard",
          modules: true,
          compatibilityDate: date,
          compatibilityFlags: flags,
          script: await readFile(file, "utf8"),
          bindings: { DASHBOARD_SESSION_TOKEN: token, DELIVERY_MODE: "rehearsal" },
          serviceBindings: { COMPANY_API: refuse, ASSETS: refuse },
          outboundService: github,
        },
      ],
    }),
  );
  async function check(query) {
    const url = "https://" + host + "/api/code?" + query;
    assert.equal((await runtime.dispatchFetch(url)).status, 401);
    const result = await runtime.dispatchFetch(url, { headers: { cookie: "lazynext_session=" + token } });
    assert.equal(result.status, 200);
    const flags = result.headers.get("cache-control")?.split(/,\s*/) || [];
    assert.ok(flags.includes("private") && flags.includes("no-store"));
    return result;
  }
  const release = await check("view=release");
  assert.ok(isDeepStrictEqual(await release.json(), copy));
  assert.equal(calls.length, 0);
  for (const part of ["repo", "commits", "languages", "readme"]) {
    const value = await check("repo=Autonomous-AI-Company-OS&view=" + part);
    if (part === "readme") {
      assert.equal(await value.text(), "Live text");
      assert.equal(value.headers.has("x-lazynext-release-copy"), false);
    } else {
      assert.equal(value.headers.get("x-lazynext-release-copy"), copy.saved);
      assert.ok(isDeepStrictEqual(await value.json(), copy[part]));
    }
  }
  assert.deepEqual(calls, [base, base + "/commits?per_page=10", base + "/languages", base + "/readme"]);
  console.log("Approved project copy matches the private dashboard.");
} finally {
  try {
    await runtime?.dispose();
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
