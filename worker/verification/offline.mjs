import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap, bundle, suites } from "./bundle.mjs";

const tmp = await mkdtemp(join(tmpdir(), "lazynext-private-fixtures-"));
const secret = randomBytes(32).toString("hex");
const selected = process.argv.length > 2 ? process.argv.slice(2) : suites;
if (!selected.every((s) => suites.includes(s))) throw Error("Unknown suite");
let sandbox,
  blocked = 0;
try {
  const script = await bundle();
  if (process.env.REVIEW_BUNDLE) await writeFile(process.env.REVIEW_BUNDLE, script, { mode: 0o600 });
  sandbox = new Miniflare(
    convertV4MiniflareOptions({
      name: "qualification-test",
      host: "127.0.0.1",
      port: 0,
      modules: true,
      script,
      resourcePersistencePath: join(tmp, "db"),
      isolatedResourcePersistencePath: join(tmp, "isolated"),
      resourceTmpPath: join(tmp, "resources"),
      compatibilityDate: "2025-09-01",
      // This direct test bundle imports the browser library without Wrangler’s shims.
      compatibilityFlags: ["nodejs_compat", "enable_nodejs_fs_module"],
      bindings: { SUITE_TOKEN: secret },
      d1Databases: Object.fromEntries(selected.map((x) => [x.toUpperCase(), x])),
      outboundService: () => {
        blocked++;
        return new Response(null, { status: 503 });
      },
    }),
  );
  const base = (await sandbox.ready).origin;
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw Error("Local preview required");
  for (const suite of selected) {
    const db = await sandbox.getD1Database(suite.toUpperCase());
    const schema = await bootstrap(suite, secret);
    for (let i = 0; i < schema.length; i += 40)
      await db.batch(schema.slice(i, i + 40).map((q) => db.prepare(q)));
    const call = () => fetch(base + "/" + suite, { method: "POST", headers: { "x-fixture-auth": secret } });
    if ((await fetch(base + "/" + suite, { method: "POST" })).status !== 403)
      throw Error("Missing authentication");
    if (
      (await fetch(base + "/" + suite, { method: "POST", headers: { "x-fixture-auth": secret }, body: "{}" }))
        .status !== 403
    )
      throw Error("Unexpected request body accepted");
    const result = await call();
    if (result.status === 403) throw Error("Rejected fixture request");
    const row = await result.json();
    const failed = Object.entries(row.connectors ?? {}).filter(([k, item]) => !item.ok);
    console.log(
      suite,
      result.status,
      row.stage,
      row.kind ?? "",
      row.line ?? "",
      row.failure ?? "",
      failed,
      Object.keys(row.http).length,
      "API methods",
      row.receipts ?? {},
      row.blocked,
      "blocked in test",
      blocked,
      "at transport",
    );
    if (!row.ok || blocked) {
      process.exitCode = 1;
      continue;
    }
    if ((await call()).status !== 422) throw Error("Fixture reuse allowed");
  }
} finally {
  await sandbox?.dispose();
  await rm(tmp, { recursive: true, force: true });
}
