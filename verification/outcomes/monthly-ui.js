const el = (id) => document.getElementById(id);
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const dollars = (cents) => usd.format(cents / 100);
const percent = (v) => (v == null ? "No baseline" : (v * 100).toFixed(1) + "%");
const hours = (n) => (n == null ? "No comparison" : (n / 60).toFixed(2) + " h");
const put = (id, v) => {
  el(id).textContent = v;
};
function save(name, text) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([text], { type: name.endsWith(".json") ? "application/json" : "text/plain" }),
  );
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
function listing(id, items) {
  el(id).replaceChildren(
    ...items.map(([title, value]) => {
      const div = document.createElement("div"),
        label = document.createElement("dt"),
        val = document.createElement("dd");
      label.textContent = title;
      val.textContent = value;
      div.append(label, val);
      return div;
    }),
  );
}
function control(parent, id, label, options) {
  const l = document.createElement("label"),
    c = document.createElement(options ? "select" : "input");
  c.id = id;
  if (options) for (const [key, name] of options) c.add(new Option(name, key));
  else {
    c.type = "text";
    c.required = true;
    c.autocomplete = "off";
    c.inputMode = label.includes("($)") ? "decimal" : "numeric";
  }
  l.append(label, c);
  el(parent).append(l);
  return c;
}
function number(id, cents = false) {
  const v = el(id).value.trim();
  const ok = cents ? /^\d{1,9}(?:\.\d{1,2})?$/.test(v) : /^\d{1,9}$/.test(v);
  el(id).setAttribute("aria-invalid", String(!ok));
  need(ok);
  const [units, part = ""] = v.split(".");
  return cents ? Number(units) * 100 + Number(part.padEnd(2, "0")) : Number(units);
}
const options = Object.entries(services).map(([key, item]) => [key, item[0]]);
for (const [k, v] of options) el("service").add(new Option(v, k));
const inputs = {
  accounts: ["Accounts to serve", 10],
  units: ["Runs per account", 2],
  minutes: ["Minutes per run", 85],
  rate: ["Hourly cost ($)", 36],
  perRun: ["Other cost per run ($)", 4],
  fee: ["Fee per account ($)", 450],
  fixed: ["Monthly overhead ($)", 500],
  hours: ["Team hours available", 80],
  target: ["Target margin (%)", 75],
  buyerHours: ["Hours saved per buyer", 6],
  buyerRate: ["Buyer’s hourly cost ($)", 80],
};
for (const [k, [name]] of Object.entries(inputs)) control("inputs", k, name);
let proposal;
function forecast() {
  proposal = null;
  el("save-forecast").disabled = true;
  el("forecast").replaceChildren();
  try {
    const service = el("service").value;
    const p = { service };
    for (const [k, [name]] of Object.entries(inputs)) p[k] = number(k, name.includes("($)"));
    const r = estimate(p);
    const items = [
      ["Hours per account", hours(r.minutes)],
      ["Maximum accounts with this team", r.capacity],
      ["Accounts included", r.scheduled + " of " + p.accounts],
      ["Direct cost per account", dollars(r.delivery)],
      ["Margin after delivery", percent(r.margin)],
      ["Lowest fee at target margin", dollars(r.minimum)],
      ["Accounts needed to cover overhead", r.breakEven ?? "No positive contribution"],
      ["Value of buyer’s time saved", dollars(r.benefit)],
      ["Buyer’s savings after fee", dollars(r.benefit - p.fee)],
      ["Fees for accounts that fit", dollars(r.cash)],
      ["After delivery and overhead", dollars(r.net)],
    ];
    put("decision", r.advice);
    listing("forecast", items);
    proposal = [
      "Lazynext • Monthly planning exercise",
      services[service][0],
      services[service][1],
      "Estimates only. No sale, subscription, approval, service access or outside contact.",
      "",
      ...Object.entries(inputs).map(([key, [name]]) => name + " · " + el(key).value),
      "",
      ...items.map((row) => row.join(" · ")),
      "",
      r.advice,
      "Check actual delivery costs, taxes, acquisition, permitted sources and end dates before any decision.",
    ].join("\n");
    el("save-forecast").disabled = false;
  } catch {
    put(
      "decision",
      "Check the inputs. Use positive whole numbers, up to two decimal places for money and a margin from 0 to 99. Reduce very large values.",
    );
  }
}
function serviceChanged() {
  const [, explanation, runs, mins, expense] = services[el("service").value];
  put("description", explanation);
  el("units").value = runs;
  el("minutes").value = mins;
  el("perRun").value = (expense / 100).toFixed(2);
  forecast();
}
function defaults() {
  for (const [key, [, v]] of Object.entries(inputs)) el(key).value = v;
  el("service").value = "release";
  serviceChanged();
}
el("inputs").oninput = forecast;
el("service").onchange = serviceChanged;
el("reset-assumptions").onclick = defaults;
el("save-forecast").onclick = () => {
  forecast();
  if (proposal) save("Planning-note.txt", proposal);
};
defaults();
for (const b of document.querySelectorAll("[data-view]"))
  b.onclick = () => {
    for (const tab of document.querySelectorAll("[data-view]"))
      tab.setAttribute("aria-pressed", String(tab === b));
    el("plan-view").hidden = b.dataset.view !== "plan";
    el("review-view").hidden = b.dataset.view !== "review";
  };

const labels = {
  account: "Account number, digits only",
  service: "Service",
  paid: "Received ($)",
  refund: "Refunded ($)",
  accepted: "Was the work accepted?",
  delivery: "Cost of delivery ($)",
  cases: "Comparable cases",
  oldMinutes: "Previous method, total minutes",
  minutes: "New method, total minutes",
  oldRepair: "Previous repair minutes",
  repair: "New repair minutes",
  problems: "Cases with a confirmed problem",
  oldWrong: "Earlier method, wrong approvals",
  wrong: "New method, wrong approvals",
  intercepted: "Earlier wrong approvals now blocked",
  oldComplaints: "Earlier complaints",
  complaints: "New complaints",
  reopened: "Cases reopened",
};
for (const key of rowKeys)
  control(
    "edit-fields",
    "field-" + key,
    labels[key],
    key === "service"
      ? options
      : key === "accepted"
        ? [
            ["no", "No"],
            ["yes", "Yes"],
          ]
        : null,
  );
const periods = ["previous", "current"];
let book,
  editing,
  result,
  generation = 0,
  changed = false;
function discardable() {
  return !changed || window.confirm("Clear unsaved changes to this review?");
}
function invalidate() {
  result = null;
  el("monthly-result").hidden = true;
  for (const id of ["account-results", "returns", "quality"]) el(id).replaceChildren();
  put("finding", "");
  put("result-scope", "");
  put("review-error", "");
  el("complete").checked = false;
  el("run-report").disabled = true;
}
function endEdit() {
  editing = null;
  el("edit-account").hidden = true;
  for (const key of rowKeys) {
    const field = el("field-" + key);
    field.value = "";
    field.removeAttribute("aria-invalid");
  }
  for (const id of ["finish-review", "account-list"]) el(id).hidden = false;
  for (const id of [
    "save-book",
    "add-previous",
    "add-current",
    "review-file",
    "try-results",
    "start-blank",
  ])
    el(id).disabled = false;
}
function clear() {
  generation++;
  invalidate();
  endEdit();
  book = null;
  changed = false;
  for (const id of ["review-file", "overhead", "period"]) el(id).value = "";
  el("book").hidden = true;
  el("account-list").replaceChildren();
  for (const id of ["scope", "periods", "edit-alert", "edit-title"]) put(id, "");
}
function prior(value) {
  const [y, m] = value.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}
function drawAccounts() {
  el("account-list").replaceChildren();
  for (const key of periods) {
    const box = document.createElement("div"),
      title = document.createElement("h3");
    title.textContent = (key === "previous" ? "Previous" : "Current") + " · " + book[key].length;
    box.append(title);
    for (const [i, r] of book[key].entries()) {
      const p = document.createElement("p"),
        edit = document.createElement("button"),
        del = document.createElement("button");
      p.className = "row";
      edit.textContent = "Edit " + r.account;
      edit.onclick = () => editRow(key, i);
      del.textContent = "Remove " + r.account;
      del.onclick = () => {
        if (!window.confirm("Remove this account from this month?")) return;
        book[key].splice(i, 1);
        changed = true;
        invalidate();
        drawAccounts();
      };
      p.append(edit, del);
      box.append(p);
    }
    el("account-list").append(box);
  }
}
function openBook(input) {
  need(input && typeof input.complete === "boolean");
  // Even a draft must meet the field and accounting rules. A new owner
  // confirmation is required after every import.
  measure({ ...input, complete: true });
  clear();
  book = input;
  el("period").max = lastClosedMonth();
  el("period").value = book.period;
  el("overhead").value = (book.overhead / 100).toFixed(2);
  put(
    "scope",
    book.scope === "practice"
      ? "Invented practice records only. Never mix real work into this example."
      : "Private figures supplied by you. Use only independently reviewed, authorized totals.",
  );
  el("book").hidden = false;
  drawAccounts();
  revise(false);
}
function readPeriod() {
  need(/^20\d\d-(0[1-9]|1[0-2])$/.test(el("period").value) && el("period").value <= lastClosedMonth());
  const input = {
    ...book,
    period: el("period").value,
    overhead: number("overhead", true),
    complete: el("complete").checked,
  };
  need(input.overhead <= 1000000000);
  return input;
}
function revise(user = true) {
  if (user) {
    changed = true;
    if (editing) editing.changed = true;
  }
  invalidate();
  try {
    const b = readPeriod();
    put("periods", "Previous month · " + prior(b.period) + "   /   Current month · " + b.period);
  } catch {
    put("periods", "Enter a fully completed month and its overhead.");
  }
}
function editRow(period, i) {
  const row = book[period][i];
  editing = { period, i, changed };
  invalidate();
  changed = true;
  el("edit-account").hidden = false;
  for (const id of ["finish-review", "account-list"]) el(id).hidden = true;
  for (const id of [
    "save-book",
    "add-previous",
    "add-current",
    "review-file",
    "try-results",
    "start-blank",
  ])
    el(id).disabled = true;
  put("edit-title", (row ? "Edit" : "Add") + " " + period + " account");
  put("edit-alert", "");
  for (const key of rowKeys) {
    const field = el("field-" + key);
    if (key === "service") field.value = row?.service || "release";
    else if (key === "accepted") field.value = row?.accepted ? "yes" : "no";
    else if (!row) field.value = "";
    else if (key === "account") field.value = row.account.slice(2);
    else field.value = labels[key].includes("($)") ? (row[key] / 100).toFixed(2) : row[key];
  }
  el("edit-title").focus();
}
el("keep-row").onclick = () => {
  if (!editing) return;
  try {
    const { period, i } = editing;
    const row = {};
    for (const key of rowKeys) {
      const field = el("field-" + key);
      if (key === "account") row.account = "A-" + field.value.trim();
      else if (key === "accepted") row.accepted = field.value === "yes";
      else if (key === "service") row.service = field.value;
      else row[key] = number(field.id, labels[key].includes("($)"));
    }
    const next = readPeriod();
    next[period] = [...book[period]];
    next[period][i] = row;
    measure({ ...next, complete: true });
    book = next;
    endEdit();
    drawAccounts();
    revise();
    el("add-" + period).focus();
  } catch {
    put(
      "edit-alert",
      "Check the month and fill every field, including zeros. Give each account a unique number from 1 to 999999. Check refunds, times and mistakes against the totals. Include only paired cases with measured time and costs.",
    );
  }
};
el("cancel-row").onclick = () => {
  const period = editing.period;
  changed = editing.changed;
  endEdit();
  el("add-" + period).focus();
};
for (const period of periods) el("add-" + period).onclick = () => editRow(period, book[period].length);
el("try-results").onclick = () => {
  if (discardable()) openBook(practiceBook());
};
el("start-blank").onclick = () => {
  if (discardable())
    openBook({
      format: "ln-month/1",
      scope: "observed",
      period: lastClosedMonth(),
      complete: false,
      previous: [],
      current: [],
      overhead: 0,
    });
};
el("clear-book").onclick = () => {
  if (discardable()) clear();
};
for (const id of ["overhead", "period"]) el(id).oninput = () => revise();
el("review-file").onchange = async () => {
  const file = el("review-file").files[0];
  if (!file || !discardable()) {
    el("review-file").value = "";
    return;
  }
  clear();
  const token = generation;
  try {
    if (file.size > sizeLimit) throw Error();
    const input = parseFile(await file.text());
    if (token === generation) openBook(input);
  } catch {
    if (token === generation)
      put(
        "review-error",
        "Cannot read the review. Check that you selected a saved input file with valid months, accounts and totals.",
      );
  }
};
el("complete").onchange = () => {
  if (!el("complete").checked) invalidate();
  else el("run-report").disabled = false;
};
el("save-book").onclick = () => {
  if (!book || editing) return;
  try {
    const input = readPeriod();
    measure({ ...input, complete: true });
    save("Monthly-input.json", JSON.stringify(input, null, 2));
    changed = false;
  } catch {
    put("review-error", "Check the month and overhead.");
  }
};
el("run-report").onclick = () => {
  if (!book || editing || !el("complete").checked) return;
  try {
    const r = (result = measure(readPeriod()));
    put(
      "result-scope",
      (r.scope === "practice" ? "Invented practice" : "Supplied totals") + " · " + r.period,
    );
    put("finding", r.advice);
    listing("quality", [
      ["Paired cases", r.cases],
      ["Cases with problems", r.problems],
      ["Earlier wrong approvals blocked", r.intercepted],
      ["Earlier wrong approvals", r.oldWrong],
      ["New method wrong approvals", r.wrong],
      ["Newly introduced mistakes", r.newMistakes],
      ["Previous month wrong approvals", r.previousWrong],
      ["Reopened cases", r.reopened],
      ["Total time saved", hours(r.minutesSaved)],
      ["Repair time saved", hours(r.repairMinutesSaved)],
      ["Earlier complaints", r.oldComplaints],
      ["New complaints", r.complaints],
      ["Reduction in complaints", r.complaintDifference],
    ]);
    listing("returns", [
      ["Previous paid and accepted", r.previous],
      ["Current paid and accepted", r.active],
      ["Repeat buyers", r.repeated],
      ["Did not return", r.lost],
      ["Retention", percent(r.retention)],
      ["Receipts after refunds", dollars(r.receipts)],
      ["Delivery cost", dollars(r.serviceCost)],
      ["Overhead", dollars(r.overhead)],
      ["After costs", dollars(r.afterOverhead)],
    ]);
    listing(
      "account-results",
      r.byAccount.map((x) => [
        "Row " + x.position + " · " + services[x.service][0] + (x.repeat ? " · repeat" : ""),
        dollars(x.afterDelivery),
      ]),
    );
    el("monthly-result").hidden = false;
    el("month-title").focus();
  } catch {
    invalidate();
    put("review-error", "Check month, costs, complete records and confirmation.");
  }
};
el("save-results").onclick = () => {
  if (result && el("complete").checked && !editing)
    save("Monthly-review.json", JSON.stringify(result, null, 2));
};
window.addEventListener("beforeunload", (e) => {
  if (changed) {
    e.preventDefault();
    e.returnValue = true;
  }
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) {
    clear();
    defaults();
  }
});
clear();
