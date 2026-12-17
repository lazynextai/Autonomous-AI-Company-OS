// This service has no public route. Only predefined suites are callable.
// The caller supplies no target URL, SQL, business records or provider keys.
import { randomBytes, createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import platform from "../src/index.ts";
import checker from "../../products/accessibility-checker/worker.js";
import { withReceiver } from "./network.mjs";
import { core } from "./core.mjs";
import { connectors } from "./connectors.mjs";
import { providers } from "./providers.mjs";
const fresh = () => randomBytes(32).toString("hex");
const origin = "https://platform.example.invalid";
const internal = () => "fixture-" + fresh();

// A request-local KV substitute makes expiration and single-use tests
// deterministic. Relational reads and writes use the bound temporary D1.
function kv() {
  const entries = new Map();
  return {
    async put(key, value, opts = {}) {
      if (ArrayBuffer.isView(value))
        value = new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice().buffer;
      if (typeof value !== "string" && !(value instanceof ArrayBuffer)) throw Error("Unsupported KV type");
      entries.set(key, {
        value,
        expires: opts.expirationTtl ? Date.now() + opts.expirationTtl * 1000 : Infinity,
      });
    },
    async get(key, type) {
      const item = entries.get(key);
      if (!item || item.expires <= Date.now()) return null;
      const mode = type?.type ?? type;
      const bytes = typeof item.value === "string" ? new TextEncoder().encode(item.value).buffer : item.value;
      if (mode === "arrayBuffer") return bytes.slice(0);
      const text = new TextDecoder().decode(bytes);
      return mode === "json" ? JSON.parse(text) : text;
    },
    async delete(key) {
      entries.delete(key);
    },
    async list({ prefix = "" } = {}) {
      return {
        keys: [...entries.keys()].filter((name) => name.startsWith(prefix)).map((name) => ({ name })),
        list_complete: true,
      };
    },
  };
}

async function run(suite, db, state) {
  const store = kv(),
    auth = internal(),
    key = "lzk_" + fresh();
  const env = { DB: db, EPHEMERAL: store, API_TOKEN: auth };
  const held = [];
  const ctx = { waitUntil: (promise) => held.push(Promise.resolve(promise)), passThroughOnException() {} };
  await db
    .prepare("INSERT INTO api_keys(key_hash,key_prefix,name,scopes,rate_limit_rpm) VALUES(?,?,?,?,500)")
    .bind(
      createHash("sha256").update(key).digest("hex"),
      key.slice(0, 12),
      "Ephemeral test",
      "read,write,admin",
    )
    .run();
  const request = async (url, init) => {
    if (new URL(url).origin !== origin) throw Error("Unexpected test origin");
    const result = await platform.fetch(new Request(url, init), env, ctx);
    while (held.length) await Promise.all(held.splice(0));
    return result;
  };
  const docs = (await (await request(origin + "/api/v1/openapi.json")).json()).paths;
  const args = {
    db,
    store,
    env,
    fresh,
    internal: auth,
    key,
    origin,
    request,
    docs,
    state,
    checker,
    withReceiver,
  };
  function deny() {
    state.blocked++;
    throw Error("Unexpected provider request");
  }
  if (suite === "providers") return providers(args);
  if (suite === "connectors") return withReceiver(deny, () => connectors(args));
  return withReceiver(deny, () => core(args));
}

export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    const given = Buffer.from(request.headers.get("x-fixture-auth") ?? "");
    const expected = Buffer.from(env.SUITE_TOKEN ?? "");
    if (
      expected.length !== 64 ||
      given.length !== 64 ||
      !timingSafeEqual(given, expected) ||
      request.method !== "POST" ||
      request.headers.has("transfer-encoding") ||
      Number(request.headers.get("content-length") ?? "0") !== 0 ||
      u.search ||
      !/^\/(core|providers|connectors)$/.test(u.pathname)
    )
      return new Response(null, { status: 403 });
    const suite = u.pathname.slice(1);
    const state = { suite, stage: "verify fresh test database", blocked: 0, checks: {}, http: {} };
    try {
      const db = env[suite.toUpperCase()];
      // Provisioning writes a random marker only in a newly created database.
      // A missing marker rejects the entire run before any application write.
      const marker = createHmac("sha256", env.SUITE_TOKEN).update(suite).digest("hex");
      const row = await db.prepare("SELECT tag,started FROM qualification_instance").first();
      if (row?.tag !== marker || row.started) throw Error("Missing test marker");
      const start = await db
        .prepare("UPDATE qualification_instance SET started=1 WHERE tag=? AND started=0")
        .bind(marker)
        .run();
      if (start.meta.changes !== 1) throw Error("Fixture already consumed");
      await run(suite, db, state);
      if (state.blocked) throw Error("Unexpected requests");
      return Response.json({ ...state, stage: "complete", ok: true });
    } catch (e) {
      // Omit thrown messages, URLs and bodies even though every value is synthetic.
      return Response.json(
        {
          ...state,
          ok: false,
          kind: e?.name,
          line: e?.stack
            ?.split("\n")
            .slice(1, 4)
            .map((s) => s.match(/:(\d+):\d+\)?$/)?.[1] ?? "-"),
        },
        { status: 422 },
      );
    }
  },
};
