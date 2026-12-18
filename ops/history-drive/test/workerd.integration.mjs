// Run with worker/node_modules available. The test uses a temporary Worker
// with synthetic bindings and rejects any unexpected network access.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { deliver } from "../index.mjs";
import { generateHybridIdentity, identityToRecipient } from "age-encryption";
import { sha } from "../src/safety.mjs";
import { google, setup, untar, tick } from "./fakes.mjs";
import { Decrypter } from "age-encryption";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
const load = createRequire(new URL("../../../worker/package.json", import.meta.url));
const { Miniflare, Log, LogLevel, convertV4MiniflareOptions } = load("miniflare");
const { build } = load("esbuild");
const root = fileURLToPath(new URL("../", import.meta.url));
const glue = `
  import { deliver } from "./index.mjs";
  import { setup } from "./test/fakes.mjs";
  export default {async fetch(req,env) {
    try {
      const {env:sample,blobs}=await setup();
      for (const [k,v] of blobs)await env.MEDIA.put(k,v);
      const now=Date.now();
      const proof=await deliver({...sample,MEDIA:env.MEDIA,DB:env.DB,RECIPIENT:env.PUBLIC,
        RECIPIENT_SHA256:env.PIN},"run-1-1",now);
      return new Response(proof.sha256);
    } catch(e) {return new Response(String(e.name)+" "+String(e.message).slice(0,180),{status:500});}
  }};
`;
test("Cloudflare Worker runs full encryption, source reads and resumable delivery without external access", async (t) => {
  const { outputFiles } = await build({
    stdin: { contents: glue, resolveDir: root },
    bundle: true,
    platform: "neutral",
    conditions: ["worker", "browser"],
    mainFields: ["module", "main"],
    external: ["node:*"],
    format: "esm",
    write: false,
  });
  const key = await generateHybridIdentity();
  const recipient = await identityToRecipient(key);
  const dir = await mkdtemp(join(tmpdir(), "history-provider-test-"));
  // Intercept only at workerd's network boundary. Injecting a mock function
  // into deliver() would skip the production runtime's native fetch calling convention.
  const drive = google();
  const mf = new Miniflare({
    ...convertV4MiniflareOptions({
      modules: true,
      script: outputFiles[0].text,
      host: "127.0.0.1",
      port: 0,
      compatibilityDate: "2026-10-01",
      compatibilityFlags: ["nodejs_compat"],
      log: new Log(LogLevel.ERROR),
      bindings: { PUBLIC: recipient, PIN: sha(recipient) },
      r2Buckets: ["MEDIA"],
      d1Databases: ["DB"],
      outboundService: async (req) => {
        const url = new URL(req.url);
        assert.equal(url.protocol, "https:");
        assert.ok(["www.googleapis.com", "oauth2.googleapis.com"].includes(url.hostname));
        const opts = { method: req.method, headers: req.headers, redirect: "manual" };
        if (req.method === "PUT") opts.body = new Uint8Array(await req.arrayBuffer());
        if (req.method === "POST") opts.body = await req.text();
        const reply = await drive.fetch(url.toString(), opts);
        return new Response(await reply.arrayBuffer(), { status: reply.status, headers: reply.headers });
      },
    }),
    resourcePersistencePath: dir,
  });
  t.after(async () => {
    await mf.dispose();
    await rm(dir, { recursive: true, force: true });
  });
  const db = await mf.getD1Database("DB");
  await db.exec(
    "CREATE TABLE social_posts(id INTEGER,connector TEXT,status TEXT,created_at INTEGER,posted_at INTEGER,payload TEXT);",
  );
  await db.exec(
    "CREATE TABLE email_campaigns(id INTEGER,subject TEXT,name TEXT,html TEXT,status TEXT,created_at TEXT,updated_at TEXT,sent_at TEXT);",
  );
  for (const [idx, payload] of [
    { text: "workerd draft" },
    { text: "not eligible", to: "test@example.invalid" },
    { text: "not eligible", visibility: "direct" },
    { text: "not eligible", visibility: " PrIVAtE " },
    { text: "not eligible", private: true },
    { text: "not eligible", deleted_at: tick },
    { text: "not eligible", recipients: ["owner"] },
    { text: "not eligible", visibility: "followers" },
    { text: "not eligible" },
  ].entries()) {
    await db
      .prepare("INSERT INTO social_posts VALUES(?,?,?,?,?,?)")
      .bind(idx + 1, idx === 8 ? "whatsapp" : "bluesky", "queued", tick, null, JSON.stringify(payload))
      .run();
  }
  const response = await mf.dispatchFetch("https://example.invalid/fixture");
  if (!response.ok) assert.fail(await response.text());
  const d = new Decrypter();
  d.addIdentity(key);
  assert.equal(await response.text(), sha(drive.stored));
  assert.equal(drive.uploads, 1);
  assert.equal(drive.slices.length, 2);
  const plain = await d.decrypt(new Uint8Array(drive.stored));
  const files = untar(plain);
  assert.match(files["History.txt"].toString("utf8"), /workerd draft/);
  assert.doesNotMatch(files["History.txt"].toString("utf8"), /not eligible/);
  assert.equal(JSON.parse(files["Records.json"]).entries.length, 7);
});

test("the enrolled reader can check a sealed file through workerd, without a real network", async () => {
  const endpoint = "https://lazynext-history-drive.dry-hall-6a50.workers.dev/v1/offline";
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pin = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url").toString("hex");
  const { env } = await setup();
  const batch = "run-987654-1";
  const now = new Date();
  const drive = google({ file: { createdTime: now.toISOString() } });
  await deliver(env, batch, tick, drive.fetch);
  const { outputFiles } = await build({
    entryPoints: [join(root, "index.mjs")], bundle: true, platform: "neutral", write: false,
    conditions: ["worker", "browser"], mainFields: ["module", "main"], format: "esm", external: ["node:*"],
  });
  const dir = await mkdtemp(join(tmpdir(), "history-device-test-"));
  const mf = new Miniflare({
    ...convertV4MiniflareOptions({
      modules: true, script: outputFiles[0].text, host: "127.0.0.1", port: 0,
      compatibilityDate: "2026-10-01", compatibilityFlags: ["nodejs_compat"],
      log: new Log(LogLevel.ERROR),
      bindings: {
        OFFLINE_READER: pin + ":" + (Math.floor(now.getTime() / 1000) - 120),
        HISTORY_CONNECTION: env.HISTORY_CONNECTION,
      },
      outboundService: async (req) => {
        const target = new URL(req.url);
        assert.ok(["www.googleapis.com", "oauth2.googleapis.com"].includes(target.hostname));
        if (target.pathname === "/drive/v3/files") return Response.json({files: [drive.file]});
        return drive.fetch(req.url, { method: req.method, headers: req.headers, redirect: "manual" });
      },
    }),
    resourcePersistencePath: dir,
  });
  try {
    async function read(target) {
      const nonce = randomBytes(16).toString("hex");
      const time = Math.floor(Date.now() / 1000);
      const data = ["history-offline-v1", "POST", endpoint, time, nonce, target].join("\n");
      const sig = sign(null, Buffer.from(data), privateKey).toString("hex");
      const authorization = "Device " + [time, nonce, target, sig].join(".");
      return mf.dispatchFetch(endpoint, {method: "POST", headers: {authorization}});
    }
    assert.equal((await mf.dispatchFetch(endpoint, {method:"POST"})).status, 404);
    const result = await read(now.toISOString().slice(0, 10));
    assert.equal(result.status, 200);
    const { entries } = await result.json();
    assert.equal(entries[0].batch, batch);
    const file = await read(batch);
    assert.equal(file.status, 200);
    assert.equal(sha(new Uint8Array(await file.arrayBuffer())), entries[0].sha256);
    assert.equal(drive.uploads, 1);
  } finally {
    await mf.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
