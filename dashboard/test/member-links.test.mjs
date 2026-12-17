import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { confirmMember, memberLinkDigest, recoverMember } from "../lib/member-links.ts";

const code = "12".repeat(24);
const verifyDigest = await memberLinkDigest("verify", code);
const resetDigest = await memberLinkDigest("reset", code);
const schema = readFileSync(new URL("../../db/migrations/006_users.sql", import.meta.url), "utf8");

function members(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(schema);
  db.prepare(`INSERT INTO users (email,password_hash,salt,verify_token,reset_token,reset_expires)
    VALUES ('example@example.invalid','old','salt',?,?,datetime('now','+1 hour'))`)
    .run(verifyDigest, resetDigest);
  return db;
}

test("links have separate purposes and no reusable code in storage", async () => {
  assert.match(verifyDigest, /^v1:[0-9a-f]{64}$/);
  assert.notEqual(verifyDigest, resetDigest);
  assert.equal(verifyDigest.includes(code), false);
  for (const input of [null, undefined, 42, {}, [code], "", verifyDigest, resetDigest, code + "1", "x".repeat(48)]) {
    assert.equal(await memberLinkDigest("verify", input), null);
    assert.equal(await memberLinkDigest("reset", input), null);
  }
});

test("a valid activation works once and a reset link cannot activate a member", t => {
  const db = members(t);
  const consume = db.prepare(confirmMember);
  assert.equal(consume.run(resetDigest).changes, 0);
  assert.equal(consume.run(verifyDigest).changes, 1);
  assert.equal(consume.run(verifyDigest).changes, 0);
  const user = db.prepare("SELECT * FROM users").get();
  assert.equal(user.email_verified, 1);
  assert.equal(user.verify_token, null);
  assert.equal(user.password_hash, "old");
  assert.equal(user.role, "member");
});

test("activation expires in one day and rejects unusable dates or older storage", t => {
  const db = members(t);
  const consume = db.prepare(confirmMember);
  for (const age of ["-24 hours", "-2 days", "+1 day", "invalid"]) {
    db.prepare("UPDATE users SET created_at=datetime('now', ?)").run(age);
    assert.equal(consume.run(verifyDigest).changes, 0);
  }
  db.prepare("UPDATE users SET created_at=datetime('now'), verify_token=?").run(code);
  assert.equal(consume.run(verifyDigest).changes, 0);
  assert.equal(db.prepare("SELECT email_verified FROM users").get().email_verified, 0);
});

test("an expired signup can be recovered once with fresh proof of inbox access", t => {
  const db = members(t);
  db.exec("UPDATE users SET created_at=datetime('now','-2 days')");
  const consume = db.prepare(recoverMember);
  assert.equal(consume.run("wrong", "salt2", verifyDigest).changes, 0);
  assert.equal(consume.run("new", "salt2", resetDigest).changes, 1);
  assert.equal(consume.run("wrong", "salt3", resetDigest).changes, 0);
  const user = db.prepare("SELECT * FROM users").get();
  assert.equal(user.password_hash, "new");
  assert.equal(user.salt, "salt2");
  assert.equal(user.email_verified, 1);
  assert.equal(user.role, "member");
  for (const field of ["reset_token", "reset_expires", "verify_token"]) assert.equal(user[field], null);
});

test("failed or expired recovery leaves the account unchanged", t => {
  const db = members(t);
  const consume = db.prepare(recoverMember);
  for (const expiry of ["-2 hours", "0 seconds", "invalid"]) {
    db.prepare("UPDATE users SET reset_expires=datetime('now',?)").run(expiry);
    assert.equal(consume.run("wrong", "salt2", resetDigest).changes, 0);
  }
  db.prepare("UPDATE users SET reset_token=?, reset_expires=datetime('now','+1 hour')").run(code);
  assert.equal(consume.run("wrong", "salt2", resetDigest).changes, 0);
  const user = db.prepare("SELECT * FROM users").get();
  assert.equal(user.password_hash, "old");
  assert.equal(user.email_verified, 0);
});
