// Same bounded checker for the practice page and a trusted local test double.
// The only portable data is a sequence of letters and the number of forms.
// No DOM, storage, network, raw adapter output or caller-supplied error strings.
const letters = 'ABCDEF';
const inputs = Object.freeze(Array.from(letters, (letter, index) => {
  const trace = (index + 10).toString(16).repeat(32);
  return Object.freeze({
    letter, form: 1 + Math.floor(index / 2), width: index % 2 ? 1280 : 390,
    trace, email: trace + '@lazynext.invalid', release: 'practice-1', destination: 'test-list',
  });
}));
const byTrace = new Map(inputs.map(x => [x.trace, x]));
const code = x => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(x);
const alphabet = forms => {
  if (![1,2,3].includes(forms)) throw Error('Choose one, two or three forms.');
  return letters.slice(0, 2 * forms);
};

// One visit per letter, with zero or one additional occurrence in total.
// Inserting a repeat only AFTER its original avoids double-counting orders.
export function* orders(forms) {
  function* visit(rest, path) {
    if (rest.length === 0) {
      yield path;
      for (let first = 0; first < path.length; first++)
        for (let at = first + 1; at <= path.length; at++)
          yield path.slice(0, at) + path[first] + path.slice(at);
      return;
    }
    for (const letter of rest) yield* visit(rest.replace(letter, ''), path + letter);
  }
  yield* visit(alphabet(forms), '');
}

export function recipe(forms, steps) {
  const allowed = alphabet(forms);
  if (typeof steps !== 'string' || !steps || steps.length > allowed.length + 1 ||
      [...steps].some(c => !allowed.includes(c)) || steps.length - new Set(steps).size > 1)
    throw Error('Use a nonempty test sequence with at most one retry.');
  return Object.freeze({ format: 'lazynext-order/1', forms, steps });
}

const unknown = 'unknown';
function compare(record, input) {
  if (!record || !input || !code(record.id) || typeof record.trace !== 'string' ||
      !code(record.release) || !code(record.destination) ||
      typeof record.mappedEmail !== 'string' || !record.mappedEmail) return unknown;
  if (record.trace !== input.trace) return 'reference';
  if (record.mappedEmail !== input.email) return 'address';
  if (record.destination !== input.destination) return 'list';
  if (record.release !== input.release) return 'version';
  return 'ok';
}

// The snapshot-only baseline sees every final field, including the email,
// but cannot see rejected attempts, transient errors or a replaced ID.
function snapshot(view, expected, ids) {
  if (!view || view.complete !== true || !Array.isArray(view.records)) return unknown;
  if (view.records.length > expected.size) return 'extra';
  const seen = new Set(), owners = new Set();
  for (const row of view.records) {
    if (!row || typeof row.trace !== 'string') return unknown;
    const input = byTrace.get(row.trace);
    if (!input || !expected.has(row.trace)) return 'reference';
    const checked = compare(row, input);
    if (checked !== 'ok') return checked;
    if (seen.has(row.trace)) return 'extra';
    if (owners.has(row.id)) return 'shared';
    if (ids && ids.get(row.trace) !== row.id) return 'replaced';
    owners.add(row.id);
    seen.add(row.trace);
  }
  return seen.size === expected.size ? 'ok' : 'missing';
}

// Test functions are synchronous, local and reset for each schedule. Copy the
// evidence immediately so a later mutation cannot rewrite an earlier finding.
function run(create, steps) {
  const ids = new Map(), owners = new Map(), expected = new Set(), timeline = [];
  let adapter;
  try { adapter = create(); } catch { /* unavailable */ }
  for (const letter of steps) {
    const input = inputs[letters.indexOf(letter)], retry = expected.has(input.trace);
    expected.add(input.trace);
    let write = unknown, list = unknown, stable = unknown;
    try {
      const record = adapter.submit(Object.freeze({ ...input }));
      write = compare(record, input);
      if (write === 'ok') {
        const id = record.id;
        if (retry && ids.get(input.trace) !== id) write = 'replaced';
        else if (owners.has(id) && owners.get(id) !== input.trace) write = 'shared';
        else {
          ids.set(input.trace, id);
          owners.set(id, input.trace);
        }
      }
    } catch { write = unknown; }
    try {
      const view = adapter.read();
      list = snapshot(view, expected);
      stable = list === 'ok' ? snapshot(view, expected, ids) : list;
    } catch { list = stable = unknown; }
    const reason = write !== 'ok' ? write : stable;
    timeline.push({ letter, form: input.form, width: input.width, retry, write, list, reason });
  }
  const first = timeline.findIndex(x => x.reason !== 'ok');
  return { timeline, first, ending: timeline.at(-1).list, result: first < 0 ? 'ok' : timeline[first].reason };
}

export function replay(create, test) {
  if (test?.format !== 'lazynext-order/1') throw Error('Unsupported order file.');
  const { forms, steps } = recipe(test.forms, test.steps);
  return { forms, steps, ...run(create, steps) };
}

const shorter = (a,b) => !b || a.length < b.length || (a.length === b.length && a < b);

// The page can yield to keyboard and touch input between batches. The CLI
// consumes the same generator to completion without any clocks in the model.
function finish(iterator) {
  let step;
  do { step = iterator.next(); } while (!step.done);
  return step.value;
}

export function analyze(create, forms) {
  return finish(analyzeBatches(create, forms));
}

export function* analyzeBatches(create, forms) {
  if (typeof create !== 'function') throw Error('A local test adapter is required.');
  let total = 0, actions = 0, empty = 0, held = 0, missed = 0, cleanOrders = 0;
  let shortest = '', reason = '', unstable = false;
  const seen = new Map();
  for (const steps of orders(forms)) {
    const outcome = run(create, steps);
    total++;
    if (total % 64 === 0) yield total;
    actions += steps.length;
    if (steps.length === forms * 2) cleanOrders++;
    // Repeated prefixes should agree, even when reached from longer schedules.
    for (const [i, event] of outcome.timeline.entries()) {
      const prefix = steps.slice(0, i + 1);
      const state = event.write + '/' + event.list + '/' + event.reason;
      if (seen.has(prefix) && seen.get(prefix) !== state) unstable = true;
      seen.set(prefix, state);
    }
    if (outcome.first < 0) continue;
    held++;
    if (outcome.result === unknown) empty++;
    if (outcome.ending === 'ok') missed++;
    const candidate = steps.slice(0, outcome.first + 1);
    if (shorter(candidate, shortest)) {
      shortest = candidate;
      reason = outcome.result;
    }
  }
  const example = shortest ? replay(create, recipe(forms, shortest)) : null;
  if (example && (example.first !== shortest.length - 1 || example.result !== reason)) unstable = true;
  return {
    forms, total, cleanOrders, actions, held, missed, unknown: empty, unstable,
    status: unstable ? 'unstable' : held ? 'hold' : 'clear', example,
  };
}

// Compress a bounded fault catalogue into an EXACT minimum set of complete
// orders. This is a fast smoke test, never a substitute for running the model.
// Equal masks are interchangeable. For every coverage mask keep the cheapest
// set so far by order count, then action count, then lexical order.
export function compileChecks(forms, factories) {
  if (!Array.isArray(factories) || !factories.length || factories.length > 12 ||
      Array.from(factories).some(make => typeof make !== 'function'))
    throw Error('Use between one and twelve trusted local examples.');
  const best = new Map();
  let coverage = 0, tested = 0;
  for (const steps of orders(forms)) {
    let mask = 0;
    for (const [i, create] of factories.entries()) {
      const result = run(create, steps);
      if (result.first >= 0) mask |= (1 << i);
    }
    tested++;
    coverage |= mask;
    if (mask && shorter(steps, best.get(mask))) best.set(mask, steps);
  }
  const cost = group => group.reduce((n, order) => n + order.length, 0);
  const better = (a,b) => !b || a.length < b.length ||
    (a.length === b.length && (cost(a) < cost(b) ||
      (cost(a) === cost(b) && a.join() < b.join())));
  const dp = new Map([[0, []]]);
  for (const [add, steps] of best) {
    for (const [mask, group] of [...dp]) {
      const union = mask | add;
      if (union === mask) continue;
      const candidate = [...group, steps].sort();
      if (better(candidate, dp.get(union))) dp.set(union, candidate);
    }
  }
  return {
    forms, tested, checks: dp.get(coverage),
    unseen: factories.flatMap((_, i) => (coverage & (1 << i)) ? [] : [i]),
  };
}

// Compare two fresh adapters on identical orders. Count NEW problems
// separately, even when the old example now works. Missing evidence in
// either version is never credited as a fix.
function pairResult(left, right) {
  if ([left,right].some(result => result.timeline.some(event =>
    event.write === unknown || event.list === unknown || event.reason === unknown))) return 'unknown';
  if (right.first < 0) return left.first < 0 ? 'matched' : 'cleared';
  return left.first < 0 ? 'newHolds' : 'remaining';
}

export function compareVersions(before, after, forms) {
  return finish(compareBatches(before, after, forms));
}

export function* compareBatches(before, after, forms) {
  if (typeof before !== 'function' || typeof after !== 'function')
    throw Error('Two local test adapters are required.');
  const tally = { matched:0, cleared:0, newHolds:0, remaining:0, unknown:0 };
  const examples = {};
  let total = 0, unstable = false;
  for (const steps of orders(forms)) {
    const left = run(before, steps), right = run(after, steps);
    total++;
    if (total % 64 === 0) yield total;
    const key = pairResult(left,right);
    // A claimed repair must have the same classification after a fresh
    // reset. Do not award credit if reading the same case disagrees.
    if (key !== pairResult(run(before,steps),run(after,steps))) {
      unstable = true;
      tally.unknown++;
      if (shorter(steps,examples.unknown)) examples.unknown = steps;
    } else {
      tally[key]++;
      if (key !== 'matched' && shorter(steps, examples[key])) examples[key] = steps;
    }
  }
  return {
    forms, total, ...tally, examples, unstable,
    status:unstable ? 'unstable' : tally.newHolds || tally.remaining || tally.unknown ? 'hold' : 'clear',
  };
}

// A connector can expose a start and a completion separately. This lets
// trusted local tests pause after capturing the form, finish another job,
// then resume the first. Check the saved list at every boundary, even when
// the attempted write was refused. Never return records or errors.
export function exerciseOverlap(create, moves) {
  const expected = new Set(), ids = new Map(), owners = new Map(), open = new Map();
  const timeline = [];
  let adapter;
  try { adapter = create(); } catch { /* leave unavailable */ }
  let peak = 0;
  for (const { action, job, letter, repeat } of moves) {
    const input = inputs[letters.indexOf(letter)];
    let write = unknown, list = unknown, detail = unknown;
    if (action === 'start') {
      let finish;
      try {
        finish = adapter.begin(Object.freeze({ ...input, repeat }));
        if (typeof finish === 'function') write = 'ok';
      } catch { /* do not repeat a failed start */ }
      open.set(job, finish);
      peak = Math.max(peak,open.size);
    } else {
      const finish = open.get(job);
      open.delete(job);
      expected.add(input.trace);
      try {
        const saved = finish();
        write = compare(saved, input);
        if (write === 'ok') {
          const id = saved.id;
          if (ids.has(input.trace) && ids.get(input.trace) !== id) write = 'replaced';
          else if (owners.has(id) && owners.get(id) !== input.trace) write = 'shared';
          else {
            ids.set(input.trace,id);
            owners.set(id,input.trace);
          }
        }
      } catch { write = unknown; }
    }
    try {
      const view = adapter.read();
      list = snapshot(view,expected);
      detail = list === 'ok' ? snapshot(view,expected,ids) : list;
    } catch { list = detail = unknown; }
    timeline.push({ action, job, letter, repeat, write, list, reason: write === 'ok' ? detail : write, open:open.size });
  }
  const first = timeline.findIndex(x=>x.reason !== 'ok');
  return { timeline, peak, first, ending:timeline.at(-1).list, result:first < 0 ? 'ok' : timeline[first].reason };
}
