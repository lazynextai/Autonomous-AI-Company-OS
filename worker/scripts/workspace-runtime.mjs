// In-memory credentials and throwaway D1. The public Worker is always first.
// No HTTP endpoint on the local listener mints passes or supplies test proof.
import { build } from "esbuild";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

export const origin = "https://workspace.lazynext.com";
export const dashboard = "https://dashboard.lazynext.com";
const paths = (file) => fileURLToPath(new URL("../../" + file, import.meta.url));
const built = new Map();
async function bundle(name) {
  if (!built.has(name))
    built.set(
      name,
      build({
        entryPoints: [paths("worker/src/" + name + "-worker.ts")],
        format: "esm",
        bundle: true,
        platform: "browser",
        external: ["cloudflare:workers"],
        target: "es2022",
        write: false,
      }),
    );
  return (await built.get(name)).outputFiles[0].text;
}
async function schema(db, file) {
  const sql = (await readFile(paths("db/" + file), "utf8")).replace(/^--.*$/gm, "");
  for (const statement of sql
    .split(/;(?=\s*(?:CREATE|$))/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    await db.prepare(statement).run();
  }
}
const secret = () => randomBytes(32).toString("hex");
export async function workspace({ ai = true, pilotCompany, controlCompany = pilotCompany, practiceBuild } = {}) {
  const storage = await mkdtemp(join(tmpdir(), "ln-workspace-"));
  let mf;
  const close = async () => {
    try {
      await mf?.dispose();
    } finally {
      await rm(storage, { recursive: true, force: true });
    }
  };
  const tokens = { operator: secret(), browser: secret(), reviewer: secret(), receiver: secret() };
  let external = 0;
  const base = {
    modules: true,
    compatibilityDate: "2025-10-01",
    outboundService: () => {
      external++;
      return new Response("External connections disabled", { status: 503 });
    },
  };
  try {
    mf = new Miniflare(
      convertV4MiniflareOptions({
        port: 0,
        host: "127.0.0.1",
        resourcePersistencePath: join(storage, "resources"),
        isolatedResourcePersistencePath: join(storage, "isolated"),
        resourceTmpPath: join(storage, "tmp"),
        workers: [
          {
            ...base,
            name: "workspace",
            script: await bundle("workspace"),
            d1Databases: { WORK_DB: "work" },
            bindings: {
              WORKSPACE_AI: ai ? "enabled" : "disabled",
              ...(practiceBuild ? { PRACTICE_BUILD: practiceBuild } : {}),
              ...(pilotCompany
                ? {
                    PILOT_COMPANY: pilotCompany,
                    PILOT_CONTROL_SPACE: "test-space",
                  }
                : {}),
            },
            serviceBindings: {
              ...(pilotCompany
                ? { PILOT_PROOF: { name: "rehearsal", entrypoint: "PilotProof" } }
                : { RECEIPTS: { name: "rehearsal", entrypoint: "WorkspaceReceipts" } }),
              AI: { name: "helper", entrypoint: "Model" },
              ASSETS: async (request) => {
                const url = new URL(request.url);
                const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
                if (!/^[a-z]+\.(html|js|css|txt|png)$/.test(name)) return new Response("", { status: 404 });
                const type = {
                  html: "text/html",
                  js: "application/javascript",
                  css: "text/css",
                  png: "image/png",
                  txt: "text/plain",
                };
                return new Response(await readFile(paths("workspace/public/" + name)), {
                  headers: { "content-type": type[name.split(".")[1]] },
                });
              },
            },
          },
          {
            ...base,
            name: "rehearsal",
            script: await bundle(pilotCompany ? "pilot-proof" : "rehearsal"),
            d1Databases: { DELIVERY_DB: "delivery" },
            bindings: {
              DELIVERY_MODE: pilotCompany ? "pilot" : "fixture",
              DELIVERY_SPACE: "test-space",
              DELIVERY_WINDOW_SECONDS: pilotCompany ? "5" : "1",
              ...(pilotCompany ? { PILOT_COMPANY: controlCompany } : {}),
              DELIVERY_PREVIEW_ORIGIN: pilotCompany ? "https://preview.example.invalid" : "http://127.0.0.1:39901",
              DELIVERY_DESTINATION: "test-list",
              DELIVERY_REVIEWER: "review-1",
              DELIVERY_RUN_LIMIT: "10",
              DELIVERY_OPERATOR_TOKEN: tokens.operator,
              DELIVERY_BROWSER_TOKEN: tokens.browser,
              DELIVERY_REVIEWER_TOKEN: tokens.reviewer,
              DELIVERY_RECEIPT_TOKEN: tokens.receiver,
            },
          },
          {
            ...base,
            name: "helper",
            serviceBindings: { OWNER: { name: "workspace", entrypoint: "WorkspaceOwner" } },
            script:
              'import { WorkerEntrypoint } from "cloudflare:workers";' +
              "export class Model extends WorkerEntrypoint { async run(name,body) {" +
              'if (body.messages[1].content.includes("simulate outage")) throw new Error("test");' +
              'return {response:"Practice suggestion. Review before use. "+body.messages[1].content}; }}' +
              "export default { async fetch(r,env) {return new Response(await env.OWNER.open())} };",
          },
        ],
      }),
    );
    const db = await mf.getD1Database("WORK_DB", "workspace");
    const receipts = await mf.getD1Database("DELIVERY_DB", "rehearsal");
    await schema(db, "workspace/001_workspace.sql");
    await schema(receipts, "delivery/001_pilot.sql");
    const helper = await mf.getWorker("helper");
    const control = await mf.getWorker("rehearsal");
    const pass = async () => {
      const response = await helper.fetch("https://private.invalid/");
      if (!response.ok) throw Error("Test owner binding unavailable");
      return response.text();
    };
    const send = (path, options = {}) => mf.dispatchFetch(origin + path, options);
    const call = (path, cookie, data, overrides = {}) => {
      const owner = path === "/api/open";
      const post = data !== undefined;
      return send(path, {
        method: post ? "POST" : "GET",
        headers: {
          ...(post
            ? { "content-type": owner ? "text/plain" : "application/json", origin: owner ? dashboard : origin }
            : {}),
          "sec-fetch-site": owner ? "same-site" : "same-origin",
          ...(cookie ? { cookie } : {}),
          ...overrides,
        },
        body: post ? JSON.stringify(data) : undefined,
      });
    };
    const login = async (code) => {
      const response = await call(code ? "/api/join" : "/api/open", null, { code: code || (await pass()) });
      if (!response.ok) throw Error("Sign-in failed: " + response.status);
      return response.headers.get("set-cookie").split(";")[0];
    };
    const delivery = async (role, id, action, revision, data) => {
      const res = await control.fetch("https://delivery.internal/delivery/tickets/" + id, {
        method: action ? "POST" : "GET",
        headers: { authorization: "Bearer " + tokens[role], "content-type": "application/json" },
        body: action ? JSON.stringify({ action, revision, data, operation: randomUUID() }) : undefined,
      });
      const value = await res.json();
      if (!res.ok) throw Error("Test check: " + res.status + " " + value.error);
      return value;
    };
    return { db, receipts, close, pass, send, call, login, delivery, external: () => external };
  } catch (e) {
    await close();
    throw e;
  }
}
