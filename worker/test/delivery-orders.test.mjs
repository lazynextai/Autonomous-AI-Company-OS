import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { newsletter } from '../src/delivery/subscriber.ts';
import { localMapping, check, study, loadOrder } from '../scripts/order-check.mjs';
import { audit } from '../scripts/retry-audit.mjs';
import { compareVersions, recipe } from '../../marketing/public/order-engine.js';

test('published order study and shortest complete regression pack remain reproducible', () => {
  const data = JSON.parse(readFileSync(new URL('../../marketing/public/order-results.json',import.meta.url),'utf8'));
  assert.deepEqual(data.results,[1,2,3].map(study));
  const full = data.results[2];
  assert.deepEqual(full.quick,['AABCDEF','ABBCDEF','ABCDEBF']);
  assert.equal(full.sample.status,'clear');
  assert.equal(full.faults.length,12);
  assert.ok(full.faults.every(fault => fault.detectedBy.length > 0));
  assert.deepEqual(full.partialRepair.examples,{ newHolds:'AABCDEF',cleared:'ABACDEF' });
  assert.doesNotMatch(JSON.stringify(data),/https?:|@|[0-9a-f]{32}/);
});

test('exercise the real local test list with a correct and a disputed retry in every one-form order', async () => {
  assert.deepEqual(await audit(1),{
    forms:1,ordersPerVersion:8, versions:2, writes:44, before:{held:2,missedByFinalRows:2},
    repaired:{held:0,matched:8},unexpected:0,
  });
});

test('a previously unseen, four-step failure survives a quick set but yields a small replay on full search', () => {
  const odd = () => {
    let order = '';
    return localMapping(input => {
      order += input.letter;
      const entry = newsletter(input.email,input.destination);
      if (order === 'DABD') entry.destination = 'private-fault';
      return entry;
    });
  };
  assert.equal(check(odd,2,['AABCD','ABBCD','BACDB']).status,'clear');
  assert.deepEqual(check(odd,2),{
    status:'hold', total:264, actions:1296, held:1, unknown:0, missed:1, shortest:'DABD',
  });
  const delta = compareVersions(odd,localMapping,2);
  assert.equal(delta.cleared,1);
  assert.equal(delta.newHolds,0);
  assert.equal(delta.examples.cleared,'DABDC');
  assert.doesNotMatch(JSON.stringify(delta),/private-fault/);
  const test = recipe(2,'DABD');
  assert.equal(check(odd,2,[test.steps]).results[0].result,'list');
  assert.equal(check(localMapping,2,[test.steps]).status,'clear');
});

test('the command accepts only a compact order file and never prints the contents of a rejected file', t => {
  const dir = mkdtempSync(join(tmpdir(),'orders-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'order.json'), link = join(dir,'copy.json');
  const good = recipe(1,'ABA');
  const cmd = fileURLToPath(new URL('../scripts/order-check.mjs',import.meta.url));
  const run = () => spawnSync(process.execPath,[cmd,file],{encoding:'utf8'});
  writeFileSync(file,JSON.stringify(good)+'\n');
  assert.deepEqual(loadOrder(file),good);
  assert.equal(JSON.parse(run().stdout).status,'clear');
  symlinkSync(file,link);
  assert.throws(()=>loadOrder(link));
  for (const text of [JSON.stringify({...good, extra:true}), '{"forms":3,'+JSON.stringify(good).slice(1),
    JSON.stringify({...good, steps:'ABC'}),JSON.stringify({...good,format:'other'}),'X'.repeat(257),
    'private-marker@service.invalid']) {
    writeFileSync(file,text);
    assert.throws(()=>loadOrder(file));
  }
  const invalid = run();
  assert.equal(invalid.status,2);
  assert.doesNotMatch(invalid.stdout + invalid.stderr,/private-marker/);
});
