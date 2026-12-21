import { analyze, analyzeBatches, compareBatches, recipe, replay } from './order-engine.js';
import { example, samples } from './order-examples.js';

const el = id => document.getElementById('retry-' + id);
const labels = {
  list: ['Wrong list', 'The retry tried a different list. The list refused the change, so the old row still looks right.'],
  address: ['Wrong address', 'The retry tried to save the previous signup’s address. The old record stayed in place.'],
  extra: ['Extra row', 'A quick second tap saved another row. One signup now has two records.'],
  replaced: ['New number', 'The old row was replaced. The address still matches, but its record number changed.'],
  missing: ['Missing row', 'The list lost the phone signup that came after the computer signup.'],
  unknown: ['No reading', 'The test list stopped answering. Check the result before trying again.'],
  ok: ['Matches', 'Every attempt matches the saved record at that step.'],
};
const count = n => n.toLocaleString('en-US');
let forms, kind, steps, version = 'before', custom = false;
const cached = new Map(), changes = new Map();
let calculation = 0;
async function calculate(iterator, id) {
  let since = performance.now();
  for (;;) {
    if (id !== calculation) return null;
    const step = iterator.next();
    if (step.done) return step.value;
    if (performance.now() - since >= 12) {
      await new Promise(done => setTimeout(done, 0));
      since = performance.now();
    }
  }
}

async function updateCounts(name, partial, repaired) {
  const key = name + forms, id = ++calculation;
  el('lab').dataset.ready = 'false';
  el('metrics').hidden = el('regression').hidden = el('note').hidden = true;
  el('scope').textContent = 'Checking each order on this device…';
  if (!cached.has(key)) {
    const report = await calculate(analyzeBatches(example(name), forms), id);
    if (id !== calculation || !report) return;
    cached.set(key,report);
  }
  if (partial && !changes.has(forms)) {
    const change = await calculate(compareBatches(example('list'),example('double'),forms),id);
    if (id !== calculation || !change) return;
    changes.set(forms,change);
  }
  const stats = cached.get(key);
  el('metrics').hidden = false;
  el('regression').hidden = !partial;
  el('note').hidden = partial;
  if (partial) {
    const delta = changes.get(forms);
    el('delta').textContent = count(delta.cleared) + ' orders fixed, ' + count(delta.newHolds) +
      ' newly broken. A double tap now makes a duplicate.';
  }
  el('count').textContent = count(stats.total);
  el('held').textContent = count(stats.held);
  el('missed').textContent = count(stats.missed);
  el('scope').textContent = count(stats.cleanOrders) + ' without a retry and ' +
    count(stats.total - stats.cleanOrders) + ' with one retry.';
  el('note').textContent = repaired
    ? 'All orders in this repaired example agree. A person still decides on a real repair.'
    : 'The totals cover every full order. The replay shows just the steps you need to see.';
  el('lab').dataset.ready = 'true';
}

function render() {
  const partial = version === 'partial', repaired = version === 'after';
  const name = repaired ? 'fixed' : partial ? 'double' : kind;
  for (const stage of ['before','partial','after'])
    el(stage).setAttribute('aria-pressed', String(version === stage));
  el('partial').hidden = kind !== 'list';
  updateCounts(name, partial, repaired).catch(() => {
    el('scope').textContent = 'The check could not finish. Keep the review open.';
  });
  el('heading').textContent = custom ? 'Selected order' : partial || repaired ? 'Same order' : 'Shortest failing order';
  el('save').disabled = el('undo').disabled = !steps;
  el('chosen').textContent = steps ? 'Your order is ' + [...steps].join(' → ') + '.' : 'Choose the first signup.';
  for (const button of el('letters').children) {
    button.disabled = custom && steps.length > new Set(steps).size && steps.includes(button.value);
  }
  const result = steps ? replay(example(name), recipe(forms, steps)) : null;
  const nodes = (result?.timeline ?? []).map(event => {
    const node = document.createElement('li');
    const label = document.createElement('span'), title = document.createElement('strong');
    const detail = document.createElement('span'), status = document.createElement('b');
    node.dataset.state = event.reason === 'ok' ? 'match' : 'hold';
    label.textContent = event.letter;
    title.textContent = event.retry ? 'Retry ' + event.letter : 'Signup ' + event.letter;
    detail.textContent = 'Form ' + event.form + ' · ' + (event.width === 390 ? 'Phone' : 'Computer');
    status.textContent = (labels[event.reason] || labels.unknown)[0];
    title.append(detail);
    node.append(label, title, status);
    return node;
  });
  el('events').replaceChildren(...nodes);
  el('final').textContent = result ? result.ending === 'ok' ? 'Looks right' :
    result.ending === 'unknown' ? 'Unknown' : 'Problem' : 'Waiting';
  el('verdict').textContent = result ? result.result === 'ok' ? (partial ? 'This order matches' : 'Matches') : 'Hold for review' : 'Waiting';
  el('verdict').dataset.state = result?.result === 'ok' ? 'match' : 'hold';
  el('why').textContent = result ? (labels[result.result] || labels.unknown)[1] : 'Add a signup below.';
}

function reset() {
  forms = Number(el('forms').value);
  kind = el('kind').value;
  // All selectable faults have a shortest witness on one form. The full
  // scope is checked in batches. Its witness agrees in the published tests.
  steps = analyze(example(kind),1).example.steps;
  version = 'before';
  custom = false;
  el('letters').replaceChildren(...[...'ABCDEF'.slice(0,2*forms)].map((letter,i) => {
    const button = document.createElement('button');
    button.value = letter;
    button.textContent = letter + ' · ' + (i % 2 ? 'Computer' : 'Phone') + ' ' + (1 + Math.floor(i/2));
    button.addEventListener('click', () => {
      if (!custom) steps = '';
      custom = true;
      steps += letter;
      render();
      if (button.disabled) el('undo').focus({preventScroll:true});
    });
    return button;
  }));
  render();
}

for (const stage of ['before','partial','after']) {
  el(stage).addEventListener('click', () => { version = stage; render(); });
}
el('show').addEventListener('click', () => {
  steps = changes.get(forms).examples.newHolds;
  custom = true;
  render();
  el('partial').focus();
});
el('kind').addEventListener('change', reset);
el('forms').addEventListener('change', reset);
el('undo').addEventListener('click', () => {
  custom = true;
  steps = steps.slice(0,-1);
  render();
  if (!steps) el('letters').firstElementChild.focus({preventScroll:true});
});
el('reset').addEventListener('click', reset);
el('save').addEventListener('click', () => {
  const data = recipe(forms, steps);
  const file = new Blob([JSON.stringify(data) + '\n'], {type:'application/json'});
  const link = document.createElement('a');
  link.download = 'order.json';
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
});
reset();
el('lab').hidden = false;

import { compareOverlap, overlapExample, overlapRecipe, replayOverlap, readLabOrder } from './order-overlap.js';

function timingLab() {
  const part = name => document.getElementById('overlap-'+name);
  const options = document.querySelectorAll('#overlap button[data-timing]');
  const subject = {
    shared: 'While A waits, B replaces the address in a shared field. The form saves B’s address for A.',
    double: 'The original and the retry both check an empty list. Each creates a record for A.',
    second: 'The second retry tries the wrong list. The list refuses it. Both final records still look right.',
  };
  const changes = {
    shared:'Each request keeps its own address.',
    double:'The list now checks for a duplicate at the moment of saving.',
    second:'Every retry uses the list chosen at the start.',
  };
  let timing = 'together', fault, totals, current;
  const pair = 'AB';
  const line = (title,slots) => {
    const row = document.createElement('div'), label = document.createElement('span');
    label.textContent = title;
    row.style.setProperty('--slots',String(slots));
    row.append(label);
    part('chart').append(row);
    return row;
  };
  function draw() {
    for (const button of options) button.setAttribute('aria-pressed',String(button.dataset.timing === timing));
    const fixed = timing === 'repaired';
    const first = totals.first.steps;
    // Use the same starts in the serial control and finish each immediately.
    current = overlapRecipe(pair,timing === 'alone' ?
      [...first].filter(x=>x === x.toUpperCase()).map(x=>x+x.toLowerCase()).join('') : first);
    const outcome = replayOverlap(overlapExample(fixed?'fixed':fault),current);
    const { timeline,steps } = outcome;
    const held = outcome.result !== 'ok';
    part('chart').replaceChildren();
    part('order').replaceChildren();
    const scale = line('Step',steps.length);
    for (const [index,event] of timeline.entries()) {
      const tick = document.createElement('i');
      tick.textContent = String(index+1);
      scale.append(tick);
      const label = event.letter + (event.repeat?' · retry '+event.repeat:'');
      if (event.action === 'start') {
        const lane = line(label,steps.length), bar = document.createElement('b');
        bar.dataset.lane = event.letter;
        bar.style.setProperty('--span',String(steps.indexOf(event.job.toLowerCase())+1-index));
        bar.style.gridColumn = (index+2)+' / '+(steps.indexOf(event.job.toLowerCase())+3);
        lane.append(bar);
      }
      const detail = document.createElement('li');
      detail.textContent = label + (event.action === 'start'?' starts':' finishes') +
        (outcome.first === index ? ' · First problem' : '');
      part('order').append(detail);
    }
    part('verdict').dataset.held = String(held);
    part('result').textContent = held ? 'Hold at step '+(outcome.first+1) : 'Both signups match';
    part('explain').textContent = held ? subject[fault] :
      fixed ? changes[fault]+' The same timing now works.' : 'Each request finishes before the next starts. This check misses the problem. Try Together.';
  }
  function update() {
    fault = part('kind').value;
    timing='together';
    totals=compareOverlap(pair,overlapExample(fault),overlapExample('fixed'));
    part('total').textContent = count(totals.total);
    part('alone').textContent = count(totals.serialHeld)+' of '+count(totals.total-totals.overlapping);
    part('both').textContent = count(totals.beforeHeld-totals.serialHeld)+' of '+count(totals.overlapping);
    part('missed').textContent = count(totals.missed)+' of '+count(totals.beforeHeld);
    part('left').textContent = count(totals.afterHeld)+' of '+count(totals.total);
    draw();
  }
  for (const button of options) button.addEventListener('click',()=>{timing=button.dataset.timing;draw();});
  part('kind').addEventListener('change',update);
  part('file').addEventListener('click',()=>{
    const link = document.createElement('a');
    link.download = 'order.json';
    link.href = URL.createObjectURL(new Blob([JSON.stringify(current)+'\n'],{type:'application/json'}));
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  });
  update();
  part('lab').hidden = false;
}
timingLab();

function savedOrderLab() {
  const part = name => document.getElementById('saved-'+name);
  let sequence = 0;
  const clear = message => {
    sequence++;
    part('file').value = '';
    part('outcomes').replaceChildren();
    part('detail').hidden = part('clear').hidden = true;
    part('detail').open = false;
    part('status').textContent = message;
  };
  function show(order) {
    const both = order.format === 'lazynext-overlap/1';
    const titles = both ? {shared:'Shared address', double:'Double tap', second:'Second retry'} : samples;
    const run = kind => both ? replayOverlap(overlapExample(kind),order) : replay(example(kind),order);
    let holds=0, hidden=0;
    const list = [];
    for (const [kind, label] of Object.entries({...titles, fixed:'Repaired version'})) {
      const result = run(kind);
      const problem = result.result !== 'ok';
      const missed = problem && result.ending === 'ok';
      if (kind !== 'fixed') {
        if (problem) holds++;
        if (missed) hidden++;
      }
      const row = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = label;
      row.append(title,problem ? 'Hold at step '+(result.first+1)+(missed?' · Hidden at the end':'') : 'Matches this order');
      list.push(row);
    }
    const check = run('fixed');
    const text = (both ? order.pair+' together' : 'One at a time') + ' · ' + order.steps + '. ' +
      holds+' of '+Object.keys(titles).length+' examples held. The final list hid '+hidden+'. ' +
      (check.result==='ok' ? 'The repaired example matches this order.' : 'Check the repair again.');
    part('outcomes').replaceChildren(...list);
    part('status').textContent = text;
    part('detail').hidden = part('clear').hidden = false;
  }
  part('file').addEventListener('change', async event => {
    const file = event.target.files[0];
    clear('Checking the steps on this device…');
    const ticket = sequence;
    try {
      if (!file || !file.size || file.size > 256) throw Error();
      const saved = readLabOrder(await file.text());
      if (ticket === sequence) show(saved);
    } catch {
      if (ticket === sequence) clear('Choose an unchanged order.json from this lab. No result is shown.');
    }
  });
  part('sample').addEventListener('click', () => {
    clear('Checking the sample…');
    show(overlapRecipe('AB','ACEBaceb'));
  });
  part('clear').addEventListener('click', () => {
    clear('Cleared. Choose another order or try a sample.');
    part('file').focus();
  });
  window.addEventListener('pagehide', () => clear('Waiting for an order.'));
  document.querySelector('[data-jump]').hidden = part('order').hidden = false;
  if (location.hash === '#saved-order') part('order').scrollIntoView();
}
savedOrderLab();
