import { analyze, analyzeBatches, compareBatches, recipe, replay } from './order-engine.js';
import { example } from './order-examples.js';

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
