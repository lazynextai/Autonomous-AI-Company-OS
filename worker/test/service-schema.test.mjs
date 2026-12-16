import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { applySchema } from "../scripts/apply-schema.mjs";

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const migrate = () => applySchema((flag, value) => {
    if (flag === "--command") return db.prepare(value).all();
    assert.equal(flag, "--file");
    db.exec(readFileSync(value, "utf8"));
  });
  return { db, migrate };
}

test("new company supports reports, queued posts, email events and local signing before the first tick", t => {
  const { db, migrate } = fixture(t);
  assert.deepEqual(migrate().alreadyPresent, []);
  db.exec(`
    INSERT INTO scan_stats(score) VALUES (75);
    INSERT INTO email_events(event,email,tag,ts_epoch,link) VALUES ('opened','demo@example.invalid','draft',1,NULL);
    INSERT INTO social_posts(connector,payload,run_at,created_at) VALUES ('demo','{}',123,100);
    INSERT INTO sign_requests(public_id,token,signer_email,title,created_at)
      VALUES ('fixture','local','demo@example.invalid','Local example',100);
  `);
  assert.equal(db.prepare("SELECT pages FROM scan_stats").get().pages, 1);
  assert.equal(db.prepare("SELECT COUNT(DISTINCT email) n FROM email_events WHERE tag='draft' GROUP BY event").get().n, 1);
  assert.equal(db.prepare("SELECT attempts FROM social_posts WHERE status='queued'").get().attempts, 0);
  assert.equal(db.prepare("SELECT audit FROM sign_requests WHERE status='pending'").get().audit, "[]");
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='index' AND name IN ('idx_email_events_tag','idx_social_posts_due')").get().n, 2);
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
});

test("upgrade preserves legacy drafts, explicit audience choices and existing receipt rows on re-run", t => {
  const { db, migrate } = fixture(t);
  db.exec(readFileSync(new URL("../../db/migrations/008_marketing.sql", import.meta.url), "utf8"));
  db.exec("INSERT INTO email_campaigns(name,subject,html) VALUES ('fixture','news','<p>hello</p>')");
  migrate();
  const read = () => ({ ...db.prepare("SELECT segment,consent_basis,brief FROM email_campaigns WHERE name='fixture'").get() });
  assert.deepEqual(read(), { segment: "subscribed", consent_basis: "opt_in", brief: null });
  db.exec("UPDATE email_campaigns SET segment='source:manual', brief='{}' WHERE name='fixture'");
  db.exec("INSERT INTO email_events(event,tag) VALUES ('opened','example')");
  const before = read();
  const again = migrate();
  assert.deepEqual(again.alreadyPresent, ["013_campaign_consent.sql","014_campaign_brief.sql","016_campaign_segment.sql"]);
  assert.deepEqual(read(), before);
  assert.equal(db.prepare("SELECT count(*) n FROM email_events").get().n, 1);
});

test("schema runner stops on a failed import or unreadable column list", () => {
  let calls = 0;
  assert.throws(() => applySchema(() => { calls++; throw Error("failed import"); }), /failed import/);
  assert.equal(calls, 1);
  assert.throws(() => applySchema(() => []), /campaign schema/);
});
