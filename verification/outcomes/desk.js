const el = (id) => document.getElementById(id);
let data = null,
  assessment = null,
  shownRows = [],
  unresolved = false,
  index = 0,
  generation = 0,
  timer;
const clock = () => Math.floor(Date.now() / 1000);
function saveFile(name, body, type) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([body], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
const saveJson = (name, value) =>
  saveFile(name + ".json", JSON.stringify(value, null, 2), "application/json");

function clearAll(inputs) {
  generation++;
  endWatch();
  clearTimeout(timer);
  data = assessment = null;
  unresolved = false;
  shownRows = [];
  el("sample-files").hidden = el("result").hidden = true;
  resetReceipt();
  el("jump").replaceChildren();
  for (const id of [
    "summary",
    "counts",
    "topic",
    "reason",
    "steps",
    "problem",
    "spend",
    "differences",
    "overall",
    "group-advice",
    "basis",
  ])
    el(id).textContent = "";
  if (inputs) el("plan").value = el("log").value = el("baseline").value = "";
  el("compare").disabled = !el("plan").files.length || !el("log").files.length;
  el("watch").disabled = !el("plan").files.length;
}
function rowAt(i) {
  index = i;
  el("jump").selectedIndex = i;
  const row = shownRows[i],
    def = workflows[row.kind];
  el("topic").textContent = row.task + " · " + row.title;
  el("summary").textContent =
    (row.reopened ? "Earlier match reopened. " : "") +
    (row.checkpoint ? "Check “" + row.checkpoint + "”. " : "") +
    def.question;
  el("reason").textContent = row.next;
  el("proof").open = false;
  el("differences").replaceChildren(
    ...detailsFor(data.plan, data.log, row).map((text) => {
      const li = document.createElement("li");
      li.textContent = text;
      return li;
    }),
  );
  el("steps").textContent =
    def.steps.map((s) => s[1]).join(" → ") +
    ". Readings examined · " +
    row.observations +
    (row.expires ? ". Recheck before " + new Date(row.expires * 1000).toLocaleString() : "");
}
function updateList() {
  const { rows, tally } = assessment;
  const hasHolds = tally.stop + tally.unknown > 0;
  if (!hasHolds) unresolved = false;
  el("show-blockers").hidden = !hasHolds || !tally.review;
  el("show-blockers").textContent = unresolved ? "Show all tasks" : "Only unresolved tasks";
  shownRows = rows.filter((r) => !unresolved || r.status !== "review");
  el("jump").replaceChildren(
    ...shownRows.map((r) => new Option("Plan " + r.position + " · " + r.task, r.position)),
  );
  el("next-item").hidden = shownRows.length < 2;
  rowAt(0);
}
function renderReport() {
  resetReceipt();
  clearTimeout(timer);
  const now = clock();
  assessment = inspect(data.plan, data.log, now);
  const { tally, scope } = assessment;
  el("counts").textContent =
    (scope === "example" ? "Invented examples" : "Private tests") +
    " · " +
    tally.stop +
    " stopped · " +
    tally.unknown +
    " unclear · " +
    tally.review +
    " ready for human review · " +
    tally.reopened +
    " reopened";
  [el("overall").textContent, el("group-advice").textContent] = groupAdvice(assessment);
  el("basis").textContent = baselineNote(data.basis);
  el("spend").textContent = spendNote(data.plan, data.log, assessment);
  el("spend").hidden = !el("spend").textContent;
  el("sample-files").hidden = scope !== "example";
  el("result").hidden = false;
  updateList();
  const deadline = nextDeadline(data.plan, assessment, now);
  if (Number.isFinite(deadline))
    timer = setTimeout(renderReport, Math.min(2147483647, Math.max(1, deadline * 1000 - Date.now() + 10)));
}
function current() {
  if (!assessment || !data) return false;
  const update = inspect(data.plan, data.log, clock());
  if (JSON.stringify(update.rows) !== JSON.stringify(assessment.rows)) {
    renderReport();
    el("problem").textContent = "The evidence changed or expired. Review the new result before saving.";
    return false;
  }
  return true;
}
for (const b of document.querySelectorAll("[data-example]"))
  b.onclick = () => {
    clearAll(true);
    data = makeExamples(b.dataset.example, clock());
    renderReport();
  };
el("example-plan").onclick = () => {
  if (data?.plan.scope === "example") saveJson("Example-plan", data.plan);
};
el("example-log").onclick = () => {
  if (data?.log.scope === "example") saveJson("Example-readings", data.log);
};
el("next-item").onclick = () => {
  if (current()) {
    rowAt((index + 1) % shownRows.length);
    el("topic").focus();
  }
};
el("jump").onchange = () => {
  if (current()) rowAt(el("jump").selectedIndex);
};
el("show-blockers").onclick = () => {
  if (!current()) return;
  unresolved = !unresolved;
  updateList();
  el("topic").focus();
};
el("export-brief").onclick = () => {
  if (current())
    saveFile("Group-handover.txt", handoverText(assessment, data.basis), "text/plain;charset=utf-8");
};
el("clear").onclick = () => clearAll(true);
for (const id of ["plan", "log", "baseline"]) el(id).onchange = () => clearAll(false);
const mismatch =
  "Hold. The original copy could not be matched. Check for a missing task, a changed limit or a different history. Keep the original files.";
async function basisFor(plan, log, original) {
  return original ? checkBaseline(plan, log, await readInput(original), clock()) : null;
}
el("compare").onclick = async () => {
  clearAll(false);
  const turn = generation;
  const original = el("baseline").files[0];
  el("compare").disabled = true;
  try {
    const [plan, log] = await Promise.all(
      ["plan", "log"].map(async (id) => {
        return readInput(el(id).files[0]);
      }),
    );
    if (turn !== generation) return;
    const basis = await basisFor(plan, log, original);
    if (turn !== generation) return;
    data = { plan, log, basis };
    renderReport();
  } catch {
    if (turn !== generation) return;
    clearAll(false);
    el("problem").textContent = original
      ? mismatch
      : "Hold. Check both file formats, the time window, unique record numbers and file sizes.";
  } finally {
    if (turn === generation) el("compare").disabled = false;
  }
};
let receiptVersion = 0;
function resetReceipt() {
  receiptVersion++;
  el("receipt").value = "";
  el("receipt-check").textContent = "";
}
el("export-check").onclick = async () => {
  if (!current()) return;
  const shown = assessment;
  try {
    const record = await snapshot(data.plan, data.log, shown.checkedAt);
    if (shown === assessment && current()) saveJson("Private-review", record);
  } catch {
    if (shown === assessment)
      el("problem").textContent = "Cannot verify this summary. Keep the original files.";
  }
};
el("receipt").onchange = async () => {
  const file = el("receipt").files[0];
  resetReceipt();
  if (!file || !current()) return;
  const token = receiptVersion,
    selected = data;
  let result;
  try {
    result = await compareProgress(selected.plan, selected.log, await readInput(file), clock());
  } catch {
    result = { state: "invalid" };
  }
  if (token !== receiptVersion || !current()) return;
  if (result.state === "extended") {
    el("receipt-check").textContent =
      "Earlier records match. Added readings · " +
      result.added +
      ". No longer ready · " +
      (result.lost.join(", ") || "none") +
      ". Newly ready for review · " +
      (result.gained.join(", ") || "none") +
      ". Use the current group result.";
    return;
  }
  el("receipt-check").textContent = {
    invalid: "This file is unreadable or has an invalid date.",
    different: "The summary or the inputs differ. Keep both copies and review the difference.",
    matches: "Matches these inputs now. Confirm the source before relying on it.",
    changed: "The report matched at the time. Its result has since changed or expired.",
  }[result.state];
};
el("export-note").onclick = () => {
  if (!current()) return;
  const r = shownRows[index];
  saveFile(
    "Next-step.txt",
    [
      assessment.scope === "example" ? "Practice only" : "Private test",
      "Plan " + r.position,
      r.task,
      r.title,
      el("summary").textContent,
      r.next,
      "Checked " + new Date(assessment.checkedAt * 1000).toISOString(),
      assessment.notice,
    ].join("\n"),
    "text/plain",
  );
};
window.addEventListener("pageshow", (event) => {
  if (event.persisted) clearAll(true);
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && monitoring) {
    halt("Monitoring stopped when the page was hidden. Reopen both files to continue.");
    return;
  }
  if (!document.hidden && assessment) current();
});

let monitoring = false,
  nextRead;
function endWatch() {
  clearTimeout(nextRead);
  monitoring = false;
  el("watch-state").hidden = true;
  el("watch-note").textContent = "";
  el("log").disabled = false;
}
function halt(message) {
  clearAll(true);
  el("problem").textContent = message;
}
async function readInput(file) {
  if (!file || file.size > sizeLimit) throw Error();
  return parseFile(await file.text());
}
async function watch(handle, plan, turn, prior, original) {
  if (turn !== generation) return;
  try {
    allowed(plan, clock());
    const file = await handle.getFile();
    if (turn !== generation) return;
    allowed(plan, clock());
    const log = await readInput(file);
    if (turn !== generation) return;
    const now = clock();
    allowed(plan, now);
    requireExtension(prior, log);
    if (!data || prior.length !== log.readings.length) {
      // The plan is fixed and requireExtension already checked the prior prefix.
      const basis = data ? data.basis : await basisFor(plan, log, original);
      if (turn !== generation) return;
      allowed(plan, clock());
      data = { plan, log, basis };
      renderReport();
    } else current();
    el("watch-note").textContent =
      "Watching one local file · " +
      log.readings.length +
      " readings · last read " +
      new Date().toLocaleTimeString();
    const end = Math.min(...plan.plans.map((p) => p.until)) * 1000;
    nextRead = setTimeout(
      () => watch(handle, plan, turn, log.readings, original),
      Math.max(1, Math.min(15000, end - Date.now() + 10)),
    );
  } catch {
    if (turn === generation)
      halt(
        original && !data
          ? mismatch
          : "Monitoring stopped. Check permission times, file access and the entire history. Do not rely on the earlier result.",
      );
  }
}
el("watch-panel").hidden = typeof window.showOpenFilePicker !== "function";
el("watch").onclick = async () => {
  clearAll(false);
  const turn = generation,
    agreed = el("plan").files[0];
  el("log").value = "";
  el("compare").disabled = el("watch").disabled = true;
  try {
    const [handle] = await window.showOpenFilePicker({
      multiple: false,
      types: [{ description: "Independent readings", accept: { "application/json": [".json"] } }],
    });
    if (turn !== generation) return;
    const plan = await readInput(agreed);
    if (turn !== generation) return;
    // Reject invalid or ambiguous plans before touching the selected log.
    inspect(plan, { format: "ln-observations/1", scope: plan.scope, readings: [] }, clock());
    if (document.hidden) throw Error();
    monitoring = true;
    el("watch-state").hidden = false;
    el("log").disabled = true;
    await watch(handle, plan, turn, [], el("baseline").files[0]);
  } catch {
    if (turn === generation)
      halt("No file is being watched. Choose the agreed plan and its authorized readings to start.");
  }
};
el("stop-watch").onclick = () => clearAll(true);
window.addEventListener("pagehide", () => clearAll(true));
clearAll(true);
