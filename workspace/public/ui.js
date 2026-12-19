// Only tagged templates produce markup. All plain strings (including model
// answers, work, URLs and attributes) are escaped. No user-supplied HTML.
class Markup {
  constructor(value) {
    this.value = value;
  }
}
const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const show = (item) =>
  item instanceof Markup
    ? item.value
    : Array.isArray(item)
      ? item.map(show).join("")
      : item == null || item === false
        ? ""
        : String(item).replace(/[&<>"']/g, (c) => entities[c]);
export const h = (parts, ...values) => new Markup(parts.reduce((s, part, i) => s + part + show(values[i]), ""));
export function render(node, markup) {
  if (!(markup instanceof Markup)) throw Error("Expected view");
  node.innerHTML = markup.value;
}
const glyphs = {
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  plus: "M12 5v14M5 12h14",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  back: "M20 12H4m6-6-6 6 6 6",
  check: "M4 12l5 5L20 6",
  clock: "M21 12a9 9 0 1 0-18 0 9 9 0 0 0 18 0M12 7v5l3 2",
  person: "M16 8a4 4 0 1 0-8 0 4 4 0 0 0 8 0M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1",
  case: "M3 7h18v13H3z M9 7V4h6v3 M3 12q9 4 18 0 M12 13v3",
  sheet: "M5 3h10l4 4v14H5z M14 3v5h5 M9 12h6 M9 16h5",
  shield: "M12 2 4 5v6q0 7 8 11 8-4 8-11V5z M8.5 12l2 2 5-5",
  refresh: "M4 10a8 8 0 0 1 14-3l2 3 M20 4v6h-6 M20 14a8 8 0 0 1-14 3l-2-3 M4 20v-6h6",
  settings: "M4 6h7M15 6h5M4 12h2M10 12h10M4 18h11M19 18h1M11 4h4v4h-4zM6 10h4v4H6zM15 16h4v4h-4z",
  exit: "M11 4H4v16h7 M9 12h12l-4-4m4 4-4 4",
  spark: "M10 3q0 10 9 10-9 0-9 9 0-9-8-9 8 0 8-10z M19 2v6M16 5h6",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  close: "M5 5l14 14M19 5 5 19",
  down: "M6 9l6 6 6-6",
  flag: "M5 21V4m0 0c5-5 9 5 15 0v10c-6 5-10-5-15 0",
  history: "M3 6v5h5M3 11a9 9 0 1 1 2 7 M12 7v6l4 2",
  copy: "M8 8h12v13H8zM4 16V4h10",
  print: "M7 8V3h10v5M7 17H3V8h18v9h-4M7 14h10v7H7z M17 11h1",
  download: "M12 3v12m-5-5 5 5 5-5 M4 15v6h16v-6",
  tray: "M3 13l3-9h12l3 9v7H3zM3 13h5l2 3h4l2-3h5",
  hand: "M9 15l6-6M5 8H3v13h13v-2M8 3h13v13H8z",
};
export const icon = (name) => h`<svg class="icon" width="19" height="19" viewBox="0 0 24 24" fill="none"
  stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
  focusable="false" aria-hidden="true"><path d="${glyphs[name]}"/></svg>`;
export const brand = h`<span class="brand"><img alt="" width="33" height="33" src="/mark.png">Lazynext</span>`;
export const roles = { owner: "Owner", client: "Customer", maker: "Worker", reviewer: "Reviewer" };
export const kinds = {
  document: "Document",
  support: "Support reply",
  change: "Product change",
  signup: "Signup form · practice",
  pilot: "Approved preview · pilot",
};
export const stages = {
  inbox: "Awaiting request",
  planning: "Needs a plan",
  clarify: "Needs details",
  work: "In progress",
  review: "In review",
  approved: "Ready to share",
  shared: "With customer",
  accepted: "Accepted",
  cancelled: "Stopped",
};
export const today = () => new Date().toISOString().slice(0, 10);
export const time = (value) =>
  new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const date = (value) =>
  value
    ? new Date(value + "T12:00:00Z").toLocaleDateString(undefined, {
        timeZone: "UTC",
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "No date";
export const amount = (cents) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
export const status = (stage) => h`<span class="badge ${stage}"><span></span>${stages[stage]}</span>`;
export const options = (pairs, current) =>
  Object.entries(pairs).map(
    ([key, value]) => h`<option value="${key}" ${key === current ? "selected" : ""}>${value}</option>`,
  );
export const select = (name, title, pairs, current) =>
  h`<label>${title}<select name="${name}" required>${options(pairs, current)}</select></label>`;
export const input = (name, title, value = "", max = 110, min = 1, hint = "") => h`<label>${title}
  <input name="${name}" type="text" value="${value}" minlength="${min}" maxlength="${max}" required autocomplete="off" />
  ${hint && h`<span class="hint">${hint}</span>`}</label>`;
export const area = (name, title, value = "", max = 500, min = 1, rows = 3, hint = "") => h`<label>${title}
  <textarea name="${name}" rows="${rows}" maxlength="${max}" minlength="${min}" ${min ? "required" : ""}>${value}</textarea>
  ${hint && h`<span class="hint">${hint}</span>`}</label>`;
export const number = (name, title, value = "", min = 0, money = false) => h`<label>${title}
  <input type="number" name="${name}" value="${value}" inputmode="${money ? "decimal" : "numeric"}" required
    min="${min}" step="${money ? "0.01" : "1"}" max="${money ? "1000000" : "100000"}"></label>`;
export const hidden = (name, value) => h`<input type="hidden" name="${name}" value="${value}">`;
export const confirm = (label) =>
  h`<label class="verify"><input type="checkbox" name="confirmed" required>${label}</label>`;
export const button = (action, label, symbol = "", cls = "quiet", value = "") =>
  h`<button type="button" data-do="${action}" data-value="${value}" class="${cls}">${symbol && icon(symbol)}${label}</button>`;
export const submit = (label, cls = "primary", symbol = "") =>
  h`<button type="submit" class="${cls}">${symbol && icon(symbol)}${label}</button>`;
export const callout = (
  title,
  body,
  kind = "info",
) => h`<div class="notice ${kind}">${icon(kind === "warn" ? "flag" : "shield")}
  <div><strong>${title}</strong><p>${body}</p></div></div>`;
export const heading = (eyebrow, title, desc, action) => h`<header class="heading">
  <div>${eyebrow && h`<div class="eyebrow">${eyebrow}</div>`}<h1 tabindex="-1">${title}</h1>
  ${desc && h`<p>${desc}</p>`}</div>${action}</header>`;
export const dialog = (title, body) => h`<div class="dialog-head"><h2 id="modal-title">${title}</h2>
  ${button("close", "Close", "close", "quiet")}</div><div class="stack">${body}</div>`;
export const prose = (label, value) => h`<div><h3>${label}</h3><p class="prose">${value}</p></div>`;
export const privacy = h`<p class="hint">Use approved, non-sensitive details. Leave out passwords, personal information and private links.</p>`;
