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
