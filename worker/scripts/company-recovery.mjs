// Exercises the complete migration chain on disposable, local databases only.
// Never accepts a database filename, an external SQL input or cloud credentials.
import { DatabaseSync, backup } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const digest = (text) => createHash("sha256").update(text).digest("hex");
const root = new URL("../../db/migrations/", import.meta.url);
const migrations = readdirSync(root)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((name, i) => {
    assert.match(name, /^\d{3}_[a-z0-9_]+\.sql$/);
    assert.equal(Number(name.slice(0, 3)), i + 1);
    const sql = readFileSync(new URL(name, root), "utf8");
    return { name, sql, sha256: digest(sql) };
  });
const table = "local_installation_log";
const column = (db, name) =>
  db
    .prepare("PRAGMA table_info(email_campaigns)")
    .all()
    .some((c) => c.name === name);
const state = (db) =>
  digest(
    JSON.stringify({
      tables: db
        .prepare(
          "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
        )
        .all(),
      brain: db.prepare("SELECT * FROM company_brain ORDER BY id").all(),
      history: db.prepare(`SELECT * FROM ${table} ORDER BY step`).all(),
    }),
  );

function apply(db, { through = migrations.length, interrupt = 0 } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS ${table} (
    step INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, sha256 TEXT NOT NULL)`);
  const past = db.prepare(`SELECT * FROM ${table} ORDER BY step`).all();
  if (
    past.length > through ||
    through > migrations.length ||
    past.some(
      (row, i) =>
        row.step !== i + 1 || row.name !== migrations[i].name || row.sha256 !== migrations[i].sha256,
    )
  ) {
    throw Error("Stop. Migration history diverges from the reviewed source.");
  }
  for (let i = past.length; i < through; i++) {
    const { name, sql, sha256 } = migrations[i];
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(sql);
      if (interrupt === i + 1) throw Error("Simulated interruption after DDL");
      db.prepare(`INSERT INTO ${table} (step, name, sha256) VALUES (?, ?, ?)`).run(i + 1, name, sha256);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  return through - past.length;
}

export async function recoveryDrill() {
  const work = mkdtempSync(join(tmpdir(), "lazynext-installation-"));
  const source = join(work, "fresh.sqlite");
  const checkedCopy = join(work, "recovery.sqlite");
  let primary, copy;
  try {
    primary = new DatabaseSync(source);
    assert.equal(apply(primary, { through: 12 }), 12);
    primary.prepare("UPDATE company_brain SET product_name = ?").run("Disposable customer");
    assert.equal(column(primary, "consent_basis"), false);
    const interrupted = state(primary);
    assert.throws(() => apply(primary, { interrupt: 13 }), /Simulated interruption/);
    primary.close();
    primary = new DatabaseSync(source);
    assert.equal(state(primary), interrupted);
    assert.equal(column(primary, "consent_basis"), false);
    const resumed = apply(primary);
    assert.equal(column(primary, "consent_basis"), true);
    assert.equal(column(primary, "brief"), true);
    assert.equal(apply(primary), 0);
    assert.equal(
      primary
        .prepare("SELECT count(*) AS n FROM company_brain WHERE product_name=?")
        .get("Disposable customer").n,
      1,
    );
    assert.equal(primary.prepare("SELECT count(*) AS n FROM task_log").get().n, 0);
    assert.equal(primary.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    const pin = state(primary);
    await backup(primary, checkedCopy);
    copy = new DatabaseSync(checkedCopy);
    assert.equal(copy.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(copy.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(state(copy), pin);
    assert.equal(apply(copy), 0);
    copy.exec(`UPDATE ${table} SET sha256='broken' WHERE step=13`);
    assert.throws(() => apply(copy), /diverges/);
    assert.equal(state(primary), pin);
    return {
      scope: "Local SQLite schema, one synthetic company and migration history only",
      upgraded_from: 12,
      interrupted_after_ddl: 13,
      rolled_back: true,
      resumed,
      applied: migrations.length,
      already_installed_replays: 0,
      source_manifest: digest(JSON.stringify(migrations.map(({ name, sha256 }) => [name, sha256]))),
      restored: "schema, history and company record matched independent pre-backup digest",
      changed_migration_refused: true,
      affects_hosted_data: false,
    };
  } finally {
    if (copy?.isOpen) copy.close();
    if (primary?.isOpen) primary.close();
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(await recoveryDrill(), null, 2));
}
