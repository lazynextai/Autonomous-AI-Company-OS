import {
  h,
  render,
  roles,
  icon,
  confirm,
  dialog,
  button,
  submit,
  area,
  hidden,
  input,
  time,
  callout,
} from "./ui.js";
import { login, board, setup, shell, rows, intake, settings, dayView } from "./board.js";
import { preparation, worksheet } from "./ready.js";
import { decisionCard, discrepancy, focusTargets, observe, suggestion, ownerQueue, setAside, bringBack } from "./decisions.js";
import { job, planItem } from "./jobs.js";
import { tools } from "./toolhash.js";
import { practiceRequest, practiceTasks, suggestTopics, topicCode } from "./goals.js";

const app = document.querySelector("#app");
const modal = document.querySelector("#modal");
const notice = document.querySelector("#status");
const error = document.querySelector("#error");
const state = { observations: new Map(), deferred: new Map(), focusJob: "", data: null, space: "", page: "board", filter: "all", tab: "job", job: null };
let mode = "prepare";
let busy = false,
  dirty = false,
  expiry,
  evidenceTimer,
  queueTimer,
  flashTimer;
const by = (selector) => document.querySelector(selector);
const list = (selector) => Array.from(document.querySelectorAll(selector));
const role = () => state.data?.account.role;
const jobPath = () => "/api/jobs/" + state.job.id;
const homeUrl = (id) => (id ? "#" + id : location.pathname);
const now = () => Date.now();

class ServiceError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}
async function api(path, data) {
  const response = await fetch(path, {
    method: data ? "POST" : "GET",
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: data ? { "content-type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!response.headers.get("content-type")?.includes("application/json")) throw Error("Unexpected response");
  const json = await response.json();
  if (!response.ok) {
    if (json.used !== undefined && state.data?.ai) state.data.ai.used = json.used;
    throw new ServiceError(json.error, response.status);
  }
  return json;
}
function pop(markup) {
  render(modal, markup);
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
  const title = modal.querySelector("h2");
  if (title) {
    title.tabIndex = -1;
    title.focus();
  }
}
function clearPop() {
  if (modal.open) modal.close();
  modal.replaceChildren();
}
function tell(message) {
  clearTimeout(flashTimer);
  notice.textContent = message;
  flashTimer = setTimeout(() => {
    notice.textContent = "";
  }, 6200);
}
function warn(message) {
  const content = h`<p>${message}</p>${button("dismiss", "Dismiss", "close", "quiet")}`;
  if (modal.open) {
    let box = modal.querySelector('[role="alert"]');
    if (!box) {
      box = document.createElement("div");
      box.setAttribute("role", "alert");
      modal.prepend(box);
    }
    render(box, content);
    modal.scrollTop = 0;
  } else render(error, content);
}
function reset() {
  stopFollowing();
  clearTimeout(evidenceTimer);
  clearTimeout(queueTimer);
  state.observations.clear();
  state.deferred.clear();
  state.focusJob = "";
  clearTimeout(expiry);
  clearPop();
  error.replaceChildren();
  notice.textContent = "";
  Object.assign(state, { data: null, space: "", page: "board", filter: "all", tab: "job", job: null });
  history.replaceState(null, "", homeUrl());
  dirty = false;
  render(app, login(mode));
  document.title = "Open a job · Lazynext";
}
const protectedActions = new Set(["approve","share","confirm-share","accept","handover","print","submit"]);
const until = j => j?.proof?.expires || j?.handover?.check?.expires;
const elapsed = j => Number.isFinite(until(j)) && until(j) <= now();
const staleNote = "The evidence expired. Save any edits and refresh before relying on this version.";
function guardEvidence() {
  clearTimeout(evidenceTimer);
  const j = state.job;
  if (!state.data || state.page !== "job" || !until(j)) return;
  if (!elapsed(j)) {
    evidenceTimer = setTimeout(guardEvidence, Math.min(2147483647,until(j)-now()+10));
    return;
  }
  // Keep unsaved work, including an open decision note. The server separately
  // checks evidence on every protected read and write.
  const card = by("#current-decision");
  if (card && !card.hasAttribute("data-expired")) {
    card.setAttribute("data-expired","");
    render(card, decisionCard(j,state.data.ai,role()) || h``);
    tell(staleNote);
  }
  by(".printable")?.remove();
  for (const target of list("[data-do]")) {
    if (protectedActions.has(target.dataset.do)) target.disabled = true;
  }
  for (const form of list('form[data-form="submit"],form[data-form="decision"]')) {
    if (form.dataset.form === "submit" || protectedActions.has(form.elements.namedItem("action")?.value))
      form.querySelector("button[type=submit]").disabled = true;
  }
  const check = by("[data-check-panel]");
  if (check && !check.hasAttribute("data-expired")) {
    check.setAttribute("data-expired","");
    const warning = document.createElement("div");
    render(warning,callout("Evidence expired",staleNote,"warn"));
    for (const box of check.querySelectorAll(".notice")) box.remove();
    check.prepend(warning);
  }
}
let followTimer;
function stopFollowing() {
  clearInterval(followTimer);
  followTimer=undefined;
}
async function checkDay(focus) {
  const box=by("#day-results"),selected=state.space,account=state.data?.account;
  if(!box||account?.dedicated||account?.role!=="owner"||account.mode!=="prepare"||state.page!=="board")return;
  if(!focus && box.contains(document.activeElement))return;
  render(box,h`<p>Checking this company…</p>`);
  try{
    const result=await api("/api/spaces/"+selected+"/today");
    if(!box.isConnected||selected!==state.space||account!==state.data?.account||account.expires<=now())return;
    if(result.space!==selected)throw new ServiceError("Please check the selected company.");
    render(box,dayView(result));
    if(focus)box.querySelector("h3")?.focus();
    else tell("Daily review updated.");
  }catch(error){
    if(box.isConnected)render(box,callout("Review unavailable","Refresh before relying on earlier results.","warn"));
    stopFollowing();
    const watch=by('[data-do="daily-watch"]');
    if(watch)watch.textContent="Follow while open";
    throw error;
  }
}
function updateQueue(refresh = false, focus = false) {
  clearTimeout(queueTimer);
  const card = by("#next-decision");
  if (!card || role() !== "owner" || state.page !== "board" || state.filter !== "all") return;
  const now = Date.now();
  for (const [id, end] of state.deferred) if (end <= now) state.deferred.delete(id);
  const { next } = ownerQueue(state, now);
  if (refresh) {
    const keepFocus = card.contains(document.activeElement);
    render(card, suggestion(state) || h``);
    if (keepFocus || focus) by("#next-job")?.focus({ preventScroll: !focus });
  }
  queueTimer = setTimeout(() => {
    state.focusJob = "";
    updateQueue(true);
  }, Math.max(1, next - now + 20));
}
document.addEventListener("visibilitychange",()=>{ if (!document.hidden) {
  guardEvidence();
  state.focusJob = "";
  updateQueue(true);
}});
window.addEventListener("beforeprint",guardEvidence);
function draw() {
  stopFollowing();
  clearPop();
  dirty = false;
  const views = {
    board: () => board(state),
    "first-agency": () => preparation(state),
    "no-agency": () =>
      h`<div class="panel stack"><h1 tabindex="-1">No agency set up</h1><p>Check the private installation with the owner before adding any work.</p></div>`,
    setup: () => setup(state.data.profiles, !state.data.spaces.length),
    new: () => intake(state),
    settings: () => settings(state),
    job: () => job(state),
  };
  render(app, shell(state, views[state.page]()));
  updateQueue();
  guardEvidence();
  const head = by("h1");
  document.title = "Private workspace · Lazynext";
  head?.focus({ preventScroll: true });
  window.scrollTo(0, 0);
  history.replaceState(null, "", homeUrl(state.page === "first-agency" ? state.page : state.job?.id));
}
async function load(id, tab = "job", page = "board") {
  const data = await api("/api/home");
  const target = data.account.project || id;
  let selected;
  if (target && (data.account.project || data.jobs.some((j) => j.id === target))) {
    selected = await api("/api/jobs/" + target);
  }
  mode = data.account.mode;
  state.data = data;
  state.job = selected;
  state.focusJob = "";
  if (selected) observe(state, selected);
  state.tab = tab;
  state.space =
    selected?.space || data.spaces?.find((c) => c.id === state.space)?.id || data.spaces?.[0]?.id || "";
  const preparing =
    mode === "prepare" && !data.account.dedicated && (id === "first-agency" || page === "first-agency");
  state.page = selected
    ? "job"
    : preparing
      ? "first-agency"
      : !state.space
        ? data.account.dedicated
          ? "no-agency"
          : "setup"
        : page === "first-agency"
          ? "board"
          : page;
  clearTimeout(expiry);
  expiry = setTimeout(
    () => {
      reset();
      tell("Your session ended. Sign in again to continue.");
    },
    Math.max(0, data.account.expires - now()),
  );
  draw();
}

async function run(fn) {
  if (busy) return;
  busy = true;
  error.replaceChildren();
  modal.querySelector('[role="alert"]')?.remove();
  app.setAttribute("aria-busy", "true");
  modal.setAttribute("aria-busy", "true");
  try {
    await fn();
  } catch (e) {
    if (e.status === 401) reset();
    if (!state.data && !by('[data-form="join"]')) reset();
    warn(
      e instanceof ServiceError
        ? e.message
        : "We couldn’t confirm the result. Check your connection and refresh before retrying.",
    );
  } finally {
    app.removeAttribute("aria-busy");
    modal.removeAttribute("aria-busy");
    busy = false;
  }
}

const captions = {
  "new-check": [
    "Replace this check",
    "Why do you need a new check?",
    "First revoke the old check and clear the test records. A new reference does not remove earlier evidence or approve another run.",
  ],
  clarify: [
    "Ask for more details",
    "What is missing?",
    "The customer will see this question when they open the job.",
  ],
  approve: [
    "Approve this version",
    "What did you check?",
    "Confirm you independently reviewed the work, the evidence and the limits.",
  ],
  return: [
    "Return for changes",
    "What needs to change?",
    "The team can edit the work and submit a new version.",
  ],
  accept: [
    "Accept handover",
    "What did you accept?",
    "This records your acceptance of the current handover. No payment is taken.",
  ],
  changes: [
    "Request changes",
    "What should the team change?",
    "This withdraws the current handover and returns it to the team.",
  ],
  reopen: [
    "Reopen work",
    "Why are you reopening it?",
    "This withdraws access to the current handover. A new review will be required.",
  ],
  cancel: [
    "Stop job",
    "Why are you stopping it?",
    "All guest access will close immediately. You can keep a private copy or erase the job later.",
  ],
  redo: [
    "Reopen task",
    "What needs to be checked again?",
    "Previous time and costs still count. Enter a fresh result after the work.",
  ],
};
function decision(action, value) {
  const [title, label, hint] = captions[action];
  pop(
    dialog(
      title,
      h`<form data-form="decision" class="stack">
    ${hidden("action", action)}${hidden("index", value)}<p>${hint}</p>${area("note", label, "", action === "redo" ? 200 : 500, 6)}
    ${action === "approve" && confirm("I reviewed this version separately from the people who prepared it.")}
    ${action === "cancel" && confirm("Stop this job and close access for all guests.")}
    ${submit(title, action === "cancel" ? "danger" : "primary")}</form>`,
    ),
  );
}

function ask(title, message, action, buttonText, value = "", danger = false) {
  pop(
    dialog(
      title,
      h`<p>${message}</p><div class="actions">${button(action, buttonText, "", danger ? "danger" : "primary", value)}
    ${button("close", "Go back", "", "secondary")}</div>`,
    ),
  );
}
function discard() {
  return !dirty || window.confirm("Leave this page and discard your unsaved edits?");
}
// A suggestion can only be undone in the editor that received it. Replacing
// the editor (job change, save, sign out) also drops its in-memory history.
const previousEdit = new WeakMap();
const planRows = (form) => Array.from(form.querySelectorAll(".task-item"), (row) =>
  Object.fromEntries(["label", "role", "specialty"].map((name) => [name, row.querySelector(`[name="${name}"]`).value])),
);
const currentEdit = (form) => form.dataset.form === "plan" ? planRows(form) : form.elements.text.value;
function edited(form) {
  dirty = true;
  form.dataset.changed = "yes";
  if (form.dataset.form === "plan") form.elements.confirmed.checked = false;
}
function rememberEdit(form, before) {
  edited(form);
  previousEdit.set(form, { before, applied: currentEdit(form) });
  form.querySelector("[data-undo]").hidden = false;
  render(form.querySelector("[data-undo]"), h`<div class="actions">
    ${button("undo-suggestion", "Undo suggestion", "back", "secondary")}
    <small>Available until you save, leave or use another suggestion.</small></div>`);
  tell("Suggestion added. Review it before saving. You can undo this change.");
}
function codeDialog(pass, seat) {
  pop(
    dialog(
      roles[seat] + " access",
      h`<p>Only give this code to the intended ${roles[seat].toLowerCase()}. Anyone with it can open this job once. The code expires within ${mode === "agency" ? "15 minutes or at the agreed end time, whichever comes first" : "24 hours"}.</p>
    <p>Open <strong>${location.hostname}</strong> and paste the code to join.</p>
    <label>One-time code<input readonly id="access-code" type="password" value="${pass}" autocomplete="off"></label>
    <div class="actions">${button("copy", "Copy code", "copy", "primary")}${button("reveal", "Show code", "", "secondary")}</div>
    <p class="hint" id="copied" role="status">It will disappear when you close this window. You can replace it at any time.</p>`,
    ),
  );
}
async function change(action, data = {}, tab = "job") {
  const result = await api(jobPath(), { action, data, revision: state.job.revision });
  clearPop();
  dirty = false;
  if (result.erased) {
    await load();
    tell("Job removed.");
    return;
  }
  await load(result.id, tab);
  if (result.pass) codeDialog(result.pass, data.role);
  else
    tell(
      {
        draft: "Draft saved.",
        plan: "Plan approved. You can start work.",
        task: "Task result saved.",
        submit: "Version ready for the reviewer.",
        share: "Handover shared in this job. No message sent.",
        revoke: "Access removed.",
        cancel: "Job stopped. Guest access removed.",
        accept: "Handover accepted.",
        request: "Request saved.",
        return: "Work returned for changes.",
      }[action] || "Job updated.",
    );
}

async function currentCopy(type, job) {
  if (!job || (type === "handover" && !job.handover))
    throw new ServiceError("Open a current handover first.");
  const data = await api("/api/jobs/" + job.id + "/" + type);
  const object = data[type];
  await checkCopy(object, data.checksum);
  if (!state.data || job !== state.job || state.data.account.expires <= now() ||
      (type === "handover" && (JSON.stringify(job.handover) !== JSON.stringify(object) ||
      (object.check && object.check.expires <= now()))))
    throw new ServiceError("The handover or access changed. Refresh before continuing.");
  return JSON.stringify(data, null, 2);
}

async function checkCopy(object, saved) {
  const checksum = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(object)));
  const expected = Array.from(new Uint8Array(checksum), (v) => v.toString(16).padStart(2, "0")).join("");
  if (expected !== saved)
    throw new ServiceError("We could not verify the download. Refresh and try again.");
}

// The selected file stays on this device. Request an ordinary current copy of
// the open job only, never an id, link, checksum or other data from the file.
// Compare raw bytes so duplicated keys and edited labels cannot be ignored.
async function compareCopy(file, job) {
  if (!file || file.size < 1 || file.size > 1048576)
    throw new ServiceError("Choose the original downloaded handover record, up to 1 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const current = new TextEncoder().encode(await currentCopy("handover", job));
  const equal = bytes.length === current.length && current.every((b, i) => bytes[i] === b);
  pop(dialog(equal ? "Exact match" : "The copies differ", h`
    ${equal ? callout("Matches this handover now", "The entire file matches the current download. Later edits or withdrawals can change the result.")
      : callout("Use the current record", "This could be an older version, a different file or an edit. Download the current handover and check its decision.", "warn")}
    <p>Version ${job.handover.version} · ${job.handover.status}</p>
    <p class="hint">This check adds no approval. Your file stayed on this device.</p>`));
}

async function download(type) {
  const company = type === "company";
  const selected = state.space;
  let text;
  if (company) {
    const account = state.data?.account;
    if (account?.role !== "owner" || account.mode !== "prepare" || account.dedicated) return;
    const data = await api("/api/spaces/" + selected + "/archive");
    await checkCopy(data.archive, data.checksum);
    if (data.archive.format !== "lazynext-company/1" || data.archive.space.id !== selected ||
        selected !== state.space || account !== state.data?.account || account.expires <= now())
      throw new ServiceError("Company or access changed. Refresh before saving.");
    text = JSON.stringify(data, null, 2);
  } else text = await currentCopy(type, state.job);
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "lazynext-" + type + "-" + (company ? selected : state.job.id) + ".json";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  clearPop();
  tell("The record passed the file check. Keep the download private.");
}

async function downloadTool(name) {
  const account = state.data?.account;
  if (account?.role !== "owner" || account.mode !== "prepare" || account.dedicated || !Object.hasOwn(tools,name)) return;
  const r = await fetch("/api/tools/" + name, { credentials: "same-origin", redirect: "error", cache: "no-store" });
  if (r.status === 401) throw new ServiceError("Open the owner dashboard again.",401);
  if (!r.ok || r.headers.get("content-type") !== "application/octet-stream")
    throw new ServiceError("This tool is unavailable. Refresh the workspace and try again.");
  const bytes = await r.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256",bytes);
  const actual = Array.from(new Uint8Array(digest), v=>v.toString(16).padStart(2,"0")).join("");
  if (account !== state.data?.account || account.expires <= now() || actual !== tools[name])
    throw new ServiceError("The tool or session changed. Refresh before downloading.");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes],{ type:"application/octet-stream" }));
  a.download = "Lazynext-" + name + ".html";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  tell("File checked. Open the downloaded tool on your computer.");
}

function assistant(mode) {
  const j = state.job,
    draft = by('[data-form="draft"]');
  const scope = by('[name="scope"]')?.value || j.scope;
  const content = [
    j.brief.title,
    "Request: " + j.brief.request,
    "Success: " + j.brief.success,
    "Scope: " + scope,
  ];
  if (mode === "gaps") {
    const concern = discrepancy(j);
    if (concern) content.unshift("Recorded concern: " + concern + " Suggest a correction without rerunning the action.");
    if (draft) content.push("Draft: " + draft.elements.text.value);
  }
  const value = content.join("\n\n");
  const title = { plan: "Suggest tasks", draft: "Help me draft", gaps: "Look for gaps" }[mode];
  const left = state.data.ai.maximum - state.data.ai.used;
  pop(
    dialog(
      title,
      h`<form data-form="assistant" class="stack">${hidden("mode", mode)}
    <p>Only the text below goes to Cloudflare AI. Remove any sensitive details first. AI may make mistakes.</p>
    ${area("prompt", "Text to send", value.slice(0, 3600), 3600, 12, 8)}
    ${value.length > 3600 && callout("Text shortened", "Review the first 3,600 characters below before using AI.", "warn")}
    ${
      left > 0
        ? h`${confirm("I approve sending this text to Cloudflare AI.")}
      ${submit("Use one AI request", "primary", "spark")}<p class="hint">${left} requests left today across all companies. Failed attempts count too.</p>`
        : callout(
            "Daily limit reached",
            "You can continue manually. The allowance resets at midnight UTC.",
            "warn",
          )
    }
    </form>`,
    ),
  );
}
async function suggest(data) {
  const { answer, used, maximum } = await api(jobPath() + "/assist", {
    mode: data.mode,
    text: data.prompt,
    confirm: data.confirmed === "on",
    revision: state.job.revision,
  });
  state.data.ai.used = used;
  list(".assistant .hint").forEach((el) => {
    el.textContent = maximum - used + " of " + maximum + " AI requests left today";
  });
  pop(
    dialog(
      "Review the suggestion",
      h`<p>This suggestion is private and unsaved. Check every fact before using it.</p>
    ${area("answer", "Editable suggestion", answer, 4800, 1, 10)}
    ${
      data.mode === "plan"
        ? h`<p class="hint">One task per line, up to ten. This replaces the proposed tasks in your unsaved plan.</p>
      ${button("use-plan", "Replace proposed tasks", "check", "primary")}`
        : data.mode === "draft"
          ? button("use-draft", "Use as an unsaved draft", "sheet", "primary")
          : h`<p class="hint">Compare these comments with your work. They cannot change your job or count as a review.</p>`
    }`,
    ),
  );
}

function help() {
  if (state.data.account.archived) {
    pop(
      dialog(
        "Guest access closed",
        h`<p>Use History to save a private copy. Keep previous reviews separate from any new agreement. Remove access and follow the agreed deletion plan.</p>`,
      ),
    );
    return;
  }
  if (mode === "prepare") {
    pop(
      dialog(
        "Your practice workspace",
        h`<p>Only the owner can use this workspace. Keep all customer details out.</p>
      <p>Choose <strong>Prepare for an agency</strong> for a private worksheet. Use <strong>New request</strong> to plan an invented example and save a draft. Invitations and external review are closed.</p>
      <p>Use <strong>History</strong> to see previous work. An accepted practice record does not count as customer approval.</p>
      <p>Save work before refreshing. Keep downloaded copies private.</p>`,
      ),
    );
    return;
  }
  const owner = role() === "owner";
  pop(
    dialog(
      "Using your workspace",
      h`
    ${
      owner
        ? h`<ol class="instructions">
      <li>Choose <strong>New request</strong>. Describe the job or open a blank job for a customer.</li>
      <li>Use <strong>Access</strong> inside a job to make a code. Give each code privately to a different person. No messages are sent.</li>
      <li>Approve the plan. Record results, save a draft and submit it for review.</li>
      <li>The reviewer approves a specific version or asks for changes. You then share it inside the job.</li>
      <li>The customer accepts or returns it. Use <strong>History</strong> for a private copy. Reopen a job if the evidence changes.</li>
    </ol>`
        : h`<p>${
            {
              client: "You can submit a request, read the reviewed handover and accept or request changes.",
              maker:
                "Record your assigned tasks, save a draft with its evidence and submit it for separate review.",
              reviewer:
                "Compare the submitted version against the request and the evidence. Return any incomplete work.",
            }[role()]
          }</p>
      <p>Ask the owner for another code if your session ends.</p>`
    }
    <p>Refresh to see other people’s changes. Save your draft before leaving the page. Keep downloaded copies private.</p>
    <p>${mode === "agency" ? "Only the authorized preview and isolated list are in scope. Never use live details." : "Signup form jobs use an invented example. No live site, customer inbox or subscription is changed."}</p>
    <p class="hint">Signed in as ${roles[role()]} until ${time(state.data.account.expires)}.</p>`,
    ),
  );
}

const money = (value) => Math.round(Number(value) * 100);
function openDelete(company) {
  const expected = company ? state.data.spaces.find((c) => c.id === state.space).name : state.job.id;
  const title = company ? "Remove empty company" : "Erase stopped job";
  pop(
    dialog(
      title,
      h`<form data-form="${company ? "remove-company" : "erase"}" class="stack">
    <p>This permanently removes the record in this workspace. Downloads and separate release checks are unaffected.</p>
    <p>Type <code>${expected}</code> to confirm.</p>
    ${input("confirm", "Confirmation", "", 110)}${submit(title, "danger")}</form>`,
    ),
  );
}

async function click(action, value, el) {
  const j = state.job;
  if (protectedActions.has(action) && elapsed(j)) throw new ServiceError(staleNote);
  const leaving = [
    "home",
    "first-agency",
    "group",
    "settings",
    "create-company",
    "new",
    "job",
    "refresh",
    "tab",
    "logout",
    "blank",
    "assign",
    "accept",
    "changes",
    "share",
    "approve",
    "return",
    "reopen",
    "clarify",
    "cancel",
    "redo",
    "replace",
    "revoke",
    "invite",
    "erase",
    "logout-all",
    "new-check",
  ];
  if (leaving.includes(action) && !discard()) return;
  if (Object.hasOwn(captions, action)) return decision(action, value);
  switch (action) {
    case "another-job":
      state.focusJob = value;
      updateQueue(true, true);
      break;
    case "later-job":
    case "restore-jobs":
      if (action === "restore-jobs") bringBack(state);
      else if (!setAside(state, value)) tell("This check needs attention now.");
      else tell("Set aside in this tab for 15 minutes. The job is still listed.");
      state.focusJob = "";
      updateQueue(true, true);
      break;
    case "daily-run":
      await checkDay(true);
      break;
    case "daily-watch":
      if(followTimer){
        stopFollowing();el.textContent="Follow while open";
        tell("Automatic reviews paused. You can still check now.");
      }else{
        await checkDay(false);
        if(!el.isConnected || !by("#day-results"))break;
        el.textContent="Pause automatic reviews";
        followTimer=setInterval(()=>{
          if(!document.hidden&&!busy&&!modal.open&&el.isConnected)void run(()=>checkDay(false));
        },900000);
        tell("Following this board while it stays open.");
      }
      break;
    case "owner-tool":
      await downloadTool(value);
      break;
    case "focus-step": {
      if (!Object.hasOwn(focusTargets, value) || !j) return;
      const target = by(focusTargets[value]) || by("[data-review-panel]");
      if (!target) return;
      const details = target.closest("details");
      if (details) details.open = true;
      if (!target.matches("summary, button")) target.tabIndex = -1;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
      break;
    }
    case "dismiss":
      el.parentElement.replaceChildren();
      break;
    case "help":
      help();
      break;
    case "close":
      clearPop();
      break;
    case "nav": {
      const opened = by("#side").classList.toggle("open");
      el.setAttribute("aria-expanded", String(opened));
      break;
    }
    case "refresh":
      await load(
        j?.id,
        state.tab,
        ["settings", "new", "setup", "first-agency"].includes(state.page) ? state.page : "board",
      );
      tell("Up to date.");
      break;
    case "logout-all":
      ask(
        "End all owner sessions?",
        "You will need the owner dashboard to return. Guest access stays as it is.",
        "signout-all",
        "Sign out everywhere",
      );
      break;
    case "logout":
      if (role() !== "owner") {
        ask(
          "Sign out now?",
          "You will need a new access code from the owner to return.",
          "signout",
          "Sign out",
        );
        break;
      }
      await api("/api/logout", {});
      reset();
      break;
    case "signout":
    case "signout-all":
      await api(action === "signout" ? "/api/logout" : "/api/logout-all", {});
      reset();
      break;
    case "sheet":
    case "example":
    case "clear-sheet":
      worksheet(action);
      break;
    case "read-goal": {
      const goal=by("#owner-goal"),box=by("#goal-plan");
      if(!goal||!box||state.data.account.dedicated||mode!=="prepare"||role()!=="owner")break;
      const kinds=suggestTopics(goal.value);
      if(!kinds?.length){
        render(box,callout("Try a shorter problem","Use an invented signup, payment, refund or other practice issue. Leave out contact details and links.","warn"));
        goal.focus();break;
      }
      const code=topicCode(kinds);
      render(box,h`<div class="stack"><h3 tabindex="-1">${practiceRequest(code).title}</h3>
        <ol>${practiceTasks(code).map(x=>h`<li>${x.label}</li>`)}</ol>
        ${button("use-goal","Use this suggestion","sheet","secondary",code)}
        ${button("clear-goal","Clear suggestion","close","quiet")}</div>`);
      box.querySelector("h3").focus();
      break;
    }
    case "clear-goal":
      by("#goal-plan")?.replaceChildren();
      by("#owner-goal")?.focus();
      break;
    case "use-goal":
    case "practice-request":
    case "sample-request": {
      if (mode !== "prepare" || state.page !== "new" || role() !== "owner" || state.data.account.dedicated) break;
      const form = by('[data-form="new"]');
      const sample = action === "use-goal" ? practiceRequest(value) : action === "practice-request" ? practiceRequest(by("#practice-reference").value.trim().toUpperCase()) : {
        title: "Practice · Check a newsletter repair",
        kind: "signup",
        request:
          "An invented newsletter form showed a confirmation but no test record. Check the repair on the private practice page.",
        success:
          "The keyboard reaches the button. Each test shows a new confirmation and produces exactly one matching record in the practice list.",
      };
      if (!sample) {
        by("#practice-reference").focus();
        throw new ServiceError("Use the LAB code from the practice desk. Include each topic once.");
      }
      if (!discard()) return;
      for (const [name, val] of Object.entries(sample)) form.elements.namedItem(name).value = val;
      form.elements.namedItem("title").focus();
      form.dataset.changed = "yes";
      dirty = true;
      tell("Example filled in. Review the details before saving.");
      break;
    }
    case "first-agency":
      if (role() === "owner" && mode === "prepare") await load("first-agency");
      break;
    case "home":
    case "group":
      state.filter = action === "home" ? "all" : value;
      if (state.job || !state.space) await load();
      else {
        state.page = "board";
        draw();
      }
      break;
    case "settings":
    case "create-company":
    case "new":
      state.page = action === "create-company" ? "setup" : action;
      state.job = null;
      draw();
      break;
    case "job":
      await load(value);
      break;
    case "tab":
      await load(j.id, value);
      break;
    case "blank": {
      const result = await api("/api/jobs", { space: state.space, request: null });
      await load(result.id, "access");
      tell("Blank job ready. Create a customer code.");
      break;
    }
    case "remove-company":
      openDelete(true);
      break;
    case "erase":
      openDelete(false);
      break;
    case "invite":
      if (mode === "agency") {
        const original = j.participants?.[value];
        pop(
          dialog(
            roles[value] + " access",
            h`<form class="stack" data-form="agency-role">
          ${hidden("role", value)}
          <p>Confirm the intended person privately. Use a unique short reference for this role. Keep names and addresses out.</p>
          ${original ? h`<p>Original role reference · ${original}</p>${hidden("recipient", original)}` : input("recipient", "Private role reference", "", 40, 3, "Use letters, digits, a dash or an underscore. Start with a letter.")}
          ${confirm("I verified the intended person and their role under the written agreement. Each role belongs to a different person.")}
          ${submit("Create one-time code", "primary", "lock")}
        </form>`,
          ),
        );
        break;
      }
      await change("invite", { role: value }, "access");
      break;
    case "replace":
      ask(
        "Replace " + roles[value].toLowerCase() + " access?",
        "Their previous code or session will stop working immediately.",
        "invite",
        "Replace code",
        value,
        true,
      );
      break;
    case "revoke":
      ask(
        "Remove " + roles[value].toLowerCase() + " access?",
        "Their code or session for this job will stop working immediately.",
        "remove",
        "Remove access",
        value,
        true,
      );
      break;
    case "remove":
      await change("revoke", { role: value }, "access");
      break;
    case "check-ref":
      try {
        await navigator.clipboard.writeText(j.ticket);
        tell("Check reference copied.");
      } catch {
        warn("Copy the check reference manually.");
      }
      break;
    case "copy":
      try {
        await navigator.clipboard.writeText(by("#access-code").value);
        by("#copied").textContent = "Copied. Replace the clipboard contents after private transfer.";
      } catch {
        by("#copied").textContent = "Copy is unavailable here. Choose Show code and copy it manually.";
      }
      break;
    case "reveal": {
      const field = by("#access-code");
      field.type = field.type === "password" ? "text" : "password";
      el.textContent = field.type === "password" ? "Show code" : "Hide code";
      break;
    }
    case "add-task": {
      const node = by("#items");
      if (node.children.length >= 10) throw new ServiceError("Use up to ten tasks.");
      const temp = document.createElement("div");
      render(temp, planItem(j));
      node.append(temp.firstElementChild);
      node.lastElementChild.querySelector("input").focus();
      edited(node.closest("form"));
      break;
    }
    case "remove-task":
      if (by("#items").children.length < 2) throw new ServiceError("Keep at least one task.");
      el.closest("fieldset").remove();
      by('[data-do="add-task"]').focus();
      edited(by("#items").closest("form"));
      break;
    case "assign":
      await change("assign", {
        index: Number(value),
        role: j.items[value].role === "maker" ? "owner" : "maker",
      });
      break;
    case "assistant":
      assistant(value);
      break;
    case "use-plan": {
      const labels = by('[name="answer"]')
        .value.split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      if (!labels.length || labels.length > 10 || labels.some((v) => v.length < 4 || v.length > 230))
        throw new ServiceError("Use 1 to 10 lines, each between 4 and 230 characters.");
      const form = by("#items").closest("form");
      const before = currentEdit(form);
      render(by("#items"), h`${labels.map((label) => planItem(j, { label }))}`);
      rememberEdit(form, before);
      clearPop();
      by('[name="label"]').focus();
      break;
    }
    case "use-draft": {
      const field = by('[name="text"]');
      const replacement = by('[name="answer"]').value;
      if (!replacement.trim() || replacement.length > field.maxLength)
        throw new ServiceError("Check the suggested text before applying it.");
      if (
        field.value &&
        !window.confirm("Replace the text in the editor? The saved draft will be kept until you save.")
      )
        return;
      const before = field.value;
      field.value = replacement;
      rememberEdit(field.form, before);
      clearPop();
      field.focus();
      break;
    }
    case "undo-suggestion": {
      const form = el.closest("form");
      const saved = previousEdit.get(form);
      if (!saved) return;
      if (JSON.stringify(currentEdit(form)) !== JSON.stringify(saved.applied) &&
        !window.confirm("You edited this suggestion. Discard those edits and restore the previous version?")) return;
      if (form.dataset.form === "plan") {
        render(by("#items"), h`${saved.before.map((row) => planItem(j, row))}`);
        by('[name="label"]').focus();
      } else {
        form.elements.text.value = saved.before;
        form.elements.text.focus();
      }
      edited(form);
      form.querySelector("[data-undo]").replaceChildren();
      form.querySelector("[data-undo]").hidden = true;
      previousEdit.delete(form);
      tell("Previous work restored. Check your edits before saving.");
      break;
    }
    case "share":
      ask(
        "Share the reviewed version?",
        "The customer can read this handover in the job. No email will be sent.",
        "confirm-share",
        "Share handover",
      );
      break;
    case "confirm-share":
      await change("share");
      break;
    case "company-copy":
      ask("Save private company work?", "The file includes the whole selected company’s practice jobs, notes, costs and earlier drafts. Store it in a protected folder.", "save-company", "Save company file");
      break;
    case "save-company":
      await download("company");
      break;
    case "archive":
      ask(
        "Save a private owner copy?",
        "The file contains internal work, costs, submitted versions and feedback. Save it in a protected location.",
        "private-download",
        "Save private file",
      );
      break;
    case "private-download":
      await download("archive");
      break;
    case "handover":
      await download("handover");
      break;
    case "check-copy":
      pop(dialog("Compare a saved handover", h`
        <p>Choose the original downloaded JSON record. We’ll request this job’s current handover and compare the two here. The file and its name stay on your device.</p>
        <label>Saved handover record<input type="file" id="saved-copy" accept=".json,application/json"></label>
        <p class="hint">Use the file saved by Download record. A printed PDF or an owner archive cannot be compared.</p>`));
      break;
    case "print": {
      await currentCopy("handover", j);
      window.print();
      break;
    }
  }
}

async function save(form) {
  const type = form.dataset.form;
  const data = Object.fromEntries(new FormData(form));
  const j = state.job;
  if ((type === "submit" || (type === "decision" && protectedActions.has(data.action))) && elapsed(j))
    throw new ServiceError(staleNote);
  if (dirty && type === "submit")
    throw new ServiceError("Save your draft and other edits before requesting a review.");
  if (
    dirty &&
    list('#main form[data-changed="yes"]').some((other) => other !== form) &&
    type !== "assistant" &&
    !window.confirm("Saving this section discards unsaved edits in other sections. Continue?")
  )
    return;
  switch (type) {
    case "agency-role":
      await change(
        "invite",
        { role: data.role, verified: data.confirmed === "on", recipient: data.recipient.trim() },
        "access",
      );
      break;
    case "join":
      await api("/api/join", { code: data.code.trim() });
      form.reset();
      await load();
      break;
    case "company": {
      const c = await api("/api/spaces", data);
      state.space = c.id;
      state.filter = "all";
      await load();
      tell("Company created.");
      break;
    }
    case "settings":
    case "remove-company": {
      const c = state.data.spaces.find((c) => c.id === state.space);
      await api("/api/spaces/" + c.id, {
        action: type === "settings" ? "edit" : "erase",
        revision: c.revision,
        ...data,
      });
      await load(undefined, "job", type === "settings" ? "settings" : "board");
      tell(type === "settings" ? "Details saved." : "Empty company removed.");
      break;
    }
    case "new": {
      const reply = await api("/api/jobs", { space: state.space, request: data });
      await load(reply.id);
      tell("Request saved.");
      break;
    }
    case "request":
    case "draft":
    case "release":
    case "erase":
      await change(type, data);
      break;
    case "plan": {
      const items = planRows(form);
      await change("plan", {
        scope: data.scope,
        due: data.due,
        maxCents: money(data.maxCents),
        maxMinutes: Number(data.maxMinutes),
        items,
      });
      break;
    }
    case "task":
      await change("task", {
        ...data,
        index: Number(data.index),
        minutes: Number(data.minutes),
        cents: money(data.cents),
      });
      break;
    case "limits":
      await change("limits", {
        ...data,
        maxCents: money(data.maxCents),
        maxMinutes: Number(data.maxMinutes),
      });
      break;
    case "submit":
      await change("submit");
      break;
    case "decision":
      await change(
        data.action,
        data.action === "redo" ? { index: Number(data.index), reason: data.note } : { note: data.note },
      );
      break;
    case "assistant":
      await suggest(data);
      break;
  }
}

document.addEventListener("click", (e) => {
  const el = e.target.closest("button[data-do]");
  if (el) void run(() => click(el.dataset.do, el.dataset.value, el));
});
document.addEventListener("submit", (e) => {
  e.preventDefault();
  void run(() => save(e.target));
});
document.addEventListener("input", (e) => {
  const form = e.target.closest("form");
  if (e.target.id === "owner-goal") by("#goal-plan")?.replaceChildren();
  else if (e.target.matches("#brief-ref,[data-gate]")) worksheet("input");
  else if (e.target.id === "search") render(by("#rows"), rows(state, e.target.value));
  else if (form && form.closest("#main") && !["submit", "join"].includes(form.dataset.form)) {
    if (e.target.name !== "confirmed") edited(form);
    else {
      dirty = true;
      form.dataset.changed = "yes";
    }
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "studio-request") {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || busy || mode !== "prepare" || state.page !== "new" || role() !== "owner" || state.data.account.dedicated) return;
    const form = by('[data-form="new"]');
    void run(async () => {
      let data;
      try { if (file.size <= 12000) data = JSON.parse(await file.text()); } catch {}
      const sample = data?.brief;
      const valid = (s, min, max) => typeof s === "string" && s.trim().length >= min && s.length <= max &&
        !/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]|https?:\/\/|www\.|@/i.test(s);
      if (data?.format !== "ln-studio-request/1" || Object.keys(data).length !== 2 ||
          !sample || Object.keys(sample).sort().join(",") !== "kind,request,success,title" ||
          !["document","support","change"].includes(sample.kind) || !valid(sample.title,3,110) ||
          sample.title.includes("\n") || !valid(sample.request,12,1500) || !valid(sample.success,8,700))
        throw new ServiceError("Choose a Studio request with invented details only. No links, codes or contact details.");
      if (!form?.isConnected || state.data?.account.expires <= now() || !discard()) return;
      for (const [name, value] of Object.entries(sample)) form.elements.namedItem(name).value = value;
      edited(form);
      form.elements.namedItem("title").focus();
      tell("Draft opened on this device. Check each field before saving.");
    });
    return;
  }
  if (e.target.id === "saved-copy") {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file && !busy) {
      const picker = e.target;
      picker.disabled = true;
      void run(() => compareCopy(file, state.job)).finally(() => { picker.disabled = false; });
    }
    return;
  }
  if (e.target.id === "company") {
    if (busy || !discard()) {
      e.target.value = state.space;
      return;
    }
    state.space = e.target.value;
    state.focusJob = "";
    state.filter = "all";
    state.page = "board";
    state.job = null;
    draw();
  }
});
modal.addEventListener("cancel", (e) => {
  if (busy) e.preventDefault();
});
modal.addEventListener("close", () => {
  if (!modal.open) modal.replaceChildren();
});
window.addEventListener("beforeunload", (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = true;
  }
});
window.addEventListener("pagehide", () => {
  clearPop();
  app.replaceChildren();
  error.replaceChildren();
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.data && now() >= state.data.account.expires) reset();
});
void run(async () => {
  try {
    mode = (await api("/api/availability")).mode;
    await load(location.hash.slice(1));
  } catch (e) {
    if (e.status === 401) reset();
    else throw e;
  }
});
