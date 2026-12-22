// Bounded fault tests, not data about customers or accuracy on unseen work.
// Each mutation starts with a fresh copy. Fail on any unexpected approval.
import { checkOutcome } from "./check.mjs";
import { example, exampleTime } from "./examples.mjs";

export const expected = {
  signup: "value",
  agent: "limit",
  payment: "repeated",
  crm: "target",
  order: "value",
  refund: "value",
  email: "absent",
  code: "actor",
  website: "value",
  automation: "order",
  handover: "value",
  enterprise: "actor",
};

export function audit() {
  let valid = 0,
    held = 0,
    reopened = 0;
  for (const kind of Object.keys(expected)) {
    const base = example(kind, "clean");
    const n = base.plan.steps.length;
    function run(input, accept, changed = false) {
      const r = checkOutcome(input.plan, input.readings, exampleTime);
      if (accept ? r.code !== "match" : r.status === "review" || (changed && !r.reopened))
        throw Error("Unexpected decision in " + kind + " at " + (valid + held));
      if (accept) valid++;
      else held++;
      if (r.reopened) reopened++;
    }
    run(base, true);
    // Every subset of expected observations. Partial readings never pass.
    for (let mask = 0; mask < 2 ** n; mask++) {
      const input = structuredClone(base);
      const r = input.readings[0];
      r.events = r.events.filter((_, i) => mask & (1 << i));
      run(input, mask === 2 ** n - 1);
      r.complete = false;
      run(input, false);
      const prefix = r.events.every((e, i) => e.step === input.plan.steps[i].step);
      input.readings.push({ ...base.readings[0], at: r.at + 1 });
      run(input, prefix);
    }
    // All sequences of the expected length, including arbitrary repetitions.
    for (let k = 0; k < n ** n; k++) {
      const input = structuredClone(base);
      const r = input.readings[0];
      const selection = Array.from({ length: n }, (_, i) => Math.floor(k / n ** i) % n);
      r.events = selection.map((idx, i) => ({
        ...base.readings[0].events[idx],
        record: "OBS-" + i,
        at: r.at - n + i,
      }));
      run(
        input,
        selection.every((v, i) => v === i),
      );
    }
    for (let i = 0; i < n; i++) {
      for (const change of [
        (e) => (e.by = "OTHER-8"),
        (e) => (e.to = "OTHER-9"),
        (e) => (e.value = false),
        (e) => (e.subject = "WRONG-1"),
        (e) => (e.step = "unknown"),
        (e) => (e.result = "failed"),
        (e) => (e.at = exampleTime + 1),
        (e) => (e.detail = "not allowed"),
        (_, events) => events.splice(i, 1),
        (e, events) => events.push({ ...e, record: "EXTRA-99", at: events.at(-1).at }),
      ]) {
        const altered = structuredClone(base);
        const r = altered.readings[0];
        change(r.events[i], r.events);
        run(altered, false);
        r.at++;
        run({ plan: base.plan, readings: [base.readings[0], r] }, false, true);
      }
    }
  }
  return {
    invented: true,
    kinds: Object.keys(expected).length,
    valid,
    held,
    reopened,
    total: valid + held,
  };
}
