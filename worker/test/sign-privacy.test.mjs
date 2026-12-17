import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { loadModule, fakeDb, fakeKv } from "./helpers/lift.mjs";

const api = loadModule("sign_links.ts", {}, [
  "readyForSigning", "issuedToken", "acceptsToken", "privateHeaders",
]);
const { issueReplacement } = loadModule("../../dashboard/lib/signatureReplacement.ts", {}, ["issueReplacement"]);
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
    authorize: async () => ({ key: { id: 1, name: "synthetic" } }),
    touchKey: () => {},
    brevoSend: async () => { receipts.push("test inbox"); return { ok: true }; },
    publishToBus: async () => { receipts.push("local event"); },
  }, ["handleSignPublic", "handleSignApi", "createSignRequest"]);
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

function provision(row, scope, secret = fresh()) {
  const index = createHash("sha256").update(row.public_id).digest("hex");
  return JSON.stringify({ [index]: { scope, key: secret } });
}

test("retire old invitations, signing, reminders and certificates without exposing or changing the record", async () => {
  for (const status of ["pending", "viewed", "completed"]) {
    const row = { ...template, status, token: randomUUID() + fresh().slice(0, 32) };
    const { request, receipts, db, sign, env, snapshot } = fixture({ row });
    env.SIGN_REPLACEMENT_GRANTS = provision(row, status === "completed" ? "certificate" : "request");
    await assert.rejects(api.issuedToken(key, row));
    for (const method of ["GET", "HEAD", "POST"]) {
      for (const cert of [true, false]) {
        const response = await request(method, row.token, { cert });
        assert.equal(response.status, 403);
        assert.ok(!(await response.text()).includes(row.title));
      }
    }
    const path = "/api/v1/sign/requests/" + row.public_id + "/remind";
    const result = await sign.handleSignApi(new Request("https://fixture.invalid" + path, { method: "POST" }), env, {}, path);
    assert.equal(result.status, status === "completed" ? 400 : 409);
    assert.deepEqual(snapshot, row);
    assert.equal(db.calls.filter(c => c.kind === "run").length + receipts.length, 0);
  }
});

test("owner issuer and platform agree on one record, scope and a strict fifteen-minute limit", async () => {
  for (const scope of ["certificate", "request"]) {
    const row = { ...template, status: scope === "certificate" ? "completed" : "viewed", token: fresh() };
    const now = Date.now(), secret = fresh(), config = provision(row, scope, secret);
    const { url, expiresAt } = await issueReplacement(config, row.public_id, now);
    const target = new URL(url), token = target.searchParams.get("t");
    assert.equal(target.origin, "https://ai-company.lazynext.com");
    assert.equal(target.pathname, "/sign/" + row.public_id + (scope === "certificate" ? "/certificate" : ""));
    assert.equal(expiresAt, Math.floor(now / 1000) * 1000 + 900000);
    assert.ok(!url.includes(secret) && !url.includes(row.token));
    assert.equal(await api.acceptsToken(key, row, token, config, now), true);
    assert.equal(await api.acceptsToken(key, row, token, config, expiresAt - 1), true);
    assert.equal(await api.acceptsToken(key, row, token, config, expiresAt), false);
    assert.equal(await api.acceptsToken(key, row, token, config, now - 1000), false);
    assert.equal(await api.acceptsToken(key, { ...row, status: "voided" }, token, config), false);
    assert.equal(await api.acceptsToken(key, { ...row, public_id: randomUUID() }, token, config), false);
    if (scope === "certificate") {
      assert.equal(await api.acceptsToken(key, { ...row, status: "pending" }, token, config), false);
      const { request, env, db, receipts } = fixture({ row });
      env.SIGN_REPLACEMENT_GRANTS = config;
      await env.EPHEMERAL.put("sign:" + row.public_id + ":cert", "Existing archived test certificate");
      assert.equal(await (await request("GET", token, { cert: true })).text(), "Existing archived test certificate");
      assert.equal((await request("POST", token)).status, 409);
      assert.equal(db.calls.filter(c => c.kind === "run").length + receipts.length, 0);
    }
    assert.equal(await api.acceptsToken(key, row, token, provision(row, scope)), false);
    const otherScope = scope === "request" ? "certificate" : "request";
    assert.equal(await api.acceptsToken(key, row, token, provision(row, otherScope, secret)), false);
    for (const bad of ["{", undefined, "{}", provision(row, scope, "no"), provision(row, "unknown")]) {
      assert.equal(await issueReplacement(bad, row.public_id), null);
      assert.equal(await api.acceptsToken(key, row, token, bad), false);
    }
    assert.equal(await issueReplacement(config, randomUUID()), null);
    assert.equal(await issueReplacement(config, row.public_id + "/certificate"), null);
  }
});

test("an owner's private decision never emails a link or notifies a webhook", async () => {
  const row = { ...template, status: "viewed", token: fresh(), requester_email: "test@example.invalid" };
  const config = provision(row, "request");
  const { url } = await issueReplacement(config, row.public_id);
  for (const decline of [true, false]) {
    const { request, env, receipts } = fixture({ row });
    env.SIGN_REPLACEMENT_GRANTS = config;
    const result = await request("POST", new URL(url).searchParams.get("t"), { data: { decline } });
    assert.deepEqual(await result.json(), { ok: true, status: decline ? "declined" : "completed" });
    assert.equal(receipts.length, 0);
  }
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
