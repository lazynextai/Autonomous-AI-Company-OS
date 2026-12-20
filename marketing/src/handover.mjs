// Public, invented examples only. Run the actual set comparison at build time.
// The website gets six human-readable positions per case, never a real receipt.
import { reconcile } from "../../worker/src/delivery/release-set.ts";
import { exampleSet, vary } from "../../worker/scripts/release-set-matrix.mjs";

const scenarios = [
  ["balance", "Same total, one missing", "duplicate", { 1: "absent", 4: "extra" },
    "Six records can hide a lost signup.",
    "The wide header signup disappeared and the narrow footer signup arrived twice. Check how the two forms save entries. Keep the original evidence and avoid another submission."],
  ["same", "All six still match", "aligned", {},
    "All six originals still match.",
    "Each attempt has its own original entry in the right list and time window. A reviewer can consider this version. The check never publishes the site or accepts work on anyone’s behalf."],
  ["lost", "One record disappears", "missing", { 4: "absent" },
    "The footer lost a record.",
    "Earlier reports showed two entries per form. The narrow footer entry is now missing. Ask the owner to check retention and routing before any new test."],
  ["switch", "A replacement appears", "changed", { 2: "different" },
    "One entry changed identity.",
    "The narrow article signup still has one record, but its reference changed. Reconcile the replacement with the test list owner. A matching total alone cannot settle this."],
  ["late", "An entry is recreated", "timing", { 5: "late" },
    "The time no longer fits.",
    "The wide footer entry has the same reference, but its creation time falls after the earlier inspection. Check the record history and the clocks."],
  ["route", "One signup changes lists", "misrouted", { 0: "other-list" },
    "One record points to another list.",
    "The narrow header signup no longer matches the approved destination. Check the mapping with the list owner before making another change."],
  ["gap", "The reading is incomplete", "incomplete", { 3: "unreadable" },
    "We can’t tell what happened.",
    "The wide article entry could not be checked. A loss has not been established. Restore read access and check the original references together without submitting again."],
];
const forms = ["Header", "Article", "Footer"];
const labels = { same:"Match", absent:"Missing", different:"Replaced", late:"Later time",
  "other-list":"Wrong list", extra:"Duplicate", unreadable:"Unreadable" };
const { records, request, now } = exampleSet();
export const situations = await Promise.all(scenarios.map(async ([key, name, expected, changes, headline, next]) => {
  const reading = records.map((r, i) => {
    const kind = changes[i] ?? "same";
    const entries = kind === "unreadable" ? [] : vary(r, kind);
    return { entries, kind };
  });
  const complete = !reading.some(r => r.kind === "unreadable");
  const rows = reading.flatMap(r => r.entries);
  const state = await reconcile(request, rows, complete, now);
  if (state !== expected) throw new Error("Check invented example " + key);
  const decision = state === "aligned" ? "review" : state === "incomplete" ? "unknown" : "stop";
  return {
    key, name, headline, next, state, decision,
    total: complete ? String(rows.length) : "Unknown",
    attempts: reading.map(({entries, kind}, index) => ({
      form: forms[Math.floor(index / 2)],
      screen: index % 2 ? "1280" : "390",
      original: records[index].id,
      current: entries.map(r => r.id.replace("Copy-R5", "R7").replace("New-R3", "R8")).join(" + ") || (kind === "absent" ? "None" : "?"),
      result: labels[kind], changed: kind !== "same",
    })),
  };
}));

export function scenarioMarkup() {
  return situations.map((s, i) => `
    <article class="joint-case" data-case="${s.key}" data-result="${s.decision}" aria-labelledby="ex-${s.key}">
      <div class="joint-top"><h2 id="ex-${s.key}">${s.name}</h2><span>${i+1} of ${scenarios.length}</span></div>
      <div class="joint-count"><span>Original records <b>6</b></span><span>Current total <b>${s.total}</b></span></div>
      <table>
        <caption class="sr-only">Original and current entries for each signup</caption>
        <thead><tr><th scope="col">Form / px</th><th scope="col">Original</th><th scope="col">Now</th><th scope="col">Finding</th></tr></thead>
        <tbody>${s.attempts.map(a => `<tr${a.changed ? ' class="altered"' : ""}><th scope="row">${a.form} <span>${a.screen}</span></th><td>${a.original}</td><td>${a.current}</td><td>${a.result}</td></tr>`).join("")}</tbody>
      </table>
      <div class="joint-note"><span aria-hidden="true">↳</span> Each R number stands for one test entry.</div>
      <div class="joint-answer"><strong>${s.headline}</strong><p>${s.next}</p></div>
    </article>`).join("");
}

export function scenarioOptions() {
  return situations.map(s => `<option value="${s.key}">${s.name}</option>`).join("");
}
