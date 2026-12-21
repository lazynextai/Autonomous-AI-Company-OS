// Enumerate every result on invented records at build time. The visitor
// needs no network requests, personal data, external scripts or accounts.
import { exampleSet } from "../../worker/scripts/release-set-matrix.mjs";
import { recipientCheck } from "../../worker/src/delivery/recipient.ts";
import { reconcile } from "../../worker/src/delivery/release-set.ts";

const marks = ["matched", "different", "unverified"];
const codes = { aligned: "A", recipient: "X", unverified: "U" };
const letters = ["A", "B", "C", "D", "E", "F"];
const places = ["Header", "Article", "Footer"];

export async function outcomes(forms) {
  const {records, request, now} = exampleSet(forms);
  let ledger = "";
  // Each position is one digit in base three, in screen order.
  for (let index = 0; index < 3 ** records.length; index++) {
    const rows = records.map((r, i) => ({...r, mapping: marks[Math.floor(index / (3 ** i)) % 3]}));
    const state = await reconcile(request, rows, true, now);
    if (!Object.hasOwn(codes, state)) throw Error("Unexpected sample state");
    ledger += codes[state];
  }
  return ledger;
}

const counts = [1, 2, 3];
const tables = await Promise.all(counts.map(outcomes));
export function addressMarkup() {
  const {records} = exampleSet();
  const options = counts.map((n,i) =>
    '<option value="' + n * 2 + '" data-decisions="' + tables[i] + '"' + (n === 3 ? ' selected' : '') + '>' +
    n + (n === 1 ? ' form' : ' forms') + ' · ' + n * 2 + ' signups</option>').join('');
  const rows = records.map(({trace,id},i) => {
    const place = places[Math.floor(i/2)] + " · " + (i % 2 ? 1280 : 390) + " px";
    const choices = [...records, {}].map(({trace: alias},j) => {
      const state = marks.indexOf(recipientCheck(trace, alias));
      const letter = letters[j] || "?";
      return '<option value="' + letter + '" data-mark="' + state + '">' + letter + '</option>';
    }).join('');
    return `<tr><th scope="row">${place}<small>Record ${id}</small></th>
      <td>${letters[i]}</td>
      <td><select aria-label="Saved address for ${place}" data-saved>${choices}</select></td>
      <td data-finding></td></tr>`;
  }).join("");
  return `<div class="swap-tools"><label for="form-count">Example size</label>
    <select id="form-count">${options}</select></div>
    <div class="swap-card">
      <table><caption>Compare the test addresses</caption>
      <thead><tr><th scope="col">Form</th><th scope="col">Typed</th><th scope="col">Saved</th><th scope="col">Result</th></tr></thead>
      <tbody>${rows}</tbody></table>
      <div id="swap-answer" role="status" aria-atomic="true"><strong></strong><p></p></div>
    </div>`;
}
