// All examples were generated during the site build. No URL, file, storage
// or network input is needed. Never save or transmit the visitor's choices.
const find = id => document.getElementById(id);
const options = find("scenario");
const situations = Array.from(document.querySelectorAll("[data-case]"));
const calls = Array.from(document.querySelectorAll("[data-call]"));
const explanations = {
  stop: "Hold for a fix",
  unknown: "Ask for evidence",
  review: "Send for review",
};
const selected = () => situations[options.selectedIndex];
const original = section => section.querySelector(".joint-answer");
function reset() {
  const current = selected();
  for (const section of situations) {
    section.hidden = section !== current;
    original(section).hidden = true;
  }
  for (const choice of calls) choice.setAttribute("aria-pressed", "false");
  find("call-reply").replaceChildren();
  find("call-next").hidden = true;
  find("case-announcement").textContent = current.querySelector("h2").textContent + ". Check the current entries.";
}
function answer(choice) {
  const current = selected();
  const result = current.dataset.result;
  for (const button of calls) button.setAttribute("aria-pressed", String(button === choice));
  const heading = document.createElement("strong");
  heading.textContent = (choice.dataset.call === result ? "Agreed. " : "Our call is different. ") + explanations[result] + ".";
  const explanation = original(current).cloneNode(true);
  explanation.hidden = false;
  find("call-reply").replaceChildren(heading, explanation);
  find("call-next").hidden = false;
}
function save() {
  const current = selected();
  const row = [...current.querySelectorAll("tr")].map(r =>
    [...r.cells].map(cell => cell.textContent.trim()).join("  |  "));
  const text = [
    "Lazynext  /  Handover exercise", "Invented data. No real release or approval.",
    "", current.querySelector("h2").textContent, ...row, "",
    "Suggested decision", explanations[current.dataset.result],
    original(current).querySelector("strong").textContent, original(current).querySelector("p").textContent,
    "", "For another review",
    "1. Confirm the written scope, version, list and time window.",
    "2. Compare the original references together without resubmitting.",
    "3. Hold on missing or contradictory evidence. Record who decides.",
    "4. Check the current handover, access expiry and removal plan.",
    "", "Practice  https://lazynext.com/handover",
  ].join("\n");
  const download = document.createElement("a");
  const uri = URL.createObjectURL(new Blob([text + "\n"], {type:"text/plain;charset=utf-8"}));
  download.href = uri;
  download.download = "Lazynext-example-" + current.dataset.case + ".txt";
  document.body.append(download);
  download.click();
  download.remove();
  setTimeout(() => URL.revokeObjectURL(uri), 5000);
}
options.addEventListener("change", reset);
for (const choice of calls) choice.addEventListener("click", () => answer(choice));
find("case-next").addEventListener("click", () => {
  options.selectedIndex = (options.selectedIndex + 1) % situations.length;
  reset();
  options.focus();
  options.scrollIntoView({block:"center"});
});
find("save-example").addEventListener("click", save);
options.selectedIndex = 0;
reset();
find("case-picker").hidden = false;
find("review-options").hidden = false;

// Only the isolated exercise below uses these inputs. Look up decisions
// precomputed by the actual review rules during the site build.
const sizes = find("form-count");
const addresses = [...document.querySelectorAll("[data-saved]")];
const answerBox = find("swap-answer");
const outcomes = {
  A: ["Ready for a person to review", "All test addresses match. Check the visible form and reply before accepting this version."],
  X: ["Hold for a fix", "Check how the form chooses the address to save. Keep the original records and correct the mapping before another test."],
  U: ["Ask for evidence", "The test list cannot confirm every address. Ask its owner to check the original entries without another submission."],
};
function judgeAddresses() {
  const n = Number(sizes.value);
  const visible = addresses.slice(0, n);
  let index = 0, wrong = 0, unknown = 0;
  for (const [i, field] of visible.entries()) {
    const mark = Number(field.selectedOptions[0].dataset.mark);
    index += mark * (3 ** i);
    wrong += Number(mark === 1);
    unknown += Number(mark === 2);
    const row = field.closest("tr");
    row.dataset.mark = String(mark);
    const finding = row.querySelector("[data-finding]");
    finding.textContent = ["Match", "Wrong", "Unknown"][mark];
  }
  const code = sizes.selectedOptions[0].dataset.decisions[index];
  const [heading, detail] = outcomes[code] || outcomes.U;
  answerBox.dataset.call = code;
  answerBox.querySelector("strong").textContent = heading;
  const tally = [n + " records", (n - wrong - unknown) + " matched"];
  if (wrong) tally.push(wrong + " wrong");
  if (unknown) tally.push(unknown + " unknown");
  answerBox.querySelector("p").textContent = tally.join(" · ") + ". " + detail;
}
function setAddresses(mixUp) {
  const n = Number(sizes.value);
  for (const [i, field] of addresses.entries()) {
    field.closest("tr").hidden = i >= n;
    for (const option of field.options) {
      option.disabled = option.hidden = option.index >= n && option.value !== "?";
    }
    field.selectedIndex = mixUp && i < 2 ? 1 - i : i;
  }
  judgeAddresses();
}
function saveAddresses() {
  const lines = ["Lazynext  /  Test address comparison", "Invented signups only. No approval or message.", ""];
  for (const field of addresses.slice(0, Number(sizes.value))) {
    const cells = field.closest("tr").cells;
    lines.push([cells[0].innerText.replace(/\s+/g," "), "typed " + cells[1].textContent,
      "saved " + field.value, cells[3].textContent].join("  |  "));
  }
  lines.push("", answerBox.querySelector("strong").textContent, answerBox.querySelector("p").textContent,
    "", "Only the fields in this example were checked. A real review needs a private test list, permission and a separate reviewer.",
    "Practice  https://lazynext.com/handover#address-check", "");
  const download = document.createElement("a");
  const uri = URL.createObjectURL(new Blob([lines.join("\n")], {type:"text/plain;charset=utf-8"}));
  download.href = uri;
  download.download = "Lazynext-invented-address-check.txt";
  document.body.append(download);
  download.click();
  download.remove();
  setTimeout(() => URL.revokeObjectURL(uri), 5000);
}
sizes.addEventListener("change", () => setAddresses(true));
for (const field of addresses) field.addEventListener("change", judgeAddresses);
find("swap-match").addEventListener("click", () => setAddresses(false));
find("swap-reset").addEventListener("click", () => setAddresses(true));
find("swap-save").addEventListener("click", saveAddresses);
sizes.value = "6";
setAddresses(true);
find("swap-lab").hidden = false;
find("swap-actions").hidden = false;
