import { workflows, checkOutcome } from "./outcome-engine.js";
import { example, exampleTime, scenarios, variations } from "./outcome-examples.js";

const at = (name) => document.getElementById("outcome-" + name);
const kinds = Object.keys(scenarios);
const kind = at("kind"),
  mode = at("mode");
for (const k of kinds) kind.add(new Option(workflows[k].name, k));
for (const [k, name] of Object.entries(variations)) mode.add(new Option(name, k));

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const human = (key) =>
  key
    .toLowerCase()
    .replace("-", " ")
    .replace(/^./, (c) => c.toUpperCase());
function describe(row, unit) {
  if (!row) return "No record";
  if (unit === "limit" || unit === "cents") return money.format(row.value / 100);
  if (unit === "units") return row.value + " items";
  if (unit === "pass") return "Passed";
  return human(row.value);
}
const descriptions = {
  clean:
    "A new reading checks the repaired example on version 13. The original version keeps its own result.",
  later: "The first reading matched. The next one contains a duplicate.",
  changed: "The total stayed the same, but an earlier record was replaced.",
  partial: "The observer could read only part of the sequence.",
  stale: "The reading has reached its time limit. It may no longer describe the current state.",
};
const status = { stop: "Hold this version", review: "Human decision needed", unknown: "Leave open" };
const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};

function evidence(plan, readings, result) {
  const def = workflows[plan.kind];
  const events = readings.at(-1).events;
  const earlier = readings.length > 1 ? readings[0].events : [];
  const rows = at("rows");
  rows.replaceChildren();
  for (let i = 0; i < Math.max(plan.steps.length, events.length); i++) {
    const index = def.steps.findIndex((s) => s[0] === events[i]?.step);
    const step = plan.steps[i],
      event = events[i];
    const expected = def.steps[i],
      actual = def.steps[index];
    const flagged = i === result.step;
    const li = node("div", undefined, "outcome-row");
    const title = expected?.[1] || "Additional record";
    li.append(node("h3", i + 1 + ". " + title));
    const pair = node("dl");
    let before = step ? describe(step, expected[2]) : "No extra step",
      after = describe(event, actual?.[2]);
    if (step && event) {
      if (step.step !== event.step) {
        before = expected[1];
        after = actual[1];
      } else if (step.by !== event.by) {
        before = human(step.by);
        after = human(event.by);
      } else if (step.to !== event.to) {
        before = human(step.to);
        after = human(event.to);
      } else if (earlier[i] && earlier[i].record !== event.record) {
        before = human(earlier[i].record);
        after = human(event.record);
      } else if (["code", "enterprise"].includes(plan.kind)) {
        before = human(step.by) + " · " + before;
        after = human(event.by) + " · " + after;
      } else if (plan.kind === "crm") {
        before = before + " · " + human(step.to);
        after = after + " · " + human(event.to);
      } else if (expected[2] === "limit") before = "Up to " + before;
    }
    if (!step && event) after = "Another " + human(event.step).toLowerCase();
    const mismatch = flagged || (event && (!step || event.step !== step.step));
    if (mismatch || !event) {
      li.classList.add("check-here");
      li.append(
        node("span", flagged ? "Check here" : !event ? "Unconfirmed" : "Also check", "outcome-flag"),
      );
    }
    const delta = event && earlier[i] && event.record !== earlier[i].record;
    for (const [label, value] of [
      [delta ? "Earlier" : "Expected", before],
      ["Observed", after],
    ]) {
      const group = node("div");
      group.append(node("dt", label), node("dd", value));
      pair.append(group);
    }
    li.append(pair);
    rows.append(li);
  }
}
function selectExample() {
  const name = kind.value,
    version = mode.value;
  const { plan, readings } = example(name, version);
  const result = checkOutcome(plan, readings, exampleTime);
  const task = workflows[name];
  at("ref").textContent = "Case " + (kinds.indexOf(name) + 1) + " / " + kinds.length;
  at("question").textContent = task.question;
  at("context").textContent = version === "problem" ? scenarios[name][1] : descriptions[version];
  at("state").textContent = result.reopened ? "Reopened · Hold" : status[result.status];
  at("summary").dataset.answer = result.status;
  at("title").textContent = result.title;
  at("effect").textContent =
    result.step === null
      ? {
          match: "Every required step matched in this reading.",
          stale: "Matching records alone cannot prove freshness.",
          incomplete: "We cannot tell what happened at the last step.",
        }[result.code] || "Review this reading."
      : "Look at step " +
        (result.step + 1) +
        ". " +
        (result.reopened ? "The earlier match no longer holds." : "The records disagree with the plan.");
  at("action").textContent = result.next;
  evidence(plan, readings, result);
  at("repair").textContent = version === "clean" ? "Try a late duplicate" : "Check a repair";
  return { name, version, result, task };
}
function change() {
  selectExample();
  // A selection stays in this page. The saved report carries its own link.
}
function restore() {
  const [k, m] = location.hash.slice(1).split("/");
  kind.value = kinds.includes(k) ? k : "signup";
  mode.value = Object.hasOwn(variations, m) ? m : "problem";
  selectExample();
}
kind.addEventListener("change", () => {
  mode.value = "problem";
  change();
});
mode.addEventListener("change", change);
at("next").addEventListener("click", () => {
  kind.value = kinds[(kinds.indexOf(kind.value) + 1) % kinds.length];
  mode.value = "problem";
  change();
});
at("repair").addEventListener("click", () => {
  mode.value = mode.value === "clean" ? "later" : "clean";
  change();
});
at("save").addEventListener("click", () => {
  const { name, version, result, task } = selectExample();
  const report = [
    "Lazynext · Invented example only",
    task.name,
    task.question,
    at("context").textContent,
    ...Array.from(at("rows").children, (el) => el.innerText),
    at("state").textContent,
    result.title,
    result.next,
    "No approval. No live system was checked.",
    "https://lazynext.com/outcomes#" + name + "/" + version,
  ];
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([report.join("\n\n")], { type: "text/plain" }));
  link.download = "Lazynext-example-" + name + "-" + version + ".txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
});
window.addEventListener("hashchange", restore);
restore();
at("desk").hidden = false;
