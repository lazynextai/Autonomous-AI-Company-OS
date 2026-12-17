import { build } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFile, readdir } from "node:fs/promises";
import { createHmac } from "node:crypto";
export const dir = dirname(fileURLToPath(import.meta.url));
export const suites = ["core", "providers", "connectors"];

export async function bundle() {
  const result = await build({
    absWorkingDir: dir,
    entryPoints: ["suite.mjs"],
    target: "es2022",
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    mainFields: ["browser", "module", "main"],
    conditions: ["workerd", "worker", "browser"],
    inject: [join(dir, "network.mjs")],
    external: ["node:*", "cloudflare:*"],
    legalComments: "none",
  });
  const source = result.outputFiles[0].text;
  if (!source.includes("No test receiver installed") || !source.includes("External WebSocket disabled"))
    throw Error("Qualification transport missing");
  return source;
}

export async function bootstrap(suite, token) {
  if (!suites.includes(suite) || !/^[a-f0-9]{64}$/.test(token)) throw Error("Fresh suite required");
  const root = join(dir, "../../db/migrations");
  const queries = [];
  for (const file of (await readdir(root)).filter((n) => n.endsWith(".sql")).sort()) {
    const sql = (await readFile(join(root, file), "utf8")).replace(/^\s*--.*$/gm, "");
    queries.push(
      ...sql
        .split(/;(?=\s*(?:CREATE|INSERT|DROP|ALTER|$))/i)
        .map((s) => s.trim())
        .filter(Boolean),
    );
  }
  const marker = createHmac("sha256", token).update(suite).digest("hex");
  return [
    ...queries,
    "CREATE TABLE qualification_instance(tag TEXT PRIMARY KEY, started INTEGER NOT NULL)",
    `INSERT INTO qualification_instance VALUES('${marker}',0)`,
  ];
}
