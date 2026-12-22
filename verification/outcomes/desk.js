const el = (id) => document.getElementById(id);
let data = null,
  assessment = null,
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
  el("sample-files").hidden = el("result").hidden = true;
  resetReceipt();
  el("jump").replaceChildren();
  for (const id of ["summary", "counts", "topic", "reason", "steps", "problem"]) el(id).textContent = "";
  if (inputs) el("plan").value = el("log").value = "";
  el("compare").disabled = !el("plan").files.length || !el("log").files.length;
  el("watch").disabled = !el("plan").files.length;
}
function rowAt(i) {
  index = i;
  el("jump").selectedIndex = i;
  const row = assessment.rows[i],
    def = workflows[row.kind];
  el("topic").textContent = row.task + " · " + row.title;
  el("summary").textContent =
    (row.reopened ? "Earlier match reopened. " : "") +
    (row.checkpoint ? "Check “" + row.checkpoint + "”. " : "") +
    def.question;
  el("reason").textContent = row.next;
  el("steps").textContent =
    def.steps.map((s) => s[1]).join(" → ") +
    ". Readings examined · " +
    row.observations +
    (row.expires ? ". Recheck before " + new Date(row.expires * 1000).toLocaleString() : "");
}
function renderReport() {
  resetReceipt();
  clearTimeout(timer);
  const now = clock();
  assessment = inspect(data.plan, data.log, now);
  const { tally, scope, rows } = assessment;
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
  el("jump").replaceChildren(
    ...rows.map((r) => new Option("Plan " + r.position + " · " + r.task, r.position)),
  );
  el("next-item").hidden = rows.length < 2;
  el("sample-files").hidden = scope !== "example";
  el("result").hidden = false;
  rowAt(0);
  const deadline = nextDeadline(data.plan, assessment, now);
  if (Number.isFinite(deadline))
    timer = setTimeout(
      renderReport,
      Math.min(2147483647, Math.max(1, deadline * 1000 - Date.now() + 10)),
    );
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
    rowAt((index + 1) % assessment.rows.length);
    el("topic").focus();
  }
};
el("jump").onchange = () => {
  if (current()) rowAt(el("jump").selectedIndex);
};
el("clear").onclick = () => clearAll(true);
for (const id of ["plan", "log"]) el(id).onchange = () => clearAll(false);
el("compare").onclick = async () => {
  clearAll(false);
  const turn = generation;
  el("compare").disabled = true;
  try {
    const [plan, log] = await Promise.all(
      ["plan", "log"].map(async (id) => {
        return readInput(el(id).files[0]);
      }),
    );
    if (turn !== generation) return;
    data = { plan, log };
    renderReport();
  } catch {
    if (turn !== generation) return;
    clearAll(false);
    el("problem").textContent =
      "Hold. Check both file formats, the time window, unique record numbers and file sizes.";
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
    result = await compareSummary(selected.plan, selected.log, await readInput(file), clock());
  } catch {
    result = "invalid";
  }
  if (token !== receiptVersion || !current()) return;
  el("receipt-check").textContent = {
    invalid: "This file is unreadable or has an invalid date.",
    different: "The summary or the inputs differ. Keep both copies and review the difference.",
    matches: "Matches these inputs now. Confirm the source before relying on it.",
    changed: "The report matched at the time. Its result has since changed or expired.",
  }[result];
};
el("export-note").onclick = () => {
  if (!current()) return;
  const r = assessment.rows[index];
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
async function watch(handle, plan, turn, prior) {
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
      data = { plan, log };
      renderReport();
    } else current();
    el("watch-note").textContent =
      "Watching one local file · " +
      log.readings.length +
      " readings · last read " +
      new Date().toLocaleTimeString();
    const end = Math.min(...plan.plans.map((p) => p.until)) * 1000;
    nextRead = setTimeout(
      () => watch(handle, plan, turn, log.readings),
      Math.max(1, Math.min(15000, end - Date.now() + 10)),
    );
  } catch {
    if (turn === generation)
      halt(
        "Monitoring stopped. Check permission times, file access and the entire history. Do not rely on the earlier result.",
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
    await watch(handle, plan, turn, []);
  } catch {
    if (turn === generation)
      halt("No file is being watched. Choose the agreed plan and its authorized readings to start.");
  }
};
el("stop-watch").onclick = () => clearAll(true);
window.addEventListener("pagehide", () => clearAll(true));
clearAll(true);
