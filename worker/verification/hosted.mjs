// One-shot deployment of the private test bundle. This launcher accepts no
// destination URL, Worker name or database ID from a caller. Its only inputs
// are Cloudflare account authentication and the local, reviewed source.
import { randomBytes, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, rm, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { bootstrap, bundle, dir, suites } from "./bundle.mjs";
const { getPlatformProxy } = createRequire(import.meta.url)("wrangler");
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const auth = process.env.CLOUDFLARE_API_TOKEN;
if (!/^[a-f0-9]{32}$/.test(account ?? "") || !auth || process.argv.length !== 2)
  throw Error("Use scoped Cloudflare deployment credentials, with no CLI arguments");
const name = "lazynext-qa-" + randomBytes(9).toString("hex");
const secret = randomBytes(32).toString("hex");
const base = "https://api.cloudflare.com/client/v4/accounts/" + account + "/";
const check = (ok, reason) => {
  if (!ok) throw Error(reason);
};
const path = "workers/scripts/" + name;
const created = new Map();
const temp = await mkdtemp(join(tmpdir(), "lazynext-qualification-"));
const config = join(temp, "wrangler.json");
const tokenFile = join(temp, "suite.json");
let stage = "prepare",
  attempted = false,
  proxy;
const record = { started: new Date().toISOString(), name, results: {}, removed: [] };
const save = async (file, data) => writeFile(file, data, { mode: 0o600 });
const write = async (file, data) => save(file, JSON.stringify(data));
async function cf(route, method = "GET", body, optional = false) {
  const r = await fetch(base + route, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(60000),
    headers: { authorization: "Bearer " + auth, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (optional && r.status === 404) return null;
  const response = await r.json();
  if (!r.ok || response.success !== true) {
    const codes = response.errors?.map((e) => Number(e.code)).join(",") ?? "";
    throw Error("Cloudflare HTTP " + r.status + " (" + codes + ")");
  }
  return response.result;
}
function wrangler(...args) {
  // Deliberately avoid the repository's default wrangler.toml and .env.
  const cmd = resolve(dir, "../node_modules/wrangler/bin/wrangler.js");
  try {
    execFileSync(process.execPath, [cmd, ...args, "--config", config], {
      cwd: temp,
      stdio: "pipe",
      timeout: 180000,
      env: {
        ...Object.fromEntries(
          ["HOME", "PATH", "USER", "TMPDIR", "LANG", "WRANGLER_LOG_PATH"]
            .filter((k) => process.env[k])
            .map((k) => [k, process.env[k]]),
        ),
        CI: "1",
        NO_COLOR: "1",
        WRANGLER_SEND_METRICS: "false",
        CLOUDFLARE_ACCOUNT_ID: account,
        CLOUDFLARE_API_TOKEN: auth,
      },
    });
  } catch (e) {
    const codes = (String(e.stderr) + String(e.stdout)).match(/\[code:\s*\d+\]/g) ?? [];
    throw Error("Wrangler failed, exit " + e.status + " " + codes.join(" "));
  }
}
async function owns(db) {
  const expected = created.get(db.binding);
  check(
    expected === db && db.database_name === name + "-" + db.binding.toLowerCase(),
    "Resource identity changed",
  );
  const actual = await cf("d1/database/" + db.database_id);
  check(actual.name === db.database_name && actual.uuid === db.database_id, "Database identity mismatch");
}
async function cleanup() {
  const pending = [];
  try {
    await proxy?.dispose();
  } catch {
    pending.push("preview session");
  }
  if (attempted) {
    try {
      const script = await cf(path + "/settings", "GET", undefined, true);
      if (script) {
        const bindings = script.bindings ?? [];
        check(
          [...created.values()].every((db) =>
            bindings.some((b) => b.type === "d1" && b.name === db.binding && b.id === db.database_id),
          ),
          "Cannot confirm test ownership",
        );
        await cf(path, "DELETE");
        check((await cf(path + "/settings", "GET", undefined, true)) === null, "Worker still present");
      }
      record.removed.push("worker");
    } catch {
      pending.push("worker");
    }
  }
  for (const db of created.values()) {
    try {
      await owns(db);
      await cf("d1/database/" + db.database_id, "DELETE");
      record.removed.push(db.binding);
    } catch {
      pending.push(db.binding);
    }
  }
  if (created.size) {
    try {
      const remaining = await cf("d1/database?per_page=100");
      check(
        Array.isArray(remaining) &&
          remaining.length < 100 &&
          ![...created.values()].some((db) =>
            remaining.some((item) => item.uuid === db.database_id || item.name === db.database_name),
          ),
        "Database cleanup incomplete",
      );
      record.databasesRemoved = true;
    } catch {
      pending.push("database verification");
    }
  }
  await rm(temp, { recursive: true, force: true });
  record.cleanup = pending;
  return pending.length === 0;
}

try {
  const script = await bundle();
  record.hash = createHash("sha256").update(script).digest("hex");
  const baseline = await cf("d1/database?per_page=100");
  check(Array.isArray(baseline) && baseline.length < 95, "Cannot isolate new resources");
  check((await cf(path + "/settings", "GET", undefined, true)) === null, "Name collision");
  const conf = {
    name,
    main: "suite.mjs",
    compatibility_date: "2025-09-01",
    compatibility_flags: ["nodejs_compat", "enable_nodejs_fs_module"],
    workers_dev: false,
    preview_urls: false,
    observability: { enabled: false },
    d1_databases: [],
  };
  await save(join(temp, "suite.mjs"), script);
  for (const suite of suites) {
    stage = "create " + suite;
    const n = name + "-" + suite;
    check(!baseline.some((b) => b.name === n), "Test name collision");
    const fresh = await cf("d1/database", "POST", { name: n });
    check(
      fresh.name === n && /^[a-f0-9-]{36}$/.test(fresh.uuid) && !baseline.some((b) => b.uuid === fresh.uuid),
      "Database creation rejected",
    );
    const db = { binding: suite.toUpperCase(), database_name: n, database_id: fresh.uuid };
    created.set(db.binding, db);
    conf.d1_databases.push(db);
    await write(config, conf);
    stage = "initialize " + suite;
    await owns(db);
    const route = "d1/database/" + fresh.uuid + "/query";
    const schema = await cf(route, "POST", {
      sql: "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%'",
    });
    check(schema[0].results.length === 0, "Refusing to apply migrations to existing data");
    const file = join(temp, suite + ".sql");
    await save(file, (await bootstrap(suite, secret)).join(";\n") + ";\n");
    wrangler("d1", "execute", n, "--remote", "--file", file, "--yes");
    const result = await cf(route, "POST", { sql: "SELECT started FROM qualification_instance" });
    check(result[0].results[0]?.started === 0, "Missing test schema");
    console.error("Initialized disposable " + suite + " database");
  }
  stage = "deploy";
  await write(tokenFile, { SUITE_TOKEN: secret });
  attempted = true;
  wrangler("deploy", "--no-bundle", "--secrets-file", tokenFile);
  await unlink(tokenFile);
  stage = "confirm private service";
  const exposure = await cf(path + "/subdomain");
  check(exposure.enabled === false && exposure.previews_enabled === false, "Public preview must be disabled");
  const settings = await cf(path + "/settings");
  check(
    settings.bindings.every((b) => b.type === "d1" || (b.type === "secret_text" && b.name === "SUITE_TOKEN")),
    "Unexpected binding",
  );
  const deployment = await cf(path + "/deployments");
  const versions = deployment.deployments[0].versions;
  check(versions.length === 1 && versions[0].percentage === 100, "Unexpected version traffic");
  record.version = versions[0].version_id;
  record.publicIngress = false;
  const client = join(temp, "client.json");
  await write(client, {
    name: name + "-client",
    compatibility_date: "2025-09-01",
    workers_dev: false,
    preview_urls: false,
    services: [{ binding: "FIXTURE", service: name, remote: true }],
  });
  stage = "private service binding";
  proxy = await getPlatformProxy({ configPath: client, remoteBindings: true, persist: false });
  for (const suite of suites) {
    stage = "run " + suite;
    const endpoint = "https://fixture.example.invalid/" + suite;
    const call = () =>
      proxy.env.FIXTURE.fetch(endpoint, {
        method: "POST",
        headers: { "x-fixture-auth": secret },
        redirect: "manual",
      });
    const denied = await proxy.env.FIXTURE.fetch(endpoint, { method: "POST", redirect: "manual" });
    check(denied.status === 403, "Unexpected anonymous HTTP " + denied.status);
    const rejected = await proxy.env.FIXTURE.fetch(endpoint, {
      method: "POST",
      headers: { "x-fixture-auth": secret },
      body: "{}",
      redirect: "manual",
    });
    check(rejected.status === 403, "Unexpected request body accepted");
    const res = await call();
    check([200, 422].includes(res.status), "Unexpected test HTTP " + res.status);
    const row = await res.json();
    record.results[suite] = row;
    console.error(suite, row.ok ? "complete" : "failed", row.stage, Object.keys(row.http).length, "methods");
    if (row.ok) {
      check((await call()).status === 422, "Single-use receipt missing");
      row.guardsVerified = { anonymous: 403, body: 403, replay: 422 };
    }
  }
  check(
    suites.every((s) => record.results[s].ok && !record.results[s].blocked),
    "Review failed fixture",
  );
  const adapters = Object.values(record.results.connectors.connectors);
  check(
    adapters.length === 45 && adapters.every((x) => x.ok && x.accepted === 1 && x.preview === 200),
    "Incomplete receipts",
  );
  const positive = new Set(Object.values(record.results).flatMap((row) => Object.keys(row.http)));
  record.operations = {
    platform: positive.size,
    checker: Object.keys(record.results.providers.checker).length,
  };
  check(positive.size >= 142 && record.operations.checker >= 9, "Incomplete API coverage");
  record.ok = true;
} catch (err) {
  record.ok = false;
  record.failedStage = stage;
  // Record only our bounded diagnostics. Never copy command output, tokens,
  // responses, stack traces or network errors into a release artifact.
  if (/^(Cloudflare HTTP|Wrangler failed|Unexpected (?:anonymous|test) HTTP)/.test(err.message))
    record.reason = err.message;
  console.error("Qualification stopped during", stage, record.reason ?? err.name);
  process.exitCode = 1;
} finally {
  if (!(await cleanup())) {
    record.ok = false;
    process.exitCode = 1;
  }
  record.finished = new Date().toISOString();
  console.log(JSON.stringify(record));
}
