import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze, compareVersions, compileChecks, orders, recipe, replay } from '../public/order-engine.js';
import { example, samples } from '../public/order-examples.js';

// Independent enumerator by multiset counts, rather than inserting a retry.
function reference(forms) {
  const pool = [...'ABCDEF'.slice(0, 2 * forms)];
  const found = new Set();
  function append(rest, prefix) {
    if (!rest.length) found.add(prefix);
    for (const c of new Set(rest)) append(rest.replace(c,''),prefix + c);
  }
  for (const c of ['',...pool]) append(pool.join('') + c,'');
  return found;
}

test('each possible serial order with at most one retry occurs exactly once', () => {
  for (const forms of [1,2,3]) {
    const group = [...orders(forms)];
    assert.equal(group.length,[0,8,264,15840][forms]);
    assert.deepEqual(new Set(group),reference(forms));
  }
  for (const bad of [0,4,Infinity,NaN,'1',null,true]) assert.throws(() => [...orders(bad)]);
});

test('a final check of every saved field can miss rejected attempts and transient changes', () => {
  for (const forms of [1,2,3]) {
    const list = analyze(example('list'),forms);
    assert.equal(list.held,[0,2,144,10800][forms]);
    assert.equal(list.missed,list.held);
    assert.equal(list.unknown,0);
    assert.equal(list.unstable,false);
    assert.equal(list.example.steps,'ABA');
    assert.equal(list.example.result,'list');
    assert.equal(list.example.ending,'ok');
    const ok = analyze(example('fixed'),forms);
    assert.equal(ok.status,'clear');
    assert.equal(ok.held,0);
    assert.equal(ok.example,null);
    const delta = compareVersions(example('list'),example('double'),forms);
    assert.equal(delta.status,'hold');
    assert.equal(delta.cleared,list.held);
    assert.equal(delta.newHolds,[0,4,96,4320][forms]);
    assert.equal(delta.matched,[0,2,24,720][forms]);
    assert.equal(delta.remaining+delta.unknown,0);
    assert.equal(delta.total,list.total);
  }
  assert.equal(replay(example('missing'),recipe(1,'AA')).result,'missing');
  const changed = replay(example('late'),recipe(2,'ACA'));
  assert.equal(changed.result,'address');
  assert.equal(changed.ending,'ok');
  const different = replay(example('shifted'),recipe(1,'AA'));
  assert.equal(different.result,'replaced');
  assert.equal(different.ending,'ok');
});

test('missing or inconsistent observations cannot count as proof of repair', () => {
  for (const create of [() => {throw Error('private');}, () => ({}),
    () => ({ ...example('fixed')(), read:() => ({complete:1,records:[]}) }),
    () => ({ ...example('fixed')(), read:() => ({complete:true,records:[null]}) }),
    () => ({ ...example('fixed')(), read:() => {throw Error('private');} }),
    () => ({ ...example('fixed')(), submit:() => undefined }),
  ]) {
    const r = analyze(create,1);
    assert.equal(r.status,'hold');
    assert.equal(r.unknown,r.total);
    assert.equal(r.example.steps,'A');
    assert.doesNotMatch(JSON.stringify(r),/private|@|test-list|subscriber-/);
    const delta = compareVersions(create,example('fixed'),1);
    assert.equal(delta.unknown,8);
    assert.equal(delta.cleared,0);
    assert.equal(delta.status,'hold');
  }
  let reset = 0;
  const varying = () => example(++reset === 1 ? 'missing' : 'fixed')();
  assert.equal(analyze(varying,1).status,'unstable');
  assert.equal(compareVersions(example('fixed'),example('incomplete'),1).unknown,1);
});

test('compact recipes never execute data and reveal no adapter values', () => {
  for (const steps of ['',null,{},'abc','ABC','AABB','AAA','a@b','A.','A\n','B_B'])
    assert.throws(() => recipe(1,steps));
  assert.throws(() => replay(example('fixed'),{format:'other',forms:2,steps:'ABA'}));
  const order = recipe(3,'FAEBCAD');
  assert.deepEqual(Object.keys(order),['format','forms','steps']);
  const seen = new Set();
  const result = replay(() => {
    const service = example('fixed')();
    return { ...service, submit(input) {
      assert.ok(Object.isFrozen(input));
      assert.ok(!seen.has(input));
      seen.add(input);
      return { ...service.submit(input), mappedEmail:'private@company.invalid' };
    }};
  },order);
  assert.equal(seen.size,7);
  assert.equal(result.result,'address');
  assert.doesNotMatch(JSON.stringify(result),/@|private|invalid|[a-f0-9]{32}|test-list/);
  for (const asset of ['order-engine.js','order-examples.js','retry.js'])
    assert.doesNotMatch(readFileSync(new URL('../public/'+asset,import.meta.url),'utf8'),
      /fetch\s*\(|XMLHttpRequest|sessionStorage|localStorage|sendBeacon|document\.cookie|innerHTML|eval\(|import\(/);
});

test('the exact cover keeps all detectable examples and calls out impossible ones', () => {
  const makers = Object.keys(samples).map(example);
  for (const forms of [1,2]) {
    const suite = compileChecks(forms,makers);
    assert.deepEqual(suite.unseen,forms===1 ? [9,10,11] : []);
    assert.equal(suite.checks.length,3);
    const all = [...orders(forms)];
    const masks = all.map(steps => makers.reduce((mask,factory,i) =>
      mask | (replay(factory, recipe(forms,steps)).result !== 'ok' ? 1 << i : 0),0));
    const expected = masks.reduce((a,b) => a|b,0);
    assert.equal(suite.checks.reduce((m,s)=>m|masks[all.indexOf(s)],0),expected);
    // Brute force every smaller set of two complete orders.
    assert.ok(!masks.some(a => masks.some(b => (a|b) === expected)));
  }
  const allClear = compileChecks(1,[example('fixed')]);
  assert.deepEqual(allClear.checks,[]);
  assert.deepEqual(allClear.unseen,[0]);
  for (const bad of [[],Array(3),Array(13).fill(example('fixed'))])
    assert.throws(() => compileChecks(2,bad));
});
