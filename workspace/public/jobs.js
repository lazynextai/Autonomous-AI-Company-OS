import {
  h,
  icon,
  roles,
  kinds,
  time,
  today,
  date,
  status,
  amount,
  select,
  input,
  area,
  number,
  hidden,
  confirm,
  button,
  submit,
  heading,
  privacy,
  callout,
  prose,
} from "./ui.js";
import { requestFields } from "./board.js";

const roleList = { owner: roles.owner, maker: roles.maker };
const specials = (j) => Object.fromEntries(j.roles.map((r) => [r.id, r.title]));
const notes = {
  request: "Request saved",
  open: "Blank job opened",
  clarify: "Details requested",
  plan: "Work plan approved",
  task: "Task recorded",
  limits: "Limits changed",
  assign: "Responsibility changed",
  redo: "Task reopened",
  release: "Preview version set",
  draft: "Draft saved",
  submit: "Sent for review",
  approve: "Review approved",
  return: "Changes requested",
  share: "Handover shared",
  accept: "Handover accepted",
  changes: "Customer requested changes",
  reopen: "Handover withdrawn",
  cancel: "Job stopped",
  invite: "Access code created",
  revoke: "Access removed",
  "new-check": "Practice check replaced",
};
const matters = {
  client: "Can submit a request, see progress and decide on the shared handover.",
  maker: "Can see the brief, do assigned tasks, edit drafts and submit work for review.",
  reviewer: "Can review submitted work and evidence, return it for changes or approve it.",
};

export const access = (j) => h`<section class="panel stack"><h2>Who can open this job?</h2>
   ${
     j.closed
       ? callout(
           "Owner only",
           "New codes and guest access are closed. Old codes and guest sessions cannot be used.",
         )
       : h`
  <p>Use a different person for each role. A code grants access to anyone holding it. Give it privately to the intended person. Keep the reviewer separate from the people doing the work.</p>
  ${callout("One person per role", j.audience === "agency" ? "A code works once for up to 15 minutes. A session lasts up to eight hours. Guest access stops at the agreed end time. Replacing a code signs out the prior person." : "Each code works once within 24 hours. A session lasts eight hours. Replacing a code signs out the current person in that role.")}`
   }
  ${Object.entries(matters).map(([key, value]) => {
    const seat = j.seats.find((s) => s.role === key);
    return h`<div class="access-row">
      <div><h3>${roles[key]}</h3><p>${value}</p>
        <small>${seat && j.closed ? "Previous access blocked" : seat ? (seat.phase === "code" ? "Unused code expires " : "Signed in until ") + time(seat.expires) : "No current access"}</small>
      </div>
      <div class="actions">
        ${!j.closed && button(seat ? "replace" : "invite", seat ? "Replace " + roles[key].toLowerCase() + " code" : "Create " + roles[key].toLowerCase() + " code", "lock", "secondary", key)}
        ${seat && button("revoke", "Remove access", "", "danger", key)}
      </div></div>`;
  })}
  ${!j.closed && h`<p class="hint">No invitations or reminders are sent. Guests open ${location.hostname} and paste their code.</p>`}
</section>`;

export const timeline = (j) => h`<div class="stack">
  <section class="panel stack"><div class="apart"><h2>Job history</h2>${button("archive", "Save private copy", "download", "secondary")}</div>
    <p>Keep the owner copy private. It includes internal details and previous drafts submitted for review.</p>
    <ol class="events">${[...j.history].reverse().map(
      (e) => h`<li><strong>${notes[e.action]}</strong>
      <small>${roles[e.role]} · ${time(e.at)}</small>${e.detail && h`<p>${e.detail}</p>`}</li>`,
    )}</ol>
  </section>
  ${
    j.versions.length > 0 &&
    h`<section class="panel stack"><h2>Submitted versions</h2>
    ${[...j.versions].reverse().map(
      (v) => h`<details><summary>Version ${v.number} · ${time(v.at)}</summary>
      <div class="stack">${work(v.draft)}
        ${v.review && prose(v.review.approved ? "Approved" : "Returned", v.review.note)}
        ${v.response && prose(v.response.accepted ? "Accepted" : "Changes requested", v.response.note)}
        ${v.reopened && prose("Reopened", v.reopened.note)}
        <p class="hint">Version reference <code>${v.digest}</code></p></div></details>`,
    )}
  </section>`
  }
</div>`;

const moneyTime = (minutes, cents) => h`<div class="pair">
  ${number("maxMinutes", "Time limit in minutes", minutes, 1)}${number("maxCents", "Direct cost limit in USD", cents / 100, 0, true)}
  </div><p class="hint">Limits apply to recorded tasks. No money moves.</p>`;
export const planItem = (j, item = {}) => h`<fieldset class="task-item">
  <legend>Task</legend>${input("label", "What needs to be done?", item.label, 230, 4)}
  <div class="pair">${select("role", "Assigned to", j.closed ? { owner: roleList.owner } : roleList, j.closed ? "owner" : item.role)}
  ${select("specialty", "Responsibility", specials(j), item.specialty || "qa")}</div>
  ${button("remove-task", "Remove task", "close", "quiet")}</fieldset>`;

const assist = (ai, mode) =>
  ai.enabled &&
  h`<div class="actions assistant">
  ${button("assistant", { plan: "Suggest tasks", draft: "Help me draft", gaps: "Look for gaps" }[mode], "spark", "secondary", mode)}
  <span class="hint">${ai.maximum - ai.used} of ${ai.maximum} AI requests left today</span></div>`;

const planning = (j, ai) => h`<section class="panel stack">
  <div class="apart"><h2>Plan the work</h2>${!j.closed && button("clarify", "Ask for more details", "", "secondary")}</div>
  <p>Edit the suggested tasks, set a limit and choose who will do each one. Only you can approve the plan.</p>
  <form class="stack" data-form="plan">
    ${area("scope", "What will you deliver?", j.suggested.scope, 800, 8)}
    <label>Due date in UTC<input type="date" name="due" min="${today()}" required></label>
    ${moneyTime(j.suggested.maxMinutes, j.suggested.maxCents)}
    ${assist(ai, "plan")}
    <div class="stack" id="items">${j.suggested.items.map((item) => planItem(j, item))}</div>
    <div class="actions">${button("add-task", "Add task", "plus", "secondary")}</div>
    ${confirm("I approve this scope and the limits. No outside action is authorized.")}
    ${submit("Approve plan and start", "primary", "arrow")}
  </form>
</section>`;

function items(j, role) {
  const editable = j.stage === "work";
  return h`<section class="panel stack"><div class="apart"><h2>Task results</h2>
    <strong>${j.items.filter((i) => i.result).length} / ${j.items.length} complete</strong></div>
    ${j.items.map(
      (item, index) => h`<div class="task-row stack">
      <div class="task-head"><span class="task-number ${item.result ? "done" : ""}">${item.result ? icon("check") : index + 1}</span>
        <div><h3>${item.label}</h3><small>${roles[item.role]} · ${specials(j)[item.specialty]}</small></div>
      </div>
      ${
        item.result
          ? h`<p class="prose">${item.result}</p>
        ${editable && role === "owner" && button("redo", "Reopen task", "refresh", "quiet", index)}`
          : h`${
              editable &&
              role === item.role &&
              h`<details><summary>Record result</summary>
          <form data-form="task" class="stack">
            ${hidden("index", index)}
            ${area("result", "What did you do and what did you observe?", "", 600, 8)}
            <div class="pair">${number("minutes", "Minutes worked", "", 1)}${number("cents", "Direct cost in USD", 0, 0, true)}</div>
            ${submit("Save task result", "secondary", "check")}
          </form></details>`
            }
        ${editable && role === "owner" && button("assign", item.role === "maker" ? "Take this task" : "Assign to worker", "person", "quiet", index)}`
      }
    </div>`,
    )}
    ${editable && role === "maker" && !j.items.some((i) => i.role === "maker") && h`<p>The owner has not assigned a task to you yet.</p>`}
  </section>`;
}

function receipt(j, owner) {
  const match = j.proof?.release === j.release;
  const checkUrl =
    "https://dashboard.lazynext.com/delivery#job=" + j.id + "&check=" + j.ticket + "&build=" + j.release;
  return h`<section class="panel stack"><h2>Signup form practice</h2>
    <p>Use only the private rehearsal at <strong>/landing</strong>. A confirmation on screen and a receipt in the test list are checked separately.</p>
    ${j.release && h`<div><h3>Preview version</h3><code>${j.release}</code></div>`}
    ${
      j.proof &&
      h`<div><p>Release check · <strong>${j.proof.status}</strong></p>
      ${j.proof.checks.map((c) => h`<p>${c.form ? "Form " + c.form + " · " : ""}${c.width} pixels · ${c.result.replaceAll("_", " ")}</p>`)}
      <small>Evidence expires ${time(j.proof.expires)}</small></div>`
    }
    ${
      j.checkReady
        ? callout(
            "Practice evidence confirmed",
            "Both widths and the separate release review match this job.",
          )
        : callout(
            "Practice evidence required",
            !j.release
              ? "The owner needs to set the exact preview version."
              : j.proof && !match
                ? "The linked check uses a different version. Confirm the preview before continuing."
                : "A matching release check and its own review must be available for this job. Refresh after the check.",
            "warn",
          )
    }
    ${
      owner &&
      j.stage === "work" &&
      (!j.release || j.release !== j.practiceBuild) &&
      h`<form class="stack" data-form="release">
      ${input(
        "release",
        j.release ? "Change to another preview version" : "Exact preview version",
        j.practiceBuild,
        63,
        1,
        j.release
          ? "Changing the version starts a separate check."
          : "Use the build name shown by the private rehearsal helper.",
      )}
      ${submit(j.release ? "Start a separate check" : "Set preview version", "secondary")}
    </form>`
    }
    ${
      owner &&
      j.release &&
      h`<div class="actions">
      <a class="btn secondary" href="${checkUrl}" target="_blank" rel="noopener noreferrer">Open Release checks ${icon("arrow")}</a>
      ${button("refresh", "Check again", "refresh")}</div>
      <div class="hint">Check reference <code>${j.ticket}</code></div>
      ${button("check-ref", "Copy check reference", "copy", "secondary")}
      <p class="hint">Approve the linked proposal and release in the dashboard. Open Lazynext Practice on the owner’s Mac and paste the check reference. After the practice review, refresh this job.</p>
      ${j.stage === "work" && button("new-check", "Replace this check", "refresh")}`
    }
  </section>`;
}

const work = (w) =>
  h`${prose("Deliverable", w.text)}${prose("Supporting evidence", w.sources)}${prose("Limits and open questions", w.limits)}`;
const findings = (j) =>
  j.findings?.length > 0 &&
  h`<section class="notice warn"><div><h3>Writing checks</h3>
  <ul>${j.findings.map((f) => h`<li>${f.severity === "block" ? "Required change" : "Consider revising"} · “${f.match}” · ${f.why}</li>`)}</ul></div></section>`;

function editor(j, owner, ai) {
  const w = j.work || {};
  const complete =
    j.items.every((i) => i.result) &&
    w.text?.length >= 24 &&
    w.sources?.length >= 8 &&
    w.limits?.length >= 6 &&
    j.checkReady &&
    !j.findings?.some((f) => f.severity === "block");
  return h`<section class="panel stack">
    <h2>Prepare the handover</h2>
    <p>Only a reviewed version can reach the customer. The three fields below will be included in it.</p>
    ${owner && assist(ai, "draft")}
    <form class="stack" data-form="draft">
      ${area("text", "Work to deliver", w.text, 4800, 1, 8, "Use at least 24 characters before review.")}
      ${area("sources", "Supporting evidence", w.sources, 800, 0, 3, "Give a reference or observation someone can check.")}
      ${area("limits", "Limits and open questions", w.limits, 600, 0, 2, "Say what still needs to be confirmed.")}
      ${privacy}
      ${submit("Save draft", "secondary", "sheet")}
    </form>
    ${findings(j)}
    ${owner && assist(ai, "gaps")}
    ${
      j.closed
        ? callout(
            "Review is closed",
            "Save your internal draft here. External review and sharing are unavailable in this workspace.",
          )
        : complete
          ? h`<form data-form="submit" class="stack">
      ${confirm("I’ve saved my changes and checked the evidence. Submit this version to the reviewer.")}
      ${submit("Submit for review", "primary", "arrow")}</form>`
          : h`<p class="hint">To submit, finish all tasks, save the work with evidence and limits, and resolve required checks.</p>`
    }
  </section>`;
}

export function handover(copy) {
  return h`<article class="panel stack printable">
    <div class="apart"><h2 class="eyebrow">${copy.company} · Handover ${copy.version}</h2><span class="print-only">${status(copy.status)}</span></div>
    <h2 class="print-only">${copy.request.title}</h2>
    ${copy.audience !== "agency" && h`<p><strong>Practice record · No real customer decision</strong></p>`}
    ${prose("Requested outcome", copy.request.success)}
    ${prose("Agreed scope", copy.scope)}
    ${work(copy.work)}
    ${
      copy.check &&
      h`<div class="notice warn"><div><strong>${copy.check.mode === "practice" ? "Practice form" : "Approved preview"} · ${copy.check.release}</strong>
      ${copy.check.checkedTogether && h`<p>All ${copy.check.checkedTogether} original records matched together at the last check.</p>`}
      ${copy.check.checks.map((c) => h`<p>${c.form ? "Form " + c.form + " · " : ""}${c.width} pixels · ${c.result}</p>`)}<p>Evidence expires ${time(copy.check.expires)}</p></div></div>`
    }
    <p>${copy.notice}</p>
    <p>Reviewed ${time(copy.reviewedAt)} · Shared ${time(copy.sharedAt)}</p>
    ${copy.response && prose((copy.audience === "agency" ? "Customer decision · " : "Practice response · ") + time(copy.response.at), copy.response.note)}
    <small>Job ${copy.job}<br>Reviewed version <code>${copy.reviewedVersion}</code></small>
    <div class="actions no-print">${button("print", "Print or save PDF", "print", "secondary")}
      ${button("handover", "Download record", "download")}
      ${button("check-copy", "Check a saved copy", "check", "secondary")}</div>
  </article>`;
}
const decide = (form, label, other = "", second = "") => h`<section class="panel stack"><h2>Your decision</h2>
  <div class="actions">${button(form, label, "check", "primary")}${other && button(other, second, "refresh", "secondary")}</div></section>`;

function actions(j, role, ai) {
  const owner = role === "owner",
    client = role === "client",
    reviewer = role === "reviewer",
    maker = role === "maker";
  if (j.archived && owner)
    return callout("Closed for new work", "Open History to inspect and save the private record.");
  if (j.waiting)
    return callout(
      "Waiting for a version",
      "When work is submitted for review, refresh to see the evidence.",
    );
  if (j.stage === "cancelled")
    return callout(
      "Job stopped",
      "Guest access ended. The owner can keep a private copy or erase the record.",
      "warn",
    );
  if (j.stage === "inbox" || j.stage === "clarify") {
    if (!owner && !client)
      return callout("Waiting for the request", "The owner or customer needs to complete the brief.");
    return h`<section class="panel stack"><h2>Describe the request</h2>
      ${j.question && callout("More details requested", j.question)}
      ${owner && !j.closed && h`<p>Fill this in yourself or use <strong>Access</strong> to make a private code for the customer.</p>`}
      <form class="stack" data-form="request">${requestFields(j.brief, j.pilotAvailable)}${submit("Submit request", "primary", "arrow")}</form></section>`;
  }
  if (j.stage === "planning")
    return owner
      ? planning(j, ai)
      : callout("Request received", "The owner will prepare the work plan. Refresh here to see any change.");
  if (client)
    return h`${j.requestedChanges && callout("Changes requested", j.requestedChanges)}
    ${j.handover ? handover(j.handover) : !j.blocked && callout("The team is working on this", "You can read the handover after it is reviewed and shared.")}
    ${j.stage === "shared" && j.handover && decide("accept", "Accept handover", "changes", "Request changes")}`;
  return h`${j.feedback && callout("Feedback on the last version", j.feedback, "warn")}
    ${j.practice && receipt(j, owner)}
    ${j.pilot && pilot(j, owner)}
    ${j.items && items(j, role)}
    ${j.stage === "work" && (owner || j.items.some((i) => i.role === "maker")) && editor(j, owner, ai)}
    ${
      j.handover
        ? handover(j.handover)
        : j.stage !== "work" &&
          j.work &&
          h`<section class="panel stack">
      <h2>Submitted version ${j.version}</h2>${work(j.work)}${findings(j)}
      <small>Version reference <code>${j.digest}</code></small></section>`
    }
    ${
      j.stage === "review" &&
      (reviewer
        ? j.blocked
          ? button("return", "Return for changes", "refresh", "secondary")
          : decide("approve", "Approve this version", "return", "Return for changes")
        : callout(
            "Awaiting the reviewer",
            owner
              ? j.closed
                ? "The original submission is preserved. Reviewer access is closed."
                : "Use Access to give a separate reviewer a code."
              : "The reviewer must approve this version or request changes.",
          ))
    }
    ${
      j.stage === "approved" &&
      !j.closed &&
      owner &&
      !j.blocked &&
      h`${callout("Review approved", j.versions.at(-1).review.note)}
      ${decide("share", "Share in customer workspace")}`
    }
    ${j.stage === "shared" && owner && !j.closed && !j.blocked && callout("Ready for the customer", "They can now open the handover. Give them access privately if needed. No message has been sent.")}
    ${maker && j.stage === "approved" && !j.blocked && callout("Review approved", "The owner can now share the handover.")}
    ${reviewer && j.reviewNote && prose("Your review", j.reviewNote)}`;
}

const ribbon = (j) => {
  const states = [["inbox", "planning", "clarify"], ["work"], ["review", "approved"], ["shared", "accepted"]];
  const at = states.findIndex((g) => g.includes(j.stage));
  return (
    at >= 0 &&
    h`<ol class="steps" aria-label="Job progress">${["Request", "Work", "Review", "Handover"].map(
      (name, i) =>
        h`<li aria-current="${at === i ? "step" : "false"}" class="${i < at || j.stage === "accepted" ? "done" : ""}">
      <span>${i < at || j.stage === "accepted" ? icon("check") : i + 1}</span>${name}</li>`,
    )}</ol>`
  );
};
function side(j, role) {
  const owner = role === "owner";
  if (role === "client" && j.handover)
    return h`<section class="panel stack">
    <h2>Review the handover</h2>
    <p>${
      j.stage === "shared"
        ? "Check the work against the request. Accept the version below or explain what still needs to change."
        : "Your decision is recorded. You can download the current version or save a PDF."
    }</p>
    ${prose("Original request", j.brief.request)}
    ${j.due && h`<p>Due ${date(j.due)} UTC</p>`}
  </section>`;
  return h`<div class="stack">
    ${
      j.brief &&
      h`<section class="panel stack"><h2>Request</h2>
      ${prose("What should change", j.brief.request)}
      ${prose("Success check", j.brief.success)}
      ${j.scope && prose("Agreed scope", j.scope)}
      ${j.due && h`<p>Due ${date(j.due)} UTC</p>`}</section>`
    }
    ${
      j.balance &&
      h`<section class="panel stack"><h2>Time and costs</h2>
      ${owner && h`<p>Recorded · ${j.minutes} min · ${amount(j.cents)}</p>`}
      <p>Remaining · ${j.balance.minutes} min · ${amount(j.balance.cents)}</p>
      ${
        owner &&
        !j.archived &&
        j.stage === "work" &&
        h`<details><summary>Change limits</summary>
        <form class="stack" data-form="limits">${moneyTime(j.plan.maxMinutes, j.plan.maxCents)}
          ${area("reason", "Reason for the change", "", 220, 6, 2)}${submit("Update limits", "secondary")}</form></details>`
      }
    </section>`
    }
    ${
      owner &&
      h`<section class="panel stack"><h2>Job controls</h2>
      ${j.stage !== "cancelled" && button("tab", "Manage access", "person", "secondary", "access")}
      <small>Reference <code>${j.id}</code></small>
      ${!j.archived && ["review", "approved", "shared", "accepted"].includes(j.stage) && button("reopen", "Reopen work", "refresh", "secondary")}
      ${j.stage === "cancelled" ? button("erase", "Erase stopped job", "", "danger") : button("cancel", "Stop job", "", "danger")}
    </section>`
    }
  </div>`;
}
export function job(state) {
  const j = state.job,
    role = state.data.account.role,
    owner = role === "owner";
  return h`${owner && button("home", "All jobs", "back", "quiet breadcrumb")}
    ${heading((j.audience === "practice" && !j.practice ? "Practice · " : "") + (kinds[j.brief?.kind] || "Private job"), j.brief?.title || (j.waiting ? "Review" : "Customer request"), "", j.blocked ? h`<span class="badge">On hold</span>` : status(j.stage))}
    ${!j.blocked && ribbon(j)}
    ${
      owner &&
      h`<nav class="tabs" aria-label="Job views">${Object.entries({
        job: "Job",
        access: "Access",
        history: "History",
      }).map(
        ([key, label]) =>
          (key !== "access" || j.stage !== "cancelled") &&
          h`<button type="button" data-do="tab" data-value="${key}" aria-current="${state.tab === key ? "page" : "false"}">${label}</button>`,
      )}</nav>`
    }
    ${j.blocked && callout("Handover on hold", "The approved evidence changed, expired or is unavailable. This version cannot be delivered or accepted. The owner can reopen the work.", "warn")}
    <div class="two-columns"><div class="stack">
      ${owner && state.tab === "access" ? access(j) : owner && state.tab === "history" ? timeline(j) : actions(j, role, state.data.ai)}
    </div>${side(j, role)}</div>`;
}
const setAdvice = {
  missing: "At least one earlier record is gone. Ask the list owner to reconcile the change.",
  duplicate: "One attempt now has more than one record. Check for repeated processing.",
  misrouted: "A record has the wrong list or release. Review the routing before handover.",
  recipient: "The saved test address differs from the one entered. Check how the form maps the address.",
  unverified: "The test list could not prove which address was saved. Ask its owner for the original mapping.",
  retry_conflict: "A record number was reused for a different signup, list or version. Ask the test list owner to check the retry.",
  changed: "The record, its times or the evidence changed. Review both readings.",
  shared: "One record served more than one attempt. Check the list for merged signups.",
  timing: "The record dates do not match the reviewed test window. Check the original records and clocks.",
  incomplete: "The full set could not be confirmed. Check the window and the list with its owner.",
  unavailable: "The independent list check is unavailable. Confirm read permission before trying again.",
};
function pilot(j, owner) {
  return h`<section class="panel stack">
    <h2>Private preview evidence</h2>
    ${
      j.checkReady
        ? callout(
            "Matching preview approved",
            "All " + j.proof.setCheck.attempts + " original records matched in one reading, including their test addresses and times. Each form has its own review.",
          )
        : j.proof?.setCheck && j.proof.setCheck.state !== "aligned"
          ? callout("Handover on hold", (setAdvice[j.proof.setCheck.state] || setAdvice.unavailable) + " Do not resubmit the form.", "warn")
        : callout(
            "Awaiting separate approval",
            "Check the approved plan, independent review, time and costs for every form. An owner must confirm the complete evidence set. No submissions run here.",
            "warn",
          )
    }
    ${j.release && prose("Exact preview version", j.release)}
    ${
      j.proof &&
      h`<div><h3>Earlier browser and list checks</h3>${j.proof.checks.map((c) => h`<p>${c.form ? "Form " + c.form + " · " : ""}${c.width} pixels · ${c.result.replaceAll("_", " ")}</p>`)}
      <small>Evidence expires ${time(j.proof.expires)}</small></div>`
    }
    ${
      owner &&
      h`<p>Use these references on the isolated control board. Use the job reference for each task and the check reference for the changed form. A retest keeps the same issue and needs a new version and plan.</p>
      ${prose("Job reference", j.id)}${prose("Check reference", j.ticket)}
      ${
        j.stage === "work" &&
        h`<form class="stack" data-form="release">
        ${input("release", j.release ? "New preview version" : "Exact preview version", "", 63)}
        ${input("planDigest", "Approved plan reference", "", 64, 64, "Use the 64-character reference from the approved pilot scope.")}
        ${submit("Link this preview", "secondary")}</form>`
      }`
    }
  </section>`;
}
