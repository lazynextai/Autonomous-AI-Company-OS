import { suggestion } from "./decisions.js";
import {
  h,
  brand,
  icon,
  roles,
  kinds,
  stages,
  date,
  time,
  today,
  status,
  options,
  amount,
  select,
  input,
  area,
  button,
  submit,
  heading,
  privacy,
  callout,
} from "./ui.js";

const dashboard = "https://dashboard.lazynext.com/workspace";
export const login = (mode = "prepare") => h`<main class="welcome" id="main">
  <div class="welcome-story">${brand}
    <div><div class="eyebrow">Private workspace</div>
      <h1 tabindex="-1">From the first request to the final handover.</h1>
      <p>Agree on the work, check the result and keep a record of who accepted each version.</p>
      <ol class="route"><li>${icon("tray")}Request</li><li>${icon("sheet")}Work</li>
        <li>${icon("shield")}Review</li><li>${icon("check")}Handover</li></ol>
    </div>
    <a class="origin" href="https://lazynext.com/">${icon("back")} Back to Lazynext</a>
  </div>
  <div class="entry"><div class="stack">
    <span class="token">${icon("lock")}</span>
    ${
      mode === "prepare"
        ? h`<div><h2>Customer access is closed</h2>
       <p>The owner can prepare for a review. To explore the process, try the planner with no sign-in or personal details.</p></div>
       <a class="btn primary wide" href="https://lazynext.com/pilot">Check pilot fit ${icon("arrow")}</a>`
        : h`<div><h2>Open your job</h2><p>Customers, workers and reviewers can join with a private code from the owner.</p></div>
    <form data-form="join" class="stack">
      <label>One-time access code<input type="password" name="code" autocomplete="off" autocapitalize="off"
        required minlength="64" maxlength="64" spellcheck="false" placeholder="Paste your code"></label>
      ${submit("Open job", "primary wide", "arrow")}
    </form>
    <p class="hint">The code works once within ${mode === "agency" ? "15 minutes or until the agreed end time, whichever comes first" : "24 hours"}. If you’ve signed out or your session ended, ask the owner for a new code.</p>`
    }
    <div class="division">Company owner</div>
    <a href="${dashboard}" class="btn secondary wide">Open from the dashboard ${icon("arrow")}</a>
    <a href="https://lazynext.com/privacy" class="privacy">How we handle information</a>
  </div></div>
</main>`;

export const groups = {
  all: { title: "All jobs", icon: "grid", match: () => true },
  requests: {
    title: "Requests",
    icon: "tray",
    match: (j) => ["inbox", "planning", "clarify"].includes(j.stage),
  },
  work: { title: "In progress", icon: "case", match: (j) => j.stage === "work" },
  review: { title: "Review", icon: "shield", match: (j) => ["review", "approved"].includes(j.stage) },
  handover: { title: "Handovers", icon: "hand", match: (j) => ["shared", "accepted"].includes(j.stage) },
  closed: { title: "Stopped", icon: "history", match: (j) => j.stage === "cancelled" },
};
const ownerNav = (state, company) => h`${
  company &&
  h`<label class="space-select">Company
  <select id="company" name="company">${options(Object.fromEntries(state.data.spaces.map((c) => [c.id, c.name])), company.id)}</select></label>`
}
  <nav aria-label="Workspace">
    ${
      company &&
      Object.entries(groups).map(
        ([key, g]) => h`<button type="button" data-do="group" data-value="${key}"
      aria-current="${state.page === "board" && state.filter === key ? "page" : "false"}">${icon(g.icon)}${g.title}</button>`,
      )
    }
    <div class="nav-rule"></div>
    ${!state.data.account.dedicated && state.data.account.mode === "prepare" && h`<button type="button" data-do="first-agency" aria-current="${state.page === "first-agency" ? "page" : "false"}">${icon("flag")}First agency</button>`}
    ${company && h`<button type="button" data-do="settings" aria-current="${state.page === "settings" ? "page" : "false"}">${icon("settings")}Company settings</button>`}
    ${!state.data.account.dedicated && button("create-company", "Add company", "plus")}
    <a href="https://dashboard.lazynext.com/">${icon("back")}Owner dashboard</a>
  </nav>`;
export function shell(state, content) {
  const { account, spaces } = state.data;
  const owner = account.role === "owner";
  const c = owner && spaces.find((item) => item.id === state.space);
  return h`<div class="shell ${owner ? "" : "participant"}">
    <aside class="sidebar" aria-label="Workspace navigation">
      <div class="side-head">${brand}${
        owner &&
        h`<button type="button" data-do="nav" class="small-nav"
        aria-controls="side" aria-expanded="false">Menu ${icon("down")}</button>`
      }</div>
      <div id="side">${
        owner
          ? ownerNav(state, c)
          : h`<div class="single-role">
        <div class="eyebrow">Private job</div><strong>${state.job?.company}</strong>
        <p>You can only open the job attached to your code.</p></div>`
      }</div>
      <div class="side-foot">
        <div class="identity">${icon("person")} <strong>${roles[account.role]}</strong></div>
        ${button("logout", "Sign out", "exit", "logout")}
      </div>
    </aside>
    <div class="canvas"><header class="topline">
      <span>${icon("lock")} ${account.mode === "prepare" ? "Owner only" : "Private workspace"}</span>
      <div>${button("help", "Help")}${button("refresh", "Refresh", "refresh")}</div>
    </header>
    <main id="main" tabindex="-1">
      ${
        owner &&
        !account.dedicated &&
        account.mode === "prepare" &&
        state.page !== "first-agency" &&
        h`<div class="closed-strip">
      <div><strong>Practice only · Customer access is closed</strong>
      <p>Use invented details. Keep agency names, contact details and private links out.</p></div>
      ${button("first-agency", "Prepare for an agency", "flag", "secondary")}</div>`
      }
      ${
        owner &&
        account.archived &&
        h`<div class="closed-strip"><div><strong>Guest access is closed</strong>
      <p>New work and invitations are unavailable. You can still inspect the history, remove access or stop a job.</p></div></div>`
      }
      ${owner && account.mode === "agency" && h`<div class="closed-strip"><div><strong>Separate agency workspace</strong><p>Guest access ends ${time(state.data.guestEnd)}. Verify each role before giving access.</p></div></div>`}
      ${content}</main>
    <footer>${icon("clock")} Session ends ${time(account.expires)} · Times on this device</footer>
    </div>
  </div>`;
}

const starterNames = { "lean-startup": "Software company", "agency-accessibility": "Web agency" };
export function setup(profiles, first = false) {
  return h`${heading(
    "Company setup",
    first ? "Set up your workspace" : "Add a company",
    "Give the team a goal and a starting set of roles. Each company has its own job list.",
  )}
    <form class="panel stack settings-form" data-form="company">
      ${input("name", "Company or team name", "", 70, 2)}
      ${area("goal", "What should the team accomplish?", "", 400, 8, 3, "Keep this goal short. You can change it later.")}
      <fieldset class="starters"><legend>Choose a starting point</legend>
        ${profiles.map(
          (p) => h`<label><input type="radio" name="template" value="${p.name}" required
          ${p.name === "agency-accessibility" ? "checked" : ""}><span><strong>${starterNames[p.name]}</strong>
          <span class="hint">${p.name === "agency-accessibility" ? "Client requests, signup form practice and handovers." : "Product changes, support replies and release notes."}</span></span></label>`,
        )}
      </fieldset>
      ${privacy}
      <div class="actions">${submit("Create company", "primary", "plus")}${!first && button("home", "Cancel")}</div>
    </form>`;
}

export function settings(state) {
  const c = state.data.spaces.find((item) => item.id === state.space);
  const profile = state.data.profiles.find((p) => p.name === c.template);
  const { ai } = state.data;
  const jobs = state.data.jobs.filter((j) => j.space === c.id);
  return h`${heading("Company settings", c.name, starterNames[c.template], button("home", "Back to jobs", "back", "secondary"))}
  <div class="two-columns"><div class="stack">
    ${
      !state.data.account.archived &&
      h`<form class="panel stack" data-form="settings"><h2>Company details</h2>
      ${input("name", "Company or team name", c.name, 70, 2)}
      ${area("goal", "Team goal", c.goal, 400, 8)}
      ${submit("Save company details")}
    </form>`
    }
    <details class="panel"><summary>Team responsibilities · ${profile.roles.length}</summary>
      <p>These roles guide planning. A task belongs to the owner or the worker with a private code.</p>
      <dl>${profile.roles.map((r) => h`<dt>${r.title}</dt><dd>${r.mission}</dd>`)}</dl>
    </details>
  </div><div class="stack">
    <section class="panel stack"><h2>Time and costs</h2>
      <p>${jobs.length} jobs · ${jobs.reduce((n, j) => n + j.minutes, 0)} minutes · ${amount(jobs.reduce((n, j) => n + j.cents, 0))}</p>
      <p class="hint">Includes recorded tasks in stopped jobs. Deleting a job removes its totals. These figures do not affect billing.</p>
    </section>
    <section class="panel stack"><h2>AI assistance</h2>
      <p>${ai.enabled ? h`<strong>${ai.used} / ${ai.maximum}</strong> requests used today across all companies. Resets at midnight UTC.` : "The AI connection is off."}</p>
      <p>Only the owner can send text to Cloudflare AI. The assistant cannot send messages, change a job or make a decision.</p>
    </section>
    <section class="panel stack"><h2>Access and storage</h2>
      <p>${state.data.account.mode === "prepare" ? "Invitations and guest access are closed. You can still remove old access inside each job." : "Manage invitations inside each job. Stopping a job closes all guest access."} Removing a company requires an empty job list.</p>
      ${state.data.account.mode === "prepare" && !state.data.account.dedicated && h`<p>Save this company’s practice work and history in one private file. Up to 50 jobs. No sign-in details or guest codes.</p>${button("company-copy", "Export company work", "download", "secondary")}`}
      ${button("logout-all", "Sign out all owner sessions", "exit", "secondary")}
      ${!jobs.length && button("remove-company", "Remove this empty company", "", "danger")}
    </section>
  </div></div>`;
}

export const requestFields = (b = {}, pilot = false) => h`${input("title", "Job title", b.title, 110, 3)}
  ${select("kind", "What do you need?", pilot ? { pilot: kinds.pilot } : Object.fromEntries(Object.entries(kinds).filter(([k]) => k !== "pilot")), pilot ? "pilot" : b.kind || "document")}
  <p class="hint">${pilot ? "Describe only the authorized private preview. Keep names, links and real addresses out." : "Signup form practice uses one invented newsletter form on a private preview. It cannot check a customer’s live website."}</p>
  ${area("request", "What should change?", b.request, 1500, 12, 4)}
  ${area("success", "How will you know it worked?", b.success, 700, 8)}
  ${privacy}`;

export const intake = (
  state,
) => h`${heading("New request", "Start a job", state.data.account.mode === "prepare" ? "Save an internal example. Customer invitations and external review are closed." : "Enter the details or let the customer describe the work.", button("home", "Back", "back", "secondary"))}
  <div class="two-columns">
    <form class="stack panel" data-form="new">${requestFields({}, state.space === state.data.pilotCompany)}${submit("Save request", "primary", "arrow")}</form>
    ${
      state.data.account.mode === "prepare"
        ? h`<section class="panel stack">
    <span class="token">${icon("tray")}</span><h2>Try a practice brief</h2>
    <p>Start with an invented agency and a signup form repair. Nothing is saved until you choose Save request.</p>
    ${button("sample-request", "Fill in example", "sheet", "secondary")}
    ${!state.data.account.dedicated && h`<div class="stack">
      <h3>Describe the problem</h3>
      <p>Try “Check a signup and a missing email.” We use the topics on this device. Your original words stay out of the saved request.</p>
      <label>Practice problem<textarea id="owner-goal" maxlength="320" rows="2" autocomplete="off"></textarea></label>
      ${button("read-goal","Suggest a task list","sheet","secondary")}
      <div id="goal-plan"></div>
      <h3>Bring in an owner draft</h3>
      <p>Choose a request from <a href="https://dashboard.lazynext.com/studio" target="_blank" rel="noreferrer">Company studio</a>. Read it before saving. No approval or access comes with the file.</p>
      <label>Studio request<input type="file" id="studio-request" accept=".json,application/json"></label>
      <h3>Continue a practice review</h3>
      <p>Use the topic code from <a href="https://lazynext.com/practice" target="_blank" rel="noreferrer">the practice desk</a>. Only the topics carry over. We never import evidence or decisions.</p>
      <label>Practice code<input type="text" maxlength="80" autocomplete="off" id="practice-reference" placeholder="LAB-SU-PY"></label>
      ${button("practice-request", "Draft from topics", "sheet", "secondary")}
    </div>`}</section>`
        : h`<section class="panel stack"><span class="token">${icon("tray")}</span><h2>Ask the customer</h2>
      <p>Open a blank job and create a private customer code. You decide how to give it to them. Lazynext sends nothing.</p>
      ${button("blank", "Open a blank job", "plus", "secondary")}</section>`
    }
  </div>`;

export const nextStep = {
  inbox: "Give the customer a code",
  planning: "Set scope and tasks",
  clarify: "Wait for the customer",
  work: "Record work and evidence",
  review: "Review the submitted version",
  approved: "Share the handover",
  shared: "Await customer decision",
  accepted: "View the accepted version",
  cancelled: "Review or remove the record",
};
export const rows = (state, query = "") => {
  const found = state.data.jobs.filter(
    (j) =>
      j.space === state.space &&
      groups[state.filter].match(j) &&
      [j.title, kinds[j.kind], stages[j.stage], j.id]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  if (!found.length)
    return h`<div class="empty">${icon("tray")}<h2>${query ? "No matching jobs" : "No jobs in this view"}</h2>
    <p>${query ? "Try a different title or reference." : "New requests and work will appear here as they move through each step."}</p>
    ${!state.data.account.archived && button("new", "New request", "plus", "secondary")}</div>`;
  return h`<ul class="jobs">${found.map(
    (j) => h`<li><button type="button" data-do="job" data-value="${j.id}" class="row">
    <span class="job-title"><span class="job-icon">${icon({ document: "sheet", support: "tray", change: "case", signup: "shield", pilot: "shield" }[j.kind] || "tray")}</span>
      <span><strong>${j.title}</strong><small>${state.data.account.mode === "prepare" && j.kind !== "signup" ? "Practice · " : ""}${kinds[j.kind] || "Customer intake"}</small></span></span>
    <span>${status(j.stage)}<small>${
      ["signup", "pilot"].includes(j.kind) && ["review", "approved", "shared", "accepted"].includes(j.stage)
        ? "Open to recheck the evidence"
        : nextStep[j.stage]
    }</small></span>
    <span class="due ${j.due && j.due < today() && !["accepted", "cancelled"].includes(j.stage) ? "late" : ""}">${date(j.due)}
      <small>${j.minutes} min · ${amount(j.cents)}</small></span>${icon("arrow")}</button></li>`,
  )}</ul>`;
};
export function board(state) {
  const c = state.data.spaces.find((item) => item.id === state.space);
  const jobs = state.data.jobs.filter((j) => j.space === c.id);
  const overdue = jobs.filter(
    (j) => j.due && j.due < today() && !["accepted", "cancelled"].includes(j.stage),
  );
  return h`${heading(c.name, "Work overview", c.goal, !state.data.account.archived && button("new", "New request", "plus", "primary"))}
    ${state.data.account.role==="owner" && state.data.account.mode==="prepare" && !state.data.account.dedicated &&
      h`<section class="panel stack" aria-label="Daily review">
        <div><div class="eyebrow">Today · ${today()} UTC</div>
        <h2>${jobs.filter(j=>j.due===today()&&!["accepted","cancelled"].includes(j.stage)).length} due today · ${jobs.filter(j=>j.stage==="review").length} waiting for review</h2></div>
        <p>Check open tasks, remaining time, spending and the latest 50 completions for this company. No AI attempts, messages or changes. Up to 50 jobs.</p>
        <div class="actions">
          ${button("daily-run","Run daily review","refresh","secondary")}
          ${button("daily-watch","Follow while open","clock","quiet")}
        </div>
        <p class="hint">Following checks every 15 minutes while this board is visible. It ends when you leave this view or sign out.</p>
        <div id="day-results" class="stack"></div>
      </section>`}
    <div id="next-decision">${suggestion(state)}</div>
    <div class="metrics">${["requests", "work", "review", "handover"].map(
      (key) => h`<button type="button" data-do="group"
      data-value="${key}" aria-pressed="${state.filter === key}"><span>${icon(groups[key].icon)}${groups[key].title}</span>
      <strong>${jobs.filter(groups[key].match).length}</strong></button>`,
    )}</div>
    ${overdue.length > 0 && callout("Past the due date", overdue.map((j) => j.title).join(" · "), "warn")}
    ${
      jobs.length
        ? h`<section class="panel queue"><div class="queue-head"><h2>${groups[state.filter].title}</h2>
      <div class="filters">${state.filter !== "all" && button("home", "All jobs")}
        <label class="search">${icon("search")}<span class="sr">Search jobs</span><input type="search" id="search" placeholder="Search jobs"></label></div></div>
      <div id="rows">${rows(state)}</div>
    </section>`
        : state.data.account.archived
          ? callout("No jobs", "The separate review is closed.")
          : h`<section class="panel start stack"><span class="token">${icon("tray")}</span>
      <h2>Bring in your first request</h2>
      <p>${state.data.account.mode === "prepare" ? "Start with the practice example. You can plan the work and save drafts while access stays closed." : "Start with a brief or invite someone to fill it in. Agree the tasks, record the work and let a separate reviewer check the result before handover."}</p>
      <div class="actions">${button("new", "Start a job", "arrow", "primary")}${button("help", "How access works", "", "secondary")}</div>
    </section>`
    }
    ${!state.data.account.dedicated && state.data.account.role === "owner" && state.data.account.mode === "prepare" &&
      h`<section class="panel stack" aria-label="Private owner tools">
        <div><div class="eyebrow">Owner tools · Offline</div>
        <h2>Check other results or plan monthly work</h2></div>
        <p>Open the <a href="https://dashboard.lazynext.com/studio" target="_blank" rel="noreferrer">company studio</a>, <a href="https://dashboard.lazynext.com/checkout-test" target="_blank" rel="noreferrer">try a purchase</a> or <a href="https://dashboard.lazynext.com/deployments" target="_blank" rel="noreferrer">check software releases</a> in the owner dashboard.</p>
        <p>Save a tool and open it on your computer. Practice with invented examples. These files contain no workspace records and send nothing.</p>
        <div class="actions">
          ${button("owner-tool","Download result checker","download","secondary","decisions")}
          ${button("owner-tool","Download observer sheet","download","secondary","observer")}
          ${button("owner-tool","Download monthly planner","download","secondary","monthly")}
        </div>
      </section>`}`;
}

export function dayView(report) {
  const active = report.open;
  const overdue = active.filter(j=>j.due&&j.due<today());
  const limits = active.filter(j=>j.todo&&(j.time===0||j.available===0));
  return h`<div class="stack"><h3 tabindex="-1">Review at ${time(report.at)}</h3>
    <p>${active.length} open jobs · ${report.pending} unfinished tasks · ${report.done} complete in current plans.</p>
    <p>Across all saved jobs · ${report.minutes} minutes and ${amount(report.cents)} recorded. These are internal estimates.</p>
    ${overdue.length>0&&callout("Overdue work",overdue.map(j=>j.title).join(" · "),"warn")}
    ${limits.length>0&&callout("Check limits before continuing",limits.map(j=>j.title).join(" · "),"warn")}
    ${active.length>0&&h`<details><summary>Open jobs by due date (${active.length})</summary>
      ${active.map(j=>h`<div class="stack">
        <p>${button("job",j.title,"arrow","secondary",j.id)} ${status(j.stage)} · ${date(j.due)}</p>
        ${j.next&&h`<p>Next task · ${j.next}</p>`}
        ${j.time!==null&&h`<p>${j.time} minutes and ${amount(j.available)} remaining.</p>`}
      </div>`)}
    </details>`}
    <details><summary>Latest completions (${report.recent.length} of ${report.completed})</summary>
      <p>Activity stays here when a task needs to be done again. Check the job for its current state.</p>
      ${report.recent.length?h`<ol>${report.recent.map(event=>h`<li><strong>${event.title}</strong> · ${event.task}
        <p class="hint">${time(event.at)} · Job revision ${event.revision}</p></li>`)}</ol>`:"No task completions recorded."}
    </details>
  </div>`;
}
