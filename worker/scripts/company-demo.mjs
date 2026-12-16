// Fresh, isolated, in-memory self-host exercise. Use only the trusted reviewed OS revision.
// No company service, credentials, side-effecting runner, or installed database is used.
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const root = fileURLToPath(new URL('../../', import.meta.url));
const read = name => readFileSync(resolve(root,name),'utf8');
globalThis.fetch = () => { throw Error('Network disabled'); };
const { loadModule } = await import(pathToFileURL(resolve(root,'worker/test/helpers/lift.mjs')));
const catalog = read('worker/src/services.ts').match(/const CONNECTOR_IDS = \[([\s\S]*?)\];/);
const CONNECTOR_IDS = [...catalog[1].matchAll(/"([a-z]+)"/g)].map(m => m[1]);
const json = (data,status=200) => new Response(JSON.stringify(data),{status});
const handlers = loadModule('manifests.ts',
    {json,CONNECTOR_IDS,AUTHORITY_CLASSES:['auto','approval','human_only']},
    ['validateAndStoreManifest','activateManifest','latestManifest']);
const packs = ['lean-startup','agency-accessibility'].map(name => JSON.parse(read('templates/'+name+'.json')));
const migrations = readdirSync(resolve(root,'db/migrations')).filter(f=>f.endsWith('.sql')).sort();
const db = new DatabaseSync(':memory:');
for(const f of migrations) db.exec(read('db/migrations/'+f));
const scalar = sql => Object.values(db.prepare(sql).get())[0];
const results = {
  migrations:migrations.length,
  tables:scalar("SELECT count(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"),
  integrity:scalar('PRAGMA integrity_check'),
  initialCompany:scalar('SELECT product_name FROM company_brain'),
  cases:[]
};
const kv = new Map();
const env = {
  DB:{prepare(sql){
    const stmt=db.prepare(sql);
    let values=[];
    return {
      bind(...args){values=args;return this;},
      async first(){return stmt.get(...values)??null;},
      async run(){return {meta:stmt.run(...values)};},
      async all(){return {results:stmt.all(...values)};}
    };
  }},
  EPHEMERAL:{async put(k,v){kv.set(k,v);}}
};
async function storePack(pack) {
  const validated=await (await handlers.validateAndStoreManifest(env,pack)).json();
  assert.ok(validated.ok && validated.stored);
}
async function activate(pack) {
  const {name,version}=pack;
  const response=await (await handlers.activateManifest(env,{name,version})).json();
  assert.ok(response.ok);
  const {active}=await (await handlers.latestManifest(env)).json();
  const pointer=JSON.parse(kv.get('config:manifest:active'));
  return {
    requested:name+'@'+version,
    pointer:pointer.name+'@'+pointer.version,
    latest:active.name+'@'+active.version,
    profileMatches: JSON.stringify(pack.icp)===JSON.stringify(JSON.parse(active.body).icp),
    activeCount:scalar('SELECT COUNT(*) FROM company_manifests WHERE activated=1')
  };
}
for (const order of [[0,1],[1,0]]) {
  db.exec('DELETE FROM company_manifests');
  kv.clear();
  const [a,b] = order.map(n=>packs[n]);
  await storePack(a);
  await storePack(b);
  results.cases.push({kind:'different names',steps:[await activate(a),await activate(b),await activate(a)]});
}
db.exec('DELETE FROM company_manifests');
kv.clear();
const nextVersion = { ...packs[0], version: packs[0].version + 1, icp: packs[1].icp };
await storePack(packs[0]);
await storePack(nextVersion);
results.cases.push({kind:'same name, different versions',steps:[await activate(packs[0]),await activate(nextVersion),await activate(packs[0])]});
results.finalCompany=scalar('SELECT product_name FROM company_brain');
assert.equal(results.integrity, "ok");
assert.equal(results.initialCompany, results.finalCompany);
for (const test of results.cases) {
  for (const step of test.steps) {
    assert.equal(step.requested, step.pointer);
    assert.equal(step.latest, step.requested);
    assert.equal(step.profileMatches, true);
    assert.equal(step.activeCount, 1);
  }
}
await storePack(packs[1]);
const selected = await activate(packs[1]);
const stored = JSON.parse((await (await handlers.latestManifest(env)).json()).active.body);
assert.equal(selected.latest, "agency-accessibility@" + packs[1].version);
assert.deepEqual(stored.goals, packs[1].goals);
assert.equal(Object.values(stored.connector_permissions).every(v => v === "none"), true);
assert.equal(stored.schedules.every(s => !s.enabled), true);
assert.equal(scalar("SELECT COUNT(*) FROM company_brain"), 1);
assert.equal(scalar("SELECT COUNT(*) FROM task_log"), 0);
assert.equal(scalar("SELECT COUNT(*) FROM email_contacts"), 0);
assert.equal(scalar("SELECT COUNT(*) FROM bus_messages"), 0);
assert.equal(scalar("SELECT COUNT(*) FROM sqlite_master WHERE name IN ('delivery_events','test_records')"), 0);
results.selected = selected.latest;
results.dispatch = false;
results.evidence_store = "separate";
db.close();
if (process.argv.includes("--json")) console.log(JSON.stringify(results, null, 2));
else {
  console.log("Local company · " + results.migrations + " schema files · integrity checked");
  console.log("Active profile · " + results.selected + " · nine selection checks passed");
  console.log("No fleet, external permissions, campaign enrollments or live company data.\n");
}
