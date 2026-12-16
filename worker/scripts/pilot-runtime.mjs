// Local fixtures only. Never load .env, wrangler.toml or live bindings.
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

export const roles = {
  operator: "DELIVERY_OPERATOR_TOKEN", reviewer: "DELIVERY_REVIEWER_TOKEN",
  browser: "DELIVERY_BROWSER_TOKEN", receiver: "DELIVERY_RECEIPT_TOKEN",
};
const generated = () => randomBytes(32).toString("hex");
let script;
export async function pilot(settings = {}, { seed, database = "isolated-fixture" } = {}) {
  if (!script) {
    const built = await build({
      entryPoints: [fileURLToPath(new URL("../src/delivery-worker.ts", import.meta.url))],
      bundle: true, format: "esm", write: false, target: "es2022", platform: "browser",
    });
    script = built.outputFiles[0].text;
  }
  const bindings = {
    DELIVERY_MODE: "fixture", DELIVERY_SPACE: "agency-a", DELIVERY_WINDOW_SECONDS: "1",
    DELIVERY_PREVIEW_ORIGIN: "http://127.0.0.1:39901", DELIVERY_DESTINATION: "qa-list",
    DELIVERY_REVIEWER: "review-1", DELIVERY_RUN_LIMIT: "20",
    ...Object.fromEntries(Object.values(roles).map(k => [k, generated()])), ...settings,
  };
  const storage = await mkdtemp(join(tmpdir(), "lazynext-delivery-"));
  let mf;
  const close = async () => {
    try { await mf?.dispose(); }
    finally { await rm(storage, { force: true, recursive: true }); }
  };
  try {
    mf = new Miniflare(convertV4MiniflareOptions({
      host: "127.0.0.1", port: 0, name: "delivery-fixture", modules: true, script,
      resourcePersistencePath: join(storage, "resources"),
      isolatedResourcePersistencePath: join(storage, "isolated"),
      resourceTmpPath: join(storage, "tmp"),
      compatibilityDate: "2025-10-01", bindings, d1Databases: { DELIVERY_DB: database + "-" + generated().slice(0, 12) },
    }));
    const db = await mf.getD1Database("DELIVERY_DB");
    const schema = await readFile(new URL("../../db/delivery/001_pilot.sql", import.meta.url), "utf8");
    for (const stmt of schema.replace(/^--.*$/gm, "").split(/;(?=\s*(?:CREATE|$))/).map(x => x.trim()).filter(Boolean)) {
      await db.prepare(stmt).run();
    }
    if (seed) await seed(db);
    const url = (await mf.ready).origin;
    return {
      url, mf, db, bindings, close,
      request(role, path, data, overrides = {}) {
        const token = bindings[roles[role]] ?? "invalid";
        return mf.dispatchFetch(url + "/delivery/" + path, {
          method: data === undefined ? "GET" : "POST",
          headers: { authorization: "Bearer " + token, "content-type": "application/json" },
          body: data === undefined ? undefined : JSON.stringify(data), ...overrides,
        });
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
