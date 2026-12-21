// Optional integration audit. Each trial uses its own references inside a
// disposable, local Miniflare database. No URL or destination is configurable.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { orders } from '../../marketing/public/order-engine.js';
import { inbox } from './pilot-runtime.mjs';
import { readTestList } from '../src/delivery/test-list.ts';
import { reviewSnapshot, singleReceipt } from '../src/delivery/release-set.ts';
import { newsletter, recordForInbox } from '../src/delivery/subscriber.ts';

async function trial(s, index, forms, steps, inject) {
  const release = 'practice-build', destination = 'private-list';
  const armedAt = Date.now();
  const records = new Map();
  const send = async row => {
    const response = await s.request('writer','records',row);
    const data = await response.json();
    return { status:response.status, data };
  };
  let conflict = '';
  for (const [position, letter] of [...steps].entries()) {
    const trace = ((index + 1) * 10 + letter.charCodeAt(0) - 65).toString(16).padStart(32,'0');
    const captured = recordForInbox({trace, release}, newsletter(trace + '@lazynext.invalid',destination));
    const { mappedEmail, ...base } = captured;
    const record = { ...base, savedAlias:mappedEmail.split('@')[0] };
    const repeated = records.has(letter);
    if (inject && repeated && position - steps.indexOf(letter) > 1) {
      conflict = trace;
      record.destination = 'other-list';
    }
    const submitted = await send(record);
    const rejected = record.destination !== destination;
    assert.equal(submitted.status, rejected ? 409 : 200);
    if (!rejected) {
      assert.equal(submitted.data.replay,repeated);
      records.set(letter, record);
    }
  }
  assert.equal(records.size, forms * 2);
  const attempts = [...records.values()];
  const keys = attempts.map(record => record.trace);
  const asOf = Date.now();
  const reading = await readTestList(s.db, keys, asOf, 7);
  assert.equal(reading.complete, true);
  assert.equal(reading.records.length, keys.length);
  assert.deepEqual([...reading.conflicts],conflict ? [conflict] : []);
  // The expected list-only outcome is independently checked against every
  // submitted record and does not depend on the lab's simulated list.
  const observed = await Promise.all(attempts.map(async expected => {
    const found = reading.records.filter(row => row.trace === expected.trace);
    assert.equal(found.length,1);
    const [row] = found;
    assert.equal(row.mapping,'matched');
    assert.equal(row.destination,destination);
    assert.equal(row.release,release);
    assert.equal(row.id,expected.id);
    return { trace:row.trace, digest:await singleReceipt(row), armedAt, observedAt:asOf };
  }));
  const request = { destination,release,attempts:observed,asOf,validUntil:asOf+60000 };
  const status = await reviewSnapshot(request, reading, asOf);
  assert.equal(status,conflict ? 'retry_conflict' : 'aligned');
  // Exercise the actual observer as well as the whole-set handover rule.
  // Read the conflicting pair where there is one, otherwise the last pair.
  const slot = conflict ? Math.floor(keys.indexOf(conflict) / 2) * 2 : keys.length - 2;
  const traces = keys.slice(slot, slot + 2);
  for (const query of [{policy:'pair/2',traces},{traces}]) {
    const result = await s.request('reader','observations',query);
    assert.equal(result.status,200);
    const {probes} = await result.json();
    assert.deepEqual(probes.map(p => p.trace),traces);
    for (const probe of probes) {
      const blocked = probe.trace === conflict;
      assert.equal(probe.complete,!blocked);
      assert.equal(probe.retryConflict === true,blocked);
      assert.equal(probe.events.length,blocked ? 0 : 1);
      if (!blocked) assert.equal(probe.events[0].mapping,query.policy ? 'matched' : undefined);
    }
  }
  return !!conflict;
}

export async function audit(forms, progress = () => {}) {
  const s = await inbox();
  let total = 0, held = 0, writes = 0;
  try {
    assert.match(s.url,/^http:\/\/127\.0\.0\.1:/);
    const all = Array.from(orders(forms));
    assert.equal(new Set(all).size, all.length);
    for (let start=0; start<all.length; start+=4) {
      // Each order is serialized. Only independent, disjoint cases overlap.
      const batch = all.slice(start,start+4).flatMap(steps =>
        [true,false].map(inject => trial(s, total++, forms, steps, inject)));
      const outcomes = await Promise.all(batch);
      held += outcomes.filter(Boolean).length;
      writes += 2 * all.slice(start,start+4).reduce((n,steps) => n + steps.length,0);
      if (total % 320 === 0) {
        // Reset only the private, generated Miniflare fixture.
        await s.db.batch([
          s.db.prepare('DELETE FROM test_records'),
          s.db.prepare('DELETE FROM test_retry_conflicts'),
        ]);
        progress(total);
      }
    }
    assert.equal(total, 2 * [0,8,264,15840][forms]);
    assert.equal(held, [0,2,144,10800][forms]);
    return { forms, ordersPerVersion: all.length, versions:2, writes,
      before:{ held, missedByFinalRows:held },
      repaired:{ held:0, matched:all.length }, unexpected:0 };
  } finally { await s.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const selected = process.argv.slice(2);
  if (selected.length > 1 || (selected.length && !/^[123]$/.test(selected[0])))
    throw Error('Choose 1, 2 or 3 forms.');
  const result = await audit(Number(selected[0] || 1),
    total => console.error(total, 'local trials complete'));
  console.log(JSON.stringify(result, null, 2));
}
