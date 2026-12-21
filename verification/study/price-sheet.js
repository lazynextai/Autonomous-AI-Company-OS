// The worksheet runs only on this page. It never writes to the fieldbook.
const id = key => document.getElementById(key);
const base = {
  fee:450, rate:60, saved:180, benefit:0, share:20,
  effort:180, cost:40, other:20, card:3, refund:0,
  sales:10, available:40, win:80, overhead:1500, gross:81, operating:15,
};
const presets = {
  sample:base,
  faster:{ ...base, effort:60, saved:600 },
  difficult:{ ...base, effort:240, saved:90, refund:10, win:180, sales:5, overhead:2500 },
  quiet:{ ...base, sales:0 },
};
const units = new Set(['effort','saved','sales','available']);
const cash = cents => cents === null ? 'Unavailable' :
  (cents/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
const pct = value => value === null ? 'No sales base' : value.toFixed(2) + '%';
function put(k,x) { id('out-'+k).textContent = x; }
function update() {
  const raw = {};
  let bad = false;
  for (const k of Object.keys(base)) {
    const el = id(k);
    const multiplier = units.has(k) ? 1 : 100;
    const value = el.valueAsNumber * multiplier;
    const valid = el.validity.valid && Number.isFinite(value) && Math.abs(value - Math.round(value)) < 0.00001;
    el.setAttribute('aria-invalid',String(!valid));
    if (!valid) bad = true;
    raw[k] = Math.round(value);
  }
  let v;
  try { if (!bad) v = priceWindow(raw); } catch { bad = true; }
  id('answers').hidden = bad;
  id('problem').hidden = !bad;
  if (bad) return;
  const messages = {
    'no-sales':'No sales in this example. There is no achieved margin to compare.',
    capacity:'The hours available cannot cover every order. Lower the volume or allow more time.',
    'no-revenue':'All fees are refunded. No retained sales remain.',
    gap:'No price fits both sides yet.',
    buyer:'The fee exceeds the buyer’s limit.',
    seller:'The fee falls below the company’s target.',
    fits:'This price fits the assumptions. Check them with a buyer.',
  };
  put('answer',messages[v.status]);
  put('range',v.floor === null || v.ceiling < v.floor ? 'No overlap' :
    cash(v.floor)+' to '+cash(v.ceiling));
  for (const k of ['floor','ceiling','value','buyerLeft','monthly','direct','grossFloor','operatingFloor','extra'])
    put(k,cash(v[k]));
  put('grossMargin',pct(v.grossMargin));
  put('operatingMargin',pct(v.operatingMargin));
  put('minutes',v.minutes === null ? 'No time available' : Number.isFinite(v.minutes) ? v.minutes + ' min' : 'Time is unpriced');
  put('breakeven',v.breakeven === null ? 'No break-even' :
    v.breakeven.toLocaleString('en-US') + (v.breakeven > v.capacity ? ' · over capacity' : ''));
  put('volume',v.delivered + ' of ' + raw.sales);
  put('capacity',v.capacity.toLocaleString('en-US'));
  const pin = Math.max(1,raw.fee,v.floor||0,v.ceiling);
  for (const [k,value] of [['ask',raw.fee],['minimum',v.floor],['maximum',v.ceiling]]) {
    id('bar-'+k).style.width = (100 * (value ?? 0)/pin) + '%';
    id('num-'+k).textContent = value === null ? 'Unavailable' : cash(value);
  }
}
function fill(name) {
  for (const [key,value] of Object.entries(presets[name])) id(key).value = value;
  for (const btn of document.querySelectorAll('[data-preset]'))
    btn.setAttribute('aria-pressed',String(btn.dataset.preset === name));
  update();
}
document.querySelectorAll('[data-preset]').forEach(btn=>btn.addEventListener('click',()=>fill(btn.dataset.preset)));
id('assumptions').addEventListener('input',() => {
  for (const b of document.querySelectorAll('[data-preset]')) b.setAttribute('aria-pressed','false');
  update();
});
id('print').addEventListener('click',()=>window.print());
fill('sample');
