// No network or customer data. Only run adapter code you already trust.
// Never pass a path to executable code. An order file contains data only.
import { readFileSync, lstatSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { analyze, compareVersions, compileChecks, recipe, replay } from '../../marketing/public/order-engine.js';
import { example, samples } from '../../marketing/public/order-examples.js';
import { newsletter, recordForInbox } from '../src/delivery/subscriber.ts';

export function localMapping(map = input => newsletter(input.email, input.destination)) {
  const saved = new Map();
  return {
    submit(input) {
      const row = recordForInbox(input, map(input));
      // The example test list keeps one row per record number. It refuses
      // to replace a row on a retry. The attempted write is checked too.
      if (!saved.has(row.id)) saved.set(row.id, { ...row });
      return row;
    },
    read() { return { complete:true, records:[...saved.values()] }; },
  };
}

export function loadOrder(path) {
  const info = lstatSync(path);
  if (!info.isFile() || info.size > 256) throw Error('Expected a short, regular file.');
  const raw = readFileSync(path, 'utf8');
  const value = JSON.parse(raw);
  const parsed = recipe(value.forms, value.steps);
  // Accept exactly the canonical exported representation. Reject duplicate
  // keys, unexpected values and even well formed additional metadata.
  if (value.format !== parsed.format || raw.trim() !== JSON.stringify(parsed))
    throw Error('Use an unchanged order file from the practice page.');
  return parsed;
}

// Validate the local mapper before trusting a result. Callers can replace
// create with their own synchronous, fresh, offline test adapter.
export function check(create, forms, orders = []) {
  if (!orders.length) {
    const { status, total, actions, held, unknown, missed, example } = analyze(create, forms);
    return { status, total, actions, held, unknown, missed, shortest:example?.steps ?? null };
  }
  const results = orders.map(steps => {
    const test = recipe(forms, steps);
    const before = replay(create, test), after = replay(create, test);
    return { steps, result:JSON.stringify(before) === JSON.stringify(after) ? before.result : 'unstable' };
  });
  return { status:results.every(row => row.result === 'ok') ? 'clear' : 'hold', results };
}

export function study(forms) {
  const fixtures = Object.keys(samples);
  const compiled = compileChecks(forms, fixtures.map(example));
  const smallSet = compiled.checks;
  const faults = fixtures.map(name => {
    const create = example(name);
    const outcome = check(create, forms);
    const detectedBy = smallSet.filter(steps => replay(create, recipe(forms, steps)).result !== 'ok');
    if (!!outcome.held !== !!detectedBy.length || outcome.status === 'unstable')
      throw Error('The quick checks did not match the full example set.');
    return { name, held:outcome.held, unknown:outcome.unknown, missed:outcome.missed,
      shortest:outcome.shortest, detectedBy };
  });
  const sample = check(localMapping,forms);
  if (sample.status !== 'clear' || check(localMapping,forms,smallSet).status !== 'clear')
    throw Error('The sample mapping failed. Review it before use.');
  return {
    forms, orders:compiled.tested, actions:sample.actions, quick:smallSet, sample,
    partialRepair:compareVersions(example('list'), example('double'), forms),
    outsideScope:compiled.unseen.map(i => fixtures[i]), faults,
  };
}

function main(args) {
  if (args.length === 1 && args[0] === '--study') {
    console.log(JSON.stringify({
      scope:'Invented examples. All serial orders, with zero or one retry per order.',
      quick:'A minimum cover of the detectable examples only. New failures can escape these checks.',
      results:[1,2,3].map(study),
    }, null, 2));
    return;
  }
  if (args.length > 1) throw Error('One order file at most.');
  const test = args.length ? loadOrder(args[0]) : null;
  const outcome = test ? check(localMapping,test.forms,[test.steps]) : check(localMapping,3);
  console.log(JSON.stringify({ scope:'Local sample mapping only', ...outcome }, null, 2));
  if (outcome.status !== 'clear') process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); }
  catch {
    console.error('Held. Use a saved order.json or run the local sample without a file.');
    process.exitCode = 2;
  }
}
