// A plan can describe an expected action. The builder deliberately has no
// export path for readings or an approval.
const prepared = new Map();
function field(id, title) {
  const label = document.createElement("label"),
    input = document.createElement("input");
  label.textContent = title;
  input.inputMode = "numeric";
  input.autocomplete = "off";
  input.id = id;
  label.append(input);
  el("plan-fields").append(label);
}
function destination(kind, i) {
  if (kind === "code" && i > 0) return "version-number";
  if (
    ["website", "handover", "enterprise"].includes(kind) ||
    (kind === "agent" && i < 3) ||
    (kind === "signup" && i < 2)
  )
    return "place-0";
  return "place-" + i;
}
function compose() {
  const kind = el("task-kind").value,
    def = workflows[kind];
  el("plan-fields").replaceChildren();
  el("task-question").textContent = def.question;
  el("plan-error").textContent = "";
  field("job-number", "Unique job number");
  field("version-number", "Version number");
  field("item-number", "Subject number, such as an order or item");
  field("observer-number", "Independent observer number");
  for (const unit of new Set(def.steps.map((s) => s[2]))) {
    if (meaning[unit]) field("unit-" + unit, meaning[unit]);
  }
  for (const [i, [, name]] of def.steps.entries()) {
    field("person-" + i, i + 1 + ". " + name + " · person or tool number");
    const place = destination(kind, i);
    if (!el(place)) field(place, name + " · destination number");
  }
}
function makePlan() {
  const kind = el("task-kind").value,
    def = workflows[kind];
  const id = "JOB-" + numeric("job-number"),
    build = "BUILD-" + numeric("version-number");
  const subject = "ITEM-" + numeric("item-number"),
    observer = "ROLE-" + numeric("observer-number");
  const expected = (unit) => {
    if (unit === "pass") return true;
    if (unit === "version") return build;
    if (["limit", "cents", "units"].includes(unit))
      return numeric("unit-" + unit, 1000000000, unit === "limit" ? 0 : 1);
    return (prefix[unit] || unit.toUpperCase()) + "-" + numeric("unit-" + unit);
  };
  const steps = def.steps.map(([step, , unit], i) => {
    const place = destination(kind, i);
    const to = place === "version-number" ? build : "PLACE-" + numeric(place);
    return { step, by: "ROLE-" + numeric("person-" + i), to, value: expected(unit) };
  });
  if (steps.some((s) => s.by === observer))
    throw Error("Use a separate observer who takes none of the actions.");
  for (const [i, j] of def.separate) {
    if (steps[i].by === steps[j].by)
      throw Error("Steps " + (i + 1) + " and " + (j + 1) + " require separate people or tools.");
  }
  return {
    format: "ln-outcome-plan/1",
    scope: "private-test",
    id,
    subject,
    build,
    kind,
    observer,
    steps,
  };
}
function describePlans() {
  el("permission").hidden = !prepared.size;
  const agentCount = [...prepared.values()].filter((p) => p.kind === "agent").length;
  el("agent-ceiling").hidden = agentCount < 2;
  // A change in membership invalidates the old shared allowance.
  el("agent-budget").value = "";
  el("agent-budget").removeAttribute("aria-invalid");
  el("plan-total").textContent = prepared.size + " of 200 plans prepared. No action has run.";
  el("pending-list").replaceChildren();
  for (const [id, p] of prepared) {
    const group = document.createElement("article"),
      heading = document.createElement("h3"),
      steps = document.createElement("ol"),
      remove = document.createElement("button");
    heading.textContent =
      id +
      " · " +
      workflows[p.kind].name +
      " · " +
      p.build +
      " · " +
      p.subject +
      " · observed by " +
      p.observer;
    for (const [i, s] of p.steps.entries()) {
      const li = document.createElement("li");
      li.textContent = [workflows[p.kind].steps[i][1], s.by, s.to, s.value].join(" · ");
      steps.append(li);
    }
    remove.textContent = "Remove " + id;
    remove.onclick = () => {
      prepared.delete(id);
      describePlans();
      el("add-plan").focus();
    };
    group.append(heading, steps, remove);
    el("pending-list").append(group);
  }
}
function clearPlans() {
  prepared.clear();
  el("duration").value = el("fresh").value = "";
  el("task-kind").value = "signup";
  compose();
  describePlans();
}
for (const key of Object.keys(scenarios)) el("task-kind").add(new Option(workflows[key].name, key));
el("task-kind").onchange = compose;
el("add-plan").onclick = () => {
  try {
    const p = makePlan();
    if (prepared.has(p.id) || prepared.size >= 200)
      throw Error("Use a unique job number for each of up to 200 plans.");
    prepared.set(p.id, p);
    compose();
    describePlans();
  } catch (e) {
    el("plan-error").textContent = e.message;
  }
};
el("save-plan").onclick = () => {
  el("plan-error").textContent = "";
  try {
    const from = clock(),
      until = from + numeric("duration", 44640) * 60,
      maxAge = numeric("fresh", 1440) * 60;
    if (!prepared.size || maxAge > until - from)
      throw Error("Check the saved plans and keep the age within the time allowed.");
    const plans = [...prepared.values()].map((p) => ({ ...p, from, until, maxAge }));
    if (!plans.every(validPlan)) throw Error("Check the required steps and independent roles.");
    const set = { format: "ln-outcomes/1", scope: "private-test", plans };
    if (plans.filter((p) => p.kind === "agent").length >= 2) {
      set.format = "ln-outcomes/2";
      set.agentBudget = numeric("agent-budget", 200000000000, 0);
    }
    saveJson("Agreed-plan", set);
    el("plan-total").textContent =
      plans.length +
      " plan(s) prepared for download. Permission ends by " +
      new Date(until * 1000).toLocaleString() +
      ".";
  } catch (e) {
    el("plan-error").textContent = e.message;
  }
};
el("clear-plan").onclick = clearPlans;
window.addEventListener("pagehide", clearPlans);
clearPlans();
