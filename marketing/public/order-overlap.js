import { exerciseOverlap, recipe } from './order-engine.js';

// Every upper-case letter starts a distinct job. Its lower-case twin
// completes that same job. A C E are attempts 1–3 for the first signup,
// B D F for the other. Only starts on a given side have a fixed order.
const overlapJobs = 'ABCDEF';
const overlapClasses = ['AB','ABC','ABD','ABCD','ABCE','ABDF'];

export function* overlapPlans(limit = 2) {
  if (![0,1,2].includes(limit)) throw Error('Choose up to two retries.');
  function* walk(remaining, open, path) {
    if (!remaining && !open) yield path;
    for (const name of remaining) {
      const at = overlapJobs.indexOf(name);
      if (at > 1 && remaining.includes(overlapJobs[at-2])) continue;
      yield* walk(remaining.replace(name,''),open+name.toLowerCase(),path+name);
    }
    for (const name of open) yield* walk(remaining,open.replace(name,''),path+name);
  }
  for (const group of overlapClasses) if (group.length <= limit+2) yield* walk(group,'','');
}
const knownPlans = new Set(overlapPlans());

export function overlapRecipe(pair, steps) {
  if (typeof pair !== 'string' || pair.length !== 2 || !/^[A-F]{2}$/.test(pair) ||
      pair[0] >= pair[1] || !knownPlans.has(steps)) throw Error('Check the two signup letters and every start and finish.');
  return Object.freeze({format:'lazynext-overlap/1', pair, steps});
}

// Recognize only the small, exact format our own Save buttons produce.
// Rebuilding the record also rejects repeated keys, hidden fields and odd types.
export function readLabOrder(text) {
  if (typeof text !== 'string' || !text || text.length > 256) throw Error('Check the file.');
  const raw = text.trim();
  let saved;
  try {
    const value = JSON.parse(raw);
    if (value.format === 'lazynext-overlap/1') saved = overlapRecipe(value.pair,value.steps);
    if (value.format === 'lazynext-order/1') saved = recipe(value.forms,value.steps);
  } catch { /* Never repeat file content in an error. */ }
  if (!saved || JSON.stringify(saved) !== raw) throw Error('Choose an unchanged lab order.');
  return saved;
}

export function replayOverlap(create, saved) {
  if (saved?.format !== 'lazynext-overlap/1' || Object.keys(saved).length !== 3)
    throw Error('Choose an unedited overlap example.');
  const { pair,steps } = overlapRecipe(saved.pair,saved.steps);
  const moves = [...steps].map(c=>{
    const job = c.toUpperCase(), i = overlapJobs.indexOf(job);
    return {job, action:c===job?'start':'finish',letter:pair[i%2],repeat:Math.floor(i/2)};
  });
  return {pair,steps,...exerciseOverlap(create,moves)};
}

export function overlapExample(kind) {
  if (!['shared','double','second','fixed'].includes(kind)) throw Error('Choose an example.');
  return () => {
    const rows = new Map();
    let buffer;
    return {
      begin(input) {
        const {trace,destination,release,letter,repeat} = input;
        buffer = input.email;
        const exists = rows.has(trace);
        return () => {
          const row = {trace,destination,release,id:'saved-'+letter,mappedEmail:input.email};
          // A shared scratch field can be overwritten while this request is waiting.
          if (kind === 'shared') row.mappedEmail = buffer;
          // Checking at the start misses a write that finished during the gap.
          if (kind === 'double' && !exists && rows.has(trace))
            rows.set(trace+'-extra',{...row,id:'copy-'+letter});
          // Even if rejected, a second retry should never address another list.
          if (kind === 'second' && repeat === 2 && rows.has(trace) && buffer !== input.email)
            return {...row,destination:'wrong-list'};
          if (!rows.has(trace)) rows.set(trace, row);
          return row;
        };
      },
      read() { return {complete:true, records:[...rows.values()]}; },
    };
  };
}

export function compareOverlap(pair, before, after, limit=2) {
  let total=0, overlapping=0, beforeHeld=0, afterHeld=0, stillHeld=0, lost=0, fixed=0, missed=0, serialHeld=0;
  let first=null,regression=null,concealed=null;
  for (const steps of overlapPlans(limit)) {
    const test = overlapRecipe(pair,steps);
    const a = replayOverlap(before,test), b = replayOverlap(after,test);
    const bad = a.result !== 'ok', broken = b.result !== 'ok';
    if (a.peak>1) overlapping++;
    else if (bad) serialHeld++;
    if (bad) {
      beforeHeld++;
      first ??= test;
      if (a.ending === 'ok') { missed++; concealed ??= test; }
    }
    if (broken) afterHeld++;
    if (!bad && broken) { lost++; regression ??= test; }
    if (bad && !broken) fixed++;
    if (bad && broken) stillHeld++;
    total++;
  }
  return { total, overlapping, serialHeld, beforeHeld, afterHeld, stillHeld, lost, fixed, missed, first, regression, concealed };
}
