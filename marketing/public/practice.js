import { topics, suggestTopics } from "./goals.js";
import {
  actions,
  choices,
  replay,
  restore,
  start,
  cents,
  usd,
  goalBudget,
  defaults,
  comparison,
  finding,
  handover,
  maxMoves,
} from "./rehearsal.js";

const el = (id) => document.getElementById(id);
const text = (id, message) => {
  el(id).textContent = message;
};
function make(tag, label, className) {
  const node = document.createElement(tag);
  node.textContent = label;
  if (className) node.className = className;
  return node;
}
function button(label, fn, className) {
  const node = make("button", label, className);
  node.type = "button";
  node.addEventListener("click", fn);
  return node;
}
const samples = {
  agency: "Check a lost signup, a duplicate payment and an agent over budget",
  shop: "Check stock, a partial refund and a missing email",
  team: "Review a code change, two approvals and a handover",
};
const selector = new Map();
let selected = [],
  exercise = null,
  position = 0,
  generation = 0;
let customMoney = false,
  customSignup = false;
const warn = (message = "") => text("lab-warning", message);
for (const [kind, info] of Object.entries(topics)) {
  const node = button(info[1], () => {
    if (selected.includes(kind)) selected = selected.filter((k) => k !== kind);
    else selected = [...selected, kind];
    warn();
    showTopics();
  });
  selector.set(kind, node);
  el("topics").append(node);
}

function showTopics() {
  const count = selected.length;
  const names = selected.map((k) => topics[k][1]).join(" · ");
  const costs = selected.includes("agent") ? [el("limit"), el("spent")].map((box) => cents(box.value)) : [];
  const preview = !costs.length
    ? ""
    : costs.includes(null)
      ? " · Check the amounts below"
      : " · " + usd(costs[1]) + " spent of " + usd(costs[0]);
  text("picks", names ? "Selected · " + names + preview : "Choose topics yourself or try an example.");
  text("quick-run", !count ? "Choose topics" : "Try " + count + (count === 1 ? " check" : " checks") + " →");
  text("plan-count", count + (count === 1 ? " check" : " checks"));
  for (const [kind, node] of selector) node.setAttribute("aria-pressed", String(selected.includes(kind)));
  el("checks").replaceChildren(
    ...selected.map((k) => {
      const row = make("li", "");
      row.append(make("strong", topics[k][1]), make("span", topics[k][3]));
      return row;
    }),
  );
  if (!count) el("checks").append(make("li", "Choose the checks below the text box or try an example."));
  el("money-fields").hidden = !selected.includes("agent");
  el("signup-field").hidden = !selected.includes("signup");
  el("run-checks").disabled = !count;
}
function setAmounts(amounts) {
  const { cap, spent } = amounts || defaults;
  el("limit").value = (cap / 100).toFixed(2);
  el("spent").value = (spent / 100).toFixed(2);
  text(
    "money-hint",
    amounts
      ? "Amounts read from your example. Check both before running."
      : "Example amounts. Enter your own invented figures here.",
  );
}
function suggest() {
  const value = el("goal").value;
  const recognized = suggestTopics(value);
  selected = recognized || [];
  warn();
  text(
    "goal-message",
    recognized === null
      ? "Clear private details, links, long numbers and brackets. Or choose from the examples below."
      : value.trim() && !selected.length
        ? "I couldn’t match those words. Choose the checks yourself."
        : "",
  );
  if (!customMoney) setAmounts(recognized && goalBudget(value));
  if (!customSignup)
    el("signup-result").value = /wrong address|swapp?ed|mix[ -]?up|different address/i.test(value)
      ? "different"
      : "missing";
  showTopics();
}
el("goal").addEventListener("input", suggest);
el("signup-result").onchange = () => {
  customSignup = true;
};
for (const id of ["spent", "limit"])
  el(id).oninput = () => {
    customMoney = true;
    warn();
    text("money-hint", "Using the amounts in these two boxes.");
    showTopics();
  };
for (const b of el("presets").querySelectorAll("button"))
  b.onclick = () => {
    customMoney = customSignup = false;
    el("goal").value = samples[b.dataset.example] || "";
    suggest();
    if (b.dataset.example === "all") {
      selected = Object.keys(topics);
      showTopics();
    }
    if (window.innerWidth > 760) el("plan-heading").focus();
  };

function download(name, content, type) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(new Blob([content], { type }));
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
const stateOf = (r) =>
  r.reviewed
    ? "Reviewed in practice"
    : r.result.reopened
      ? "Reopened"
      : { stop: "Hold", review: "For review", unknown: "Unclear" }[r.result.status];
function select(i, message = "") {
  position = i;
  render(message);
  el("topic-title").focus();
}
function act(action) {
  if (exercise.moves.length >= maxMoves) {
    warn("This practice history is full. Save it and start a new exercise.");
    return;
  }
  const old = replay(exercise).items[position];
  if (!choices(old).includes(action)) return;
  const updated = { ...exercise, moves: [...exercise.moves, [position, action]] };
  const current = replay(updated).items[position];
  exercise = updated;
  const status = current.events.at(-1).withdrawn
    ? "Earlier practice review withdrawn."
    : current.reviewed
      ? "Practice review recorded on this version only."
      : current.result.title + ".";
  select(position, status);
}

function render(message = "") {
  const group = replay(exercise);
  const { items, held, open, reviewed } = group;
  const item = items[position];
  warn();
  text("total", held + " held · " + open + " unclear · " + reviewed + " of " + items.length + " reviewed");
  text("verdict", group.verdict);
  el("queue").replaceChildren(
    ...items.map((entry, i) => {
      const node = button("", () => select(i));
      node.append(
        make("span", String(i + 1).padStart(2, "0"), "mono"),
        make("strong", topics[entry.kind][1]),
        make("small", stateOf(entry)),
      );
      node.dataset.status = entry.result.status;
      node.setAttribute("aria-current", String(i === position));
      return node;
    }),
  );
  el("jump-check").replaceChildren(
    ...items.map((entry, i) => new Option(i + 1 + ". " + topics[entry.kind][1] + " · " + stateOf(entry), i)),
  );
  el("jump-check").selectedIndex = position;
  text("topic-title", topics[item.kind][1] + " · " + (item.reviewed ? "Review recorded" : item.result.title));
  text("version", "VERSION " + item.version + "  /  INVENTED");
  text("flag", stateOf(item));
  el("flag").dataset.status = item.result.status;
  text("reason", finding(item));
  el("evidence").replaceChildren(
    ...comparison(item).map((p) => {
      const line = make("div", "", "lab-step");
      const title = make("strong", p.title);
      if (p.key) {
        line.classList.add("lab-delta");
        title.append(make("small", "Check here"));
      }
      const pair = make("dl", "");
      for (const [label, value] of [
        [p.original ? "Earlier" : "Expected", p.want],
        ["Observed", p.got],
      ]) {
        const div = make("div", "");
        div.append(make("dt", label), make("dd", value));
        pair.append(div);
      }
      line.append(title, pair);
      return line;
    }),
  );
  text("responsible", topics[item.kind][4] + " · Next step");
  text(
    "advice",
    item.reviewed
      ? "Keep this version with its evidence. A later change will withdraw the practice review."
      : item.result.next,
  );
  const buttons = choices(item).map((key, i) => {
    const b = button(actions[key], () => act(key), !i && key !== "undo" ? "lab-primary" : "");
    b.dataset.action = key;
    return b;
  });
  if (items.length > 1)
    buttons.push(
      button("Next check →", () => {
        // Always permit a full cycle including previous decisions.
        select((position + 1) % items.length);
      }),
    );
  if (group.reviewed === items.length)
    buttons.unshift(button("View practice handover", showNote, "lab-primary"));
  el("buttons").replaceChildren(...buttons);
  el("log").open = false;
  const original = replay({ ...exercise, moves: [] }).items[position];
  el("history").replaceChildren(
    make("li", "Version 1 · " + finding(original)),
    ...item.events.map((e) =>
      make(
        "li",
        "Version " +
          e.version +
          " · " +
          actions[e.action] +
          " · " +
          e.result +
          (e.withdrawn ? " · Review withdrawn" : ""),
      ),
    ),
  );
  text("run-message", message);
}
el("jump-check").onchange = () => select(el("jump-check").selectedIndex);
function begin(run) {
  generation++;
  warn();
  exercise = run;
  el("setup").hidden = true;
  el("goal").value = el("resume-file").value = "";
  el("note").hidden = true;
  el("restart").hidden = el("run").hidden = el("work").hidden = false;
  el("quick-save").hidden = el("open-note").hidden = false;
  text("lab-heading", "Review the evidence");
  position = Math.max(
    0,
    replay(run).items.findIndex((item) => !item.reviewed),
  );
  render();
  el("lab-heading").focus();
}
el("run-checks").onclick = () => {
  if (!selected.length) return;
  const budget = { cap: cents(el("limit").value), spent: cents(el("spent").value) };
  if (selected.includes("agent") && (budget.cap === null || budget.spent === null)) {
    warn("Use a dollar amount from 0 to 999999.99 with no currency sign and at most two decimal places.");
    el(budget.cap === null ? "limit" : "spent").focus();
    return;
  }
  begin(start(selected, budget, el("signup-result").value));
};
el("view-plan").onclick = () => {
  el("plan-heading").focus();
  el("plan-heading").scrollIntoView({ block: "start" });
};
el("quick-run").onclick = () => {
  if (selected.length) el("run-checks").click();
  else {
    el("adjust").open = true;
    el("adjust").querySelector("summary").focus();
  }
};
el("resume-file").onchange = async () => {
  const file = el("resume-file").files[0],
    turn = ++generation;
  el("resume-file").value = "";
  if (!file) return;
  try {
    if (file.size > 20000) throw Error();
    const run = restore(await file.text());
    if (turn === generation) begin(run);
  } catch {
    if (turn === generation)
      warn("That file could not be replayed. Choose a practice JSON file from this page.");
  }
};
function showNote() {
  text("note-body", handover(exercise));
  text("topic-code", exercise.code);
  el("work").hidden = el("open-note").hidden = el("quick-save").hidden = true;
  el("note").hidden = false;
  el("note-title").focus();
}
el("open-note").onclick = showNote;
el("back-work").onclick = () => {
  el("note").hidden = true;
  el("work").hidden = el("open-note").hidden = el("quick-save").hidden = false;
  el("topic-title").focus();
};
el("save-text").onclick = () =>
  download("Practice-handover.txt", handover(exercise), "text/plain;charset=utf-8");
el("save-run").onclick = el("quick-save").onclick = () =>
  download("Practice-run.json", JSON.stringify(exercise), "application/json");
function clear() {
  generation++;
  customMoney = customSignup = false;
  warn();
  text("goal-message", "");
  exercise = null;
  text("lab-heading", "What needs checking?");
  el("restart").hidden = el("run").hidden = true;
  el("setup").hidden = false;
  el("goal").value = el("resume-file").value = "";
  for (const d of document.querySelectorAll(".lab details")) d.open = false;
  for (const id of [
    "history",
    "note-body",
    "topic-code",
    "queue",
    "evidence",
    "buttons",
    "jump-check",
    "total",
    "verdict",
    "topic-title",
    "reason",
    "run-message",
  ])
    el(id).replaceChildren();
  selected = ["signup", "payment", "agent"];
  el("signup-result").value = "missing";
  setAmounts();
  showTopics();
}
const nav = document.querySelector(".top nav");
const menu = button("Menu", () => {
  const open = menu.getAttribute("aria-expanded") !== "true";
  menu.setAttribute("aria-expanded", String(open));
  menu.textContent = open ? "Close menu" : "Menu";
});
nav.id = "site-menu";
menu.id = "menu-button";
menu.setAttribute("aria-expanded", "false");
menu.setAttribute("aria-controls", nav.id);
nav.before(menu);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
    menu.click();
    menu.focus();
  }
});
el("restart").onclick = () => {
  if (
    exercise.moves.length &&
    !window.confirm("Clear this practice history? Save a copy first to keep your work.")
  )
    return;
  clear();
  el("goal").focus();
};
window.addEventListener("pagehide", clear);
window.addEventListener("pageshow", (e) => {
  if (e.persisted) clear();
});
clear();
el("startup").hidden = true;
