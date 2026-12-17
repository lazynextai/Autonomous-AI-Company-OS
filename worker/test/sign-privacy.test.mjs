import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { loadModule, fakeDb, fakeKv } from "./helpers/lift.mjs";

const api = loadModule("sign_links.ts", {}, [
  "readyForSigning", "issuedToken", "acceptsToken", "privateHeaders",
]);
const fresh = () => randomBytes(32).toString("hex");
const key = fresh();
const document = "<p>Offline rehearsal only</p>";
const hash = createHash("sha256").update(document).digest("hex");
const template = {
  id: 1, public_id: randomUUID(), token: "v2:" + randomUUID(), signer_email: "local@example.invalid",
  title: "Private example", status: "pending", doc_hash: hash, audit: "[]",
};

function fixture({ row = template, body = document, claim = 1, brokenArchive = false } = {}) {
  const snapshot = { ...row };
  const db = fakeDb([
    { match: /FROM sign_requests/, handle: () => ({ ...snapshot }) },
    { match: /UPDATE sign_requests SET status = 'completed'/, handle: (_, args) => {
      if (claim === 1) {
        const [signed_name, signed_at, signer_ip, signer_ua] = args;
        Object.assign(snapshot, { signed_name, signed_at, signer_ip, signer_ua, status: "completed" });
      }
      return { success: true, meta: { changes: claim } };
    } },
  ]);
  const store = fakeKv();
  const put = store.put.bind(store);
  store.put = async (name, value) => {
    if (brokenArchive && name.endsWith(":cert")) throw new Error("offline fixture");
    return put(name, value);
  };
  const get = store.get.bind(store);
  store.get = (name, type) => {
    if (!name.endsWith(":doc")) return get(name);
    assert.equal(type, "arrayBuffer");
    return body === null ? null : new TextEncoder().encode(body).buffer;
  };
  const env = { DB: db, EPHEMERAL: store, SIGN_LINK_SECRET: key };
  const receipts = [];
  const sign = loadModule("sign.ts", {
    ...api,
    json: (data, status = 200, headers) => Response.json(data, { status, headers }),
    brevoSend: async () => { receipts.push("test inbox"); return { ok: true }; },
    publishToBus: async () => { receipts.push("local event"); },
  }, ["handleSignPublic", "createSignRequest"]);
  const request = async (method, token, options = {}) => {
    const url = new URL("https://fixture.invalid/sign/" + row.public_id + (options.cert ? "/certificate" : ""));
    const init = { method };
    if (method === "POST") init.body = JSON.stringify({ t: token, name: "Test Fixture", consent: true, ...options.data });
    else url.searchParams.set("t", token);
    return sign.handleSignPublic(new Request(url, init), env, {}, url.pathname, url);
  };
  return { db, env, sign, request, snapshot, receipts };
}

test("signing proof binds the request, signer and frozen document to the separate key", async () => {
  const token = await api.issuedToken(key, template);
  assert.equal(await api.acceptsToken(key, template, token), true);
  assert.equal(await api.acceptsToken(fresh(), template, token), false);
  for (const changed of [{ public_id: randomUUID() }, { signer_email: "other@example.invalid" },
    { doc_hash: fresh() }, { token: "v2:" + randomUUID() }]) {
    assert.equal(await api.acceptsToken(key, { ...template, ...changed }, token), false);
  }
  assert.equal(await api.acceptsToken(key, template, template.token), false);
  for (const missing of [undefined, "", "wrong"]) {
    assert.equal(await api.acceptsToken(missing, template, token), false);
    const { env, sign, receipts, db } = fixture();
    env.SIGN_LINK_SECRET = missing;
    const r = await sign.createSignRequest(env, {}, { title: "Test", signer_email: template.signer_email, doc_text: "Practice" }, "fixture");
    assert.equal(r.status, 503);
    assert.equal(receipts.length + db.calls.length, 0);
  }
});

test("preserve an existing invitation without accepting a new nonce as an invitation", async () => {
  const legacy = { ...template, token: randomUUID() + fresh().slice(0, 32) };
  assert.equal(await api.issuedToken(key, legacy), legacy.token);
  assert.equal(await api.acceptsToken(key, legacy, legacy.token), true);
  assert.equal(await api.acceptsToken(key, legacy, template.token), false);
  assert.equal(await api.acceptsToken(key, template, template.token), false);
});

test("stored nonce reveals no document title or user details", async () => {
  const { request, db, receipts } = fixture();
  for (const method of ["GET", "HEAD", "POST"]) {
    const r = await request(method, template.token);
    assert.equal(r.status, 403);
    assert.equal((await r.text()).includes(template.title), false);
    assert.match(r.headers.get("cache-control"), /no-store/);
    assert.equal(r.headers.get("referrer-policy"), "no-referrer");
  }
  assert.equal(db.calls.filter(c => c.kind === "run").length + receipts.length, 0);
});

test("a missing or changed document cannot be viewed or signed, including with a valid link", async () => {
  const token = await api.issuedToken(key, template);
  for (const body of [null, "other text"]) {
    const { request, db, receipts } = fixture({ body });
    assert.equal((await request("GET", token)).status, 409);
    assert.equal((await request("POST", token)).status, 409);
    assert.equal(db.calls.filter(c => c.kind === "run").length + receipts.length, 0);
  }
});

test("ambiguous consent and losing a concurrent decision cannot send confirmations", async () => {
  const token = await api.issuedToken(key, template);
  const { env, request, receipts } = fixture({ claim: 0 });
  assert.equal((await request("POST", token, { data: { consent: "false" } })).status, 400);
  assert.equal((await request("POST", token)).status, 409);
  assert.equal(receipts.length, 0);
  assert.equal(await env.EPHEMERAL.get("sign:" + template.public_id + ":cert"), null);
});

test("interrupted certificate storage preserves the signed record without a repeat signature", async () => {
  const token = await api.issuedToken(key, template);
  const { request, receipts, snapshot } = fixture({ brokenArchive: true });
  assert.equal((await request("POST", token)).status, 200);
  assert.equal(snapshot.status, "completed");
  const n = receipts.length;
  assert.equal((await request("POST", token)).status, 409);
  assert.equal((await request("GET", template.token, { cert: true })).status, 403);
  const certificate = await request("GET", token, { cert: true });
  assert.equal(certificate.status, 200);
  assert.match(await certificate.text(), /Test Fixture/);
  assert.equal(receipts.length, n);
});
