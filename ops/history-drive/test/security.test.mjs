import { test } from "node:test";
import assert from "node:assert/strict";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import worker from "../index.mjs";
import { authorize, runIdentity } from "../src/identity.mjs";
import { blocks } from "../src/drive.mjs";
import { Bundle, collect, chat } from "../src/history.mjs";
import { setup, fixture, database, tick } from "./fakes.mjs";
import { sha } from "../src/safety.mjs";

const claims = {
  repository: "lazynextai/Autonomous-AI-Company-OS",
  repository_owner_id: "277085948",
  repository_id: "1378733135",
  workflow_ref: "lazynextai/Autonomous-AI-Company-OS/.github/workflows/backup.yml@refs/heads/main",
  ref: "refs/heads/main",
  ref_type: "branch",
  environment: "sealed-backups",
  event_name: "schedule",
  runner_environment: "github-hosted",
  sub: "repo:lazynextai/Autonomous-AI-Company-OS:environment:sealed-backups",
  run_id: "71",
  run_attempt: "1",
};
test("only the existing company backup on main, manual or scheduled", () => {
  assert.equal(runIdentity(claims), "run-71-1");
  assert.equal(runIdentity({ ...claims, event_name: "workflow_dispatch" }), "run-71-1");
  for (const [name, value] of Object.entries({
    repository: "other",
    repository_owner_id: "123",
    repository_id: "1234",
    environment: "dev",
    ref: "refs/heads/other",
    ref_type: "tag",
    event_name: "pull_request_target",
    workflow_ref: "another job",
    job_workflow_ref: "unexpected reusable workflow",
    runner_environment: "self-hosted",
    run_id: "../other",
    run_attempt: "0-1",
  })) {
    assert.throws(() => runIdentity({ ...claims, [name]: value }), /untrusted_workflow/);
  }
});
test("the signing key, expiry, origin and audience all matter", async () => {
  const pair = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "provider-check", alg: "RS256" };
  const keys = async (url, opts) => {
    assert.equal(url, "https://token.actions.githubusercontent.com/.well-known/jwks");
    assert.equal(opts.redirect, "manual");
    return Response.json({ keys: [jwk] });
  };
  const t = Math.floor(Date.now() / 1000);
  const token = async (changes) => {
    const data = {
      ...claims,
      iss: "https://token.actions.githubusercontent.com",
      aud: "https://lazynext.com/backup/history/v1",
      iat: t,
      exp: t + 240,
      ...changes,
    };
    const value = await new SignJWT(data)
      .setProtectedHeader({ alg: "RS256", kid: jwk.kid })
      .sign(pair.privateKey);
    return new Request("https://example.invalid/v1/save", {
      method: "POST",
      headers: { Authorization: "Bearer " + value },
    });
  };
  assert.equal(await authorize(await token({}), keys), "run-71-1");
  for (const changes of [
    { exp: t - 60 },
    { iat: t - 360 },
    { iss: "untrusted" },
    { aud: "another" },
    { environment: "unknown" },
  ])
    await assert.rejects(authorize(await token(changes), keys));
  const req = await token({});
  req.headers.set("Authorization", req.headers.get("Authorization").slice(0, -6) + "AAAAAA");
  await assert.rejects(authorize(req, keys));
});
test("no public content or caller-selected target", async () => {
  for (const [path, opts, status] of [
    ["/", {}, 404],
    ["/v1/save", {}, 404],
    ["/v1/save", { method: "POST" }, 403],
    ["/v1/save?file=anything", { method: "POST" }, 404],
    ["/v1/save", { method: "POST", body: "data" }, 404],
  ]) {
    const res = await worker.fetch(new Request("https://example.invalid" + path, opts), {});
    assert.equal(res.status, status);
    assert.equal(res.headers.get("cache-control"), "no-store");
  }
});
test("provider rejects overlong, truncated and empty encrypted bodies", async () => {
  for (const size of [0, 1, 5])
    await assert.rejects(async () => {
      for await (const b of blocks(new Response("test").body, size)) void b;
    }, /encrypted_size/);
});
test("database access is read only and projection excludes recipients and private work", async () => {
  const { env } = await setup();
  const seen = [];
  env.DB = {
    prepare(sql) {
      seen.push(sql);
      assert.match(sql, /^SELECT /);
      assert.doesNotMatch(sql, /SELECT \*|RETURNING |email_contacts|access_token|email_recipients/i);
      const post = sql.includes("FROM social_posts");
      if (post) assert.match(sql, /json_extract\(payload,'\$\.to'\) IS NULL/);
      const row = post
        ? { id: 4, status: "queued", created_at: tick, content: "Queued copy", connector: "social" }
        : {
            id: 9,
            status: "sent",
            created_at: new Date(tick).toISOString(),
            subject: "New campaign",
            html: "<b>News</b>",
          };
      return {
        bind() {
          return { all: async () => ({ success: true, results: [row], meta: { rows_written: 0 } }) };
        },
      };
    },
  };
  const b = await collect(env, tick);
  assert.equal(seen.length, 2);
  assert.equal(b.entries.at(-2).status, "draft");
  assert.equal(b.entries.at(-1).text, "News");
});
test("direct, private, shared, removed, inactive and remote chat data are excluded", () => {
  for (const change of [
    (t) => (t.channels[1][2] = "P"),
    (t) => (t.channels[1][2] = "D"),
    (t) => (t.channels[1][2] = "G"),
    (t) => (t.channels[1][3] = 123),
    (t) => (t.channels[1][4] = "t"),
    (t) => (t.users[1][1] = 123),
    (t) => (t.users[1][2] = "remote"),
    (t) => (t.teammembers[1][2] = 123),
    (t) => (t.posts[1][3] = 123),
    (t) => (t.posts[1][6] = "remote"),
  ]) {
    const t = fixture().mattermost;
    change(t);
    const b = new Bundle(tick, "example.invalid");
    chat(b, database("mattermost", t), sha("team"));
    assert.equal(b.entries.length, 0);
    assert.equal(b.files.size, 0);
  }
});
test("chat text cannot add a file by embedding a media tag", () => {
  const data = fixture().mattermost;
  data.posts[1][9] = '<img src="https://listmonk.lazynext.com/uploads/other.png">Team update';
  const b = new Bundle(tick, "example.invalid");
  chat(b, database("mattermost", data), sha("team"));
  assert.equal(b.files.size, 1);
});
