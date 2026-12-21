import test from 'node:test';
import assert from 'node:assert/strict';
import { priceWindow } from '../../verification/study/price-window.js';

const base = {
  fee:45000, rate:6000, saved:180, benefit:0, share:2000,
  effort:180, cost:4000, other:2000, card:300, refund:0,
  sales:10, available:40, win:8000, overhead:150000, gross:8100, operating:1500,
};
const model = patch => priceWindow({...base,...patch});
test('the same illustrative package must work for both the agency and the supplier', () => {
  const sample = model();
  assert.equal(sample.value,18000);
  assert.equal(sample.buyerLeft,-27000);
  assert.equal(sample.direct,14000);
  assert.equal(sample.ceiling,14400);
  assert.equal(sample.floor,87500);
  assert.equal(sample.minutes,78);
  assert.equal(sample.grossMargin.toFixed(2),'65.89');
  assert.equal(sample.operatingMargin.toFixed(2),'14.78');
  assert.equal(sample.monthly,66500);
  assert.equal(sample.breakeven,7);
  assert.equal(sample.status,'gap');
  const offer = {effort:60,saved:600};
  assert.equal(model(offer).floor,37500);
  assert.equal(model(offer).ceiling,48000);
  assert.equal(model(offer).status,'fits');
  assert.equal(model({...offer,fee:48001}).status,'buyer');
  assert.equal(model({...offer,fee:37499}).status,'seller');
  assert.equal(model({...offer,fee:37500}).status,'fits');
  assert.equal(model({...offer,fee:48000}).status,'fits');
  assert.equal(model({...offer,effort:78}).status,'fits');
  assert.equal(model({...offer,effort:79}).status,'seller');
});

test('insufficient capacity, refunds, impossible rates and missing inputs stay explicit', () => {
  for (const patch of [{sales:0},{available:0},{refund:10000}]) {
    const r = model(patch);
    assert.equal(r.floor,null);
    assert.equal(r.grossMargin,null);
    assert.equal(r.operatingMargin,null);
    assert.notEqual(r.status,'fits');
  }
  assert.equal(model({sales:0}).monthly,-150000);
  assert.equal(model({fee:100,effort:240,sales:11}).status,'capacity');
  assert.equal(model({refund:1000}).monthly,21500);
  assert.equal(model({gross:9700}).grossFloor,null);
  assert.equal(model({operating:9701}).operatingFloor,null);
  assert.equal(model({share:10000}).ceiling,0);
  assert.equal(model({share:10000}).extra,null);
  assert.equal(model({cost:0}).minutes,Infinity);
  assert.equal(model({cost:0, other:20000}).minutes,null);
  assert.equal(model({available:1,sales:22,effort:60}).delivered,1);
  assert.equal(model({available:1,sales:22,effort:60}).unfilled,21);
  for (const patch of [{fee:-1},{card:10001},{rate:Infinity},{effort:0},{cost:NaN},
    {refund:'0'},{sales:1.1},{overhead:undefined},{operating:9999,refund:9999,
      card:0,cost:10000000,available:100000,effort:60000}])
    assert.throws(()=>model(patch));
});

test('cent thresholds agree with an independent margin calculation on varied packages', () => {
  for (let i=1; i<=1000; i++) {
    const v = { ...base, benefit:i*17,rate:i*19,effort:15+i%300,available:120,sales:1+i%17,
      other:i%5000, refund:i%2077, gross:3800+(i*7)%4300, operating:100+(i*13)%5300 };
    const p = priceWindow(v);
    const ok = cents => {
      const net = cents * (10000-v.refund)/10000;
      const gain = net - cents*v.card/10000 - Math.ceil(v.effort*v.cost/60) - v.other;
      return gain + 1e-7 >= net*v.gross/10000 &&
        (gain-v.win)*v.sales-v.overhead+1e-7 >= net*v.sales*v.operating/10000;
    };
    assert.ok(p.floor > 1 && ok(p.floor) && !ok(p.floor - 1));
    assert.equal(ok(v.fee) && v.fee <= p.ceiling, p.status === 'fits');
  }
});
