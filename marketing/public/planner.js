import { readBrief, saveText } from "./brief.js";

const byId = (id) => document.getElementById(id);
const planner = byId("planner");
const checks = [...planner.querySelectorAll('input[type="checkbox"]')];
const choices = { review: "R", monitor: "M", mail: "E", enough: "K" };
const select = byId("need");
const forms = byId("forms");

function update() {
  const flags = checks.map((el) => Number(el.checked)).join("");
  const result = readBrief(`LN-${choices[select.value]}${forms.value}-${flags}`);
  byId("save-plan").disabled = !result;
  if (!result) return;
  byId("fit").textContent = result.progress + " " + result.advice;
  byId("scope").textContent = result.scope;
  byId("outcome").textContent = result.title;
  byId("plan-code").textContent = result.code;
  const tasks = result.missing.length
    ? result.missing
    : ["Verify the four answers with the site owner before any work."];
  byId("remaining").replaceChildren(
    ...tasks.map((text) => {
      const li = document.createElement("li");
      li.textContent = text;
      return li;
    }),
  );
  return result;
}
byId("save-plan").addEventListener("click", () => {
  const result = update();
  if (result) saveText(result.text, "Lazynext-preparation.txt");
});
byId("reset-plan").addEventListener("click", () => {
  select.selectedIndex = 0;
  forms.selectedIndex = 0;
  checks.forEach((el) => {
    el.checked = false;
  });
  update();
  select.focus();
});
planner.addEventListener("change", update);
window.addEventListener("pageshow", update);
update();
planner.hidden = false;
byId("summary").hidden = false;
