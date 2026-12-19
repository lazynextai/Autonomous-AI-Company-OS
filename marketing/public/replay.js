import { saveText } from "./brief.js";

const root = document.getElementById("replay");
const selector = document.getElementById("scenario");
const cases = [...root.querySelectorAll(".trace-case")];
const frames = cases.map(el => [...el.querySelectorAll(".trace-frame")]);
const previous = document.getElementById("previous-round");
const next = document.getElementById("next-round");
const position = document.getElementById("round-number");
const announce = document.getElementById("round-change");
const download = document.getElementById("case-note");
const text = node => node.textContent.trim().replace(/\s+/g, " ");
let at = 0;

function show(i, notify = true) {
  const key = selector.selectedIndex;
  const steps = frames[key];
  if (!steps?.length) return;
  at = Math.max(0, Math.min(i, steps.length - 1));
  cases.forEach((el, n) => { el.hidden = n !== key; });
  steps.forEach((frame, n) => { frame.hidden = n !== at; });
  const current = steps[at];
  const count = (at + 1) + " of " + steps.length;
  position.textContent = count;
  previous.disabled = at === 0;
  next.textContent = at === steps.length - 1 ? "Start over" : "Next";
  if (previous.disabled && document.activeElement === previous) next.focus({preventScroll:true});
  if (notify) announce.textContent = count + ". " + text(current.querySelector("h3")) + ". " +
    text(current.querySelector(".trace-top span")) + ". " + text(current.querySelector("p"));
}
selector.addEventListener("change", () => show(0));
next.addEventListener("click", () => show(at === frames[selector.selectedIndex].length - 1 ? 0 : at + 1));
previous.addEventListener("click", () => show(at - 1));
download.addEventListener("click", () => {
  const key = selector.selectedIndex;
  const selected = cases[key];
  const lines = ["LAZYNEXT    /    INVENTED EXAMPLE    /    WEB-41", "",
    text(selected.querySelector("h2")), text(selected.querySelector("p")), "",
    "Full example, including any later changes. No website was tested.",
    "No customer approved this work. This file grants no permission.", ""];
  for (const step of frames[key]) {
    lines.push(text(step.querySelector("h3")) + "   /   " + text(step.querySelector(".trace-top span")));
    for (const pair of step.querySelectorAll(".trace-pair > div"))
      lines.push([...pair.children].map(text).join("   ·   "));
    lines.push(text(step.querySelector("p")), "");
  }
  lines.push("Check the current decision before acting. A downloaded copy cannot update itself.",
    "https://lazynext.com/replay", "");
  saveText(lines.join("\n"), "Lazynext-example-" + selector.value + ".txt");
});
show(0, false);
for (const el of root.querySelectorAll(".trace-choices,.trace-controls,.trace-export")) el.hidden = false;
window.addEventListener("pageshow", () => show(at, false));
