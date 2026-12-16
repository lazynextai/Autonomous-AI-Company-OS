/**
 * Exercise the real API handlers against an ephemeral loopback Worker.
 * No deployed credentials, fleet, scheduled events or upstream HTTP requests.
 * Run from the repository root in a clean checkout without company .env files.
 */
import { spawn, execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const root = fileURLToPath(new URL("../../", import.meta.url));
const python = process.argv[2] || "python3";
const apiOnly = process.argv[3] === "--api-only";
const fresh = () => randomBytes(32).toString("hex");
if (existsSync(join(root, ".env"))) {
  throw Error(
    "Use an isolated checkout without a company .env so tests load no production configuration.",
  );
}
const home = await mkdtemp(join(tmpdir(), "lazynext-platform-tests-"));
let mf;
try {
  const env = Object.fromEntries(
    [
      "PATH",
      "TMPDIR",
      "TEMP",
      "TMP",
      "SystemRoot",
      "LANG",
      "BROWSER_EXE",
      "DISPLAY",
      "CI",
      "GIT_CEILING_DIRECTORIES",
    ]
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]]),
  );
  env.HOME = home;
  env.WRANGLER_SEND_METRICS = "false";
  const config = {
    name: "lazynext-platform-tests",
    main: join(root, "worker/src/index.ts"),
    compatibility_date: "2025-09-01",
    compatibility_flags: ["nodejs_compat"],
  };
  await writeFile(join(home, "wrangler.json"), JSON.stringify(config));
  execFileSync(
    process.execPath,
    [
      join(root, "worker/node_modules/wrangler/bin/wrangler.js"),
      "deploy",
      "--config",
      join(home, "wrangler.json"),
      "--dry-run",
      "--outdir",
      join(home, "out"),
    ],
    {
      cwd: home,
      env,
      stdio: ["ignore", "inherit", "inherit"],
    },
  );
  const bundle = await readFile(join(home, "out/index.js"), "utf8");
  const internal = fresh();
  const key = "lzk_" + fresh();
  let externalAttempts = 0;
  mf = new Miniflare(
    convertV4MiniflareOptions({
      name: "lazynext-platform-tests",
      host: "127.0.0.1",
      port: 0,
      modules: true,
      script: bundle,
      resourcePersistencePath: join(home, "databases"),
      isolatedResourcePersistencePath: join(home, "isolated"),
      resourceTmpPath: join(home, "resources"),
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags,
      bindings: { API_TOKEN: internal },
      kvNamespaces: ["EPHEMERAL"],
      d1Databases: { DB: "disposable-" + fresh().slice(0, 12) },
      outboundService: () => {
        externalAttempts++;
        return new Response("No external services in the local test.", { status: 503 });
      },
    }),
  );
  const origin = (await mf.ready).origin;
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error("Local binding required.");
  const db = await mf.getD1Database("DB");
  const folder = join(root, "db/migrations");
  const files = (await readdir(folder)).filter((n) => n.endsWith(".sql")).sort();
  for (const name of files) {
    const sql = (await readFile(join(folder, name), "utf8")).replace(/^\s*--.*$/gm, "");
    // Every current platform migration consists solely of top-level DDL/DML.
    // One statement per prepare keeps comments and multiline column lists intact.
    const queries = sql
      .split(/;(?=\s*(?:CREATE|INSERT|DROP|ALTER|$))/i)
      .map((s) => s.trim())
      .filter(Boolean);
    await db.batch(queries.map((q) => db.prepare(q)));
  }
  await db
    .prepare("INSERT INTO api_keys(key_hash,key_prefix,name,scopes) VALUES(?,?,?,?)")
    .bind(createHash("sha256").update(key).digest("hex"), key.slice(0, 12), "Local test", "read")
    .run();
  Object.assign(env, {
    HOME: home,
    PYTHONPATH: root,
    PYTHONDONTWRITEBYTECODE: "1",
    NO_PROXY: "127.0.0.1,localhost",
    CLOUDFLARE_API_URL: origin,
    CLOUDFLARE_API_TOKEN: internal,
    LAZYNEXT_API_URL: origin,
    LAZYNEXT_API_KEY: key,
    WRANGLER_SEND_METRICS: "false",
    NEXT_TELEMETRY_DISABLED: "1",
  });
  console.log(`Local OS with ${files.length} migration files, a temporary owner and read-only key.`);
  const paths = apiOnly ? ["tests/e2e", "tests/integration"] : ["tests/"];
  const status = await new Promise((resolve, reject) => {
    const child = spawn(python, ["-m", "pytest", ...paths, "-q", "--tb=short", "--disable-warnings"], {
      cwd: root,
      env,
      stdio: ["ignore", "inherit", "inherit"],
    });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
  if (externalAttempts)
    throw Error("A Worker operation attempted to call an external provider. All attempts were refused.");
  process.exitCode = status;
} finally {
  await mf?.dispose();
  await rm(home, { recursive: true, force: true });
}
