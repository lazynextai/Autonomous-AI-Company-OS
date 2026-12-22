const el = (id) => document.getElementById(id);
const set = (id, text) => {
  el(id).textContent = text;
};
const readout = (at) => new Date(at * 1000).toISOString().replace("T", " ").slice(0, 19);
const utc = () => Math.floor(Date.now() / 1000);
const log = { format: "ln-observations/1", scope: "private-test", readings: [] };
let entry = null,
  last = null,
  dirty = false,
  revision = 0;
for (const [id, d] of Object.entries(workflows)) el("kind").add(new Option(d.name, id));
function choose() {
  if (!entry) return;
  const item = workflows[entry.kind].steps.find((s) => s[0] === el("step").value);
  const unit = item?.[2] || "extra";
  set(
    "value-label",
    (meaning[unit] || "Extra action number")
      .replace("Maximum US cents allowed", "Total recorded cost in US cents")
      .replace("Expected", "Observed")
      .replace("Allowed", "Observed"),
  );
  set(
    "target-label",
    entry.kind === "code" && ["build", "verify"].includes(el("step").value)
      ? "Observed build number"
      : "Destination number",
  );
  el("boolean-value").hidden = unit !== "pass";
  el("numeric-value").hidden = unit === "pass";
  el("value").value = el("pass").value = "";
  return unit;
}
function update() {
  el("resume").hidden = !!entry || log.readings.length > 0;
  el("record").hidden = !entry;
  el("save").disabled = !!entry || log.readings.length === 0;
  el("start").disabled = !!entry || log.readings.length >= 5000;
  for (const c of el("references").querySelectorAll("input,select")) c.disabled = !!entry;
  set(
    "count-readings",
    log.readings.length +
      " saved in this page · " +
      log.readings.filter((r) => r.complete).length +
      " marked complete · " +
      (dirty ? "download required" : "no pending download"),
  );
  el("events").replaceChildren();
  if (!entry) return;
  for (const [i, e] of entry.events.entries()) {
    const row = document.createElement("li");
    row.textContent = [
      i < (last?.events.length || 0) ? "Earlier" : "Pending",
      e.record,
      readout(e.at),
      e.step,
      e.subject,
      e.by,
      e.to,
      e.value,
      e.result,
    ].join(" · ");
    el("events").append(row);
  }
  el("undo").disabled = entry.events.length <= (last?.events.length || 0);
}
function clearEvent() {
  for (const key of [
    "record-id",
    "subject",
    "actor",
    "target",
    "value",
    "result",
    "pass",
    "at",
    "step",
  ]) {
    el(key).value = "";
    el(key).removeAttribute("aria-invalid");
  }
  el("complete").checked = false;
  set("entry-error", "");
  choose();
}
function closeEntry() {
  last = entry = null;
  clearEvent();
  set("identity", "");
  update();
}
el("start").onclick = () => {
  revision++;
  try {
    set("start-error", "");
    const kind = el("kind").value,
      id = "JOB-" + numeric("job"),
      build = "BUILD-" + numeric("version"),
      observer = "ROLE-" + numeric("observer");
    last = log.readings.findLast((r) => r.id === id);
    if (last && (last.kind !== kind || last.build !== build || last.observer !== observer))
      throw Error(
        "Use the original job, version and observer together. A new version requires a new job.",
      );
    entry = {
      format: "ln-outcome-reading/1",
      scope: log.scope,
      id,
      build,
      kind,
      observer,
      events: [...(last?.events || [])],
    };
    set("identity", [id, workflows[kind].name, build, observer].join(" · "));
    el("step").replaceChildren(new Option("Choose an action", ""));
    for (const [name, title] of workflows[kind].steps) el("step").add(new Option(title, name));
    el("step").add(new Option("Other action", "extra"));
    clearEvent();
    update();
    el("event-title").focus();
  } catch (e) {
    set("start-error", e.message);
  }
};
el("step").onchange = choose;
el("now").onclick = () => {
  el("at").value = readout(utc());
};
el("append").onclick = () => {
  try {
    const step = el("step").value,
      result = el("result").value;
    if (!entry || !step || !result) throw Error("Choose the observed action and its result.");
    if (entry.events.length >= 32) throw Error("This record exceeds 32 actions. Hold the review.");
    const unit = workflows[entry.kind].steps.find((s) => s[0] === step)?.[2] || "extra";
    let value;
    if (unit === "pass") {
      if (!el("pass").value) throw Error("Choose the visible result.");
      value = el("pass").value === "yes";
    } else if (["limit", "cents", "units"].includes(unit)) value = numeric("value", 1000000000, 0);
    else
      value =
        (unit === "version" ? "BUILD" : prefix[unit] || unit.toUpperCase()) + "-" + numeric("value");
    const when = el("at").value,
      at = Date.parse(when.replace(" ", "T") + "Z") / 1000;
    if (
      !Number.isSafeInteger(at) ||
      !stamp(at) ||
      when !== readout(at) ||
      at > utc() ||
      at < (entry.events.at(-1)?.at || 0)
    )
      throw Error("Use a valid UTC time in order, no later than now.");
    const by = "ROLE-" + numeric("actor"),
      subject = "ITEM-" + numeric("subject");
    if (by === entry.observer) throw Error("Record your own actions through a separate observer.");
    const to =
      (entry.kind === "code" && ["build", "verify"].includes(step) ? "BUILD-" : "PLACE-") +
      numeric("target");
    const record = "READ-" + numeric("record-id");
    entry.events.push({ step, by, to, subject, record, result, at, value });
    clearEvent();
    update();
    el("step").focus();
  } catch (e) {
    set("entry-error", e.message);
  }
};
el("undo").onclick = () => {
  if (entry && entry.events.length > (last?.events.length || 0)) {
    entry.events.pop();
    el("complete").checked = false;
    update();
  }
};
el("finish").onclick = () => {
  if (!entry) return;
  if ([...el("event-inputs").querySelectorAll("input,select")].some((c) => c.value))
    return set("entry-error", "Finish entering the action before recording the reading.");
  const at = utc();
  if (at <= (last?.at || 0) || at < (entry.events.at(-1)?.at || 0))
    return set("entry-error", "A later reading needs a later observation time. Check the clock.");
  const sealed = { ...entry, at, complete: el("complete").checked };
  log.readings.push(sealed);
  if (new TextEncoder().encode(JSON.stringify(log)).length > sizeLimit) {
    log.readings.pop();
    return set(
      "entry-error",
      "This observation would exceed the file limit. Keep the originals and hold the review.",
    );
  }
  dirty = true;
  closeEntry();
  el("save").focus();
};
el("cancel").onclick = () => {
  if (window.confirm("Discard this unfinished reading? Recorded readings will stay.")) closeEntry();
};
el("save").onclick = () => {
  if (entry || !log.readings.length) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(log)], { type: "application/json" }));
  a.download = "Independent-readings.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  dirty = false;
  update();
  set(
    "count-readings",
    log.readings.length + " readings prepared. Check the downloaded file before clearing.",
  );
};
function clearPage() {
  revision++;
  el("previous").value = "";
  log.readings = [];
  dirty = false;
  el("kind").selectedIndex = 0;
  for (const f of el("references").querySelectorAll("input")) f.value = "";
  set("start-error", "");
  closeEntry();
}
el("reset-log").onclick = () => {
  if (window.confirm("Clear all readings from this page?")) clearPage();
};
window.addEventListener("beforeunload", (e) => {
  if (dirty || entry) {
    e.preventDefault();
    e.returnValue = true;
  }
});
window.addEventListener("pagehide", clearPage);
clearPage();
el("previous").onchange = async () => {
  const token = ++revision;
  const file = el("previous").files[0];
  el("previous").value = "";
  if (!file || entry || log.readings.length) return;
  try {
    if (file.size > sizeLimit) throw Error();
    const input = parseFile(await file.text());
    if (token !== revision || entry || log.readings.length) return;
    if (
      !exact(input, ["format", "scope", "readings"]) ||
      input.format !== log.format ||
      input.scope !== log.scope ||
      !Array.isArray(input.readings) ||
      !input.readings.length ||
      input.readings.length > 5000
    )
      throw Error();
    const prior = new Map();
    for (const r of input.readings) {
      if (
        !exact(r, readingKeys) ||
        r.scope !== log.scope ||
        r.format !== "ln-outcome-reading/1" ||
        typeof r.kind !== "string" ||
        !Object.hasOwn(workflows, r.kind) ||
        ![r.id, r.build, r.observer].every(ref) ||
        !stamp(r.at) ||
        r.at > utc() ||
        typeof r.complete !== "boolean" ||
        !Array.isArray(r.events) ||
        r.events.length > 32 ||
        !r.events.every((e, i) => isEvent(e) && e.at <= r.at && (!i || r.events[i - 1].at <= e.at))
      )
        throw Error();
      const earlier = prior.get(r.id);
      if (
        earlier &&
        (r.kind !== earlier.kind ||
          r.build !== earlier.build ||
          r.observer !== earlier.observer ||
          r.at <= earlier.at ||
          r.events.length < earlier.events.length ||
          earlier.events.some((e, i) => !same(e, r.events[i])))
      )
        throw Error();
      prior.set(r.id, r);
    }
    log.readings = input.readings;
    update();
    set("start-error", "");
  } catch {
    if (token === revision)
      set("start-error", "Check the original readings, file size and order. No reading was loaded.");
  }
};
