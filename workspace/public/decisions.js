import { h, date, today, time, amount, button, stages } from "./ui.js";

// Use the owner's existing summary only. Listing jobs must never open a test
// list, run a model, or grant an approval. A job read still checks live proof.
const later = new Set(["review", "approved", "shared", "accepted"]);
const tested = (j) => j.kind === "signup" || j.kind === "pilot";
const key = (j) => [j.space, j.id, j.revision].join("/");
export function priorities(jobs, space, seen = new Map(), day = today(), now = Date.now()) {
  const list = [];
  for (const j of jobs) {
    if (j.space !== space || j.stage === "cancelled") continue;
    const checked = seen.get(key(j));
    const expired = checked?.expires && checked.expires <= now;
    const protectedJob = tested(j) && later.has(j.stage);
    const due = j.stage !== "accepted" && j.due && j.due <= day;
    let priority, reason, action;
    if (checked?.held || expired) {
      priority = 0;
      reason = expired
        ? "The evidence you opened expired."
        : "The last check you opened needs attention.";
      action = "Investigate evidence";
    } else if (due) {
      priority = j.due < day ? 1 : 2;
      reason = j.due < day ? "The agreed date has passed." : "Due today in UTC.";
      action = "Check the deadline";
    } else if (protectedJob && !checked?.expires) {
      priority = 3;
      reason = "The saved stage alone cannot confirm that the original evidence still holds.";
      action = "Review the evidence";
    } else if (j.stage === "accepted") continue;
    else {
      priority =
        { approved: 4, planning: 5, work: 6, inbox: 7, clarify: 8, review: 9, shared: 10 }[j.stage] ??
        11;
      reason =
        {
          planning: "The request needs a plan before work begins.",
          work: "Check unfinished tasks, time left and supporting evidence.",
          approved: "Check the reviewed version before any handover.",
          inbox: "The request is incomplete.",
          clarify: "A question is still open.",
          review: "An independent decision is pending.",
          shared: "The customer decision is pending.",
        }[j.stage] || "Check the latest job details.";
      action = "Open the job";
    }
    list.push({ j, priority, reason, action });
  }
  return list.sort(
    (a, b) =>
      a.priority - b.priority ||
      (a.j.due || "9999").localeCompare(b.j.due || "9999") ||
      a.j.updated - b.j.updated ||
      a.j.id.localeCompare(b.j.id),
  );
}

// A deferral changes only the next suggestion in this open owner tab. Never
// defer a deadline, a required evidence check or work with an active hold.
const deferable = (item) => item.priority > 3 && !later.has(item.j.stage);
export function ownerQueue(state, now = Date.now(), day = new Date(now).toISOString().slice(0, 10)) {
  const all = priorities(state.data.jobs, state.space, state.observations, day, now);
  const laterItems = [], list = [], updates = [];
  for (const item of all) {
    const id = key(item.j);
    const until = state.deferred?.get(id);
    const proof = state.observations?.get(id);
    if (proof?.expires > now) updates.push(proof.expires);
    if (until > now && deferable(item)) {
      laterItems.push(item);
      updates.push(until);
    } else list.push(item);
  }
  const midnight = (Math.floor(now / 86400000) + 1) * 86400000;
  return { list, laterItems, next: Math.min(midnight, ...updates) };
}
export function setAside(state, id, now = Date.now()) {
  if (state.page !== "board" || state.filter !== "all" || state.data.account.archived ||
      state.data.account.role !== "owner") return false;
  const entry = ownerQueue(state, now).list.find((e) => e.j.id === id);
  if (!entry || !deferable(entry)) return false;
  state.deferred.set(key(entry.j), now + 15 * 60 * 1000);
  return true;
}
export function bringBack(state) {
  const items = ownerQueue(state).laterItems;
  for (const item of items) state.deferred.delete(key(item.j));
}
export function suggestion(state) {
  if (state.filter !== "all" || state.data.account.archived) return null;
  const { list, laterItems } = ownerQueue(state);
  const restore = laterItems.length > 0 && h`<div class="actions">
    <small>${laterItems.length} set aside in this tab</small>
    ${button("restore-jobs", "Bring back now", "back", "secondary")}
  </div>`;
  if (!list.length) return restore ? h`<section class="next-card">
    <div><h2 id="next-job" tabindex="-1">No other suggestions</h2><p>All jobs are still in the list below.</p></div>${restore}
  </section>` : null;
  const index = Math.max(
    0,
    list.findIndex((e) => e.j.id === state.focusJob),
  );
  const { j, reason, action } = list[index];
  return h`<section class="next-card" aria-labelledby="next-job">
    <div><div class="eyebrow">Next decision · ${index + 1} of ${list.length}</div>
      <h2 id="next-job" tabindex="-1">${j.title}</h2><p>${reason}</p>
      ${index > 0 && list[0].priority < 4 && h`<p><strong>There are urgent checks earlier in the list.</strong> ${button("another-job", "Return to first", "back", "quiet", list[0].j.id)}</p>`}
      <small>${stages[j.stage]} · ${date(j.due)} · ${j.minutes} min · ${amount(j.cents)}</small>
    </div>
    <div class="actions">${button("job", action, "arrow", "primary", j.id)}
      ${list.length > 1 && button("another-job", "Show another", "refresh", "secondary", list[(index + 1) % list.length].j.id)}
      ${deferable(list[index]) && button("later-job", "Set aside for 15 min", "clock", "quiet", j.id)}
    </div>
    ${restore}
    <details><summary>Why this job?</summary><p>First we show evidence issues seen in this session, then deadlines, unchecked handovers and open work. Opening a job checks the latest details. Changing the order makes no changes to the job.</p></details>
  </section>`;
}

export function observe(state, j) {
  if (state.data.account.role !== "owner" || !(j.practice || j.pilot)) return;
  const held = j.blocked || !!(j.release && !j.checkReady && j.stage === "work");
  state.observations.set(key(j), { held, expires: j.proof?.expires || 0 });
}

// Targets are fixed identifiers. They move focus, never invoke an action.
export const focusTargets = {
  task: ".task-row details summary",
  plan: '[data-form="plan"]',
  request: '[data-form="request"]',
  draft: '[data-form="draft"]',
  limits: '[data-form="limits"]',
  evidence: "[data-check-panel]",
  handover: ".printable",
  review: "[data-review-panel]",
  submission: '[data-form="submit"]',
  access: '[data-do="tab"][data-value="access"]',
  history: '[data-do="tab"][data-value="history"]',
  submitted: "[data-submitted]",
};

export const setAdvice = {
  missing: "At least one earlier record is gone. Ask the list owner to reconcile the change.",
  duplicate: "One attempt now has more than one record. Check for repeated processing.",
  misrouted: "A record has the wrong list or release. Review the routing before handover.",
  recipient: "The saved test address differs from the one entered. Check how the form maps the address.",
  unverified:
    "The test list could not prove which address was saved. Ask its owner for the original mapping.",
  retry_conflict:
    "A record number was reused for a different signup, list or version. Ask the test list owner to check the retry.",
  changed: "The record, its times or the evidence changed. Review both readings.",
  shared: "One record served more than one attempt. Check the list for merged signups.",
  timing:
    "The record dates do not match the reviewed test window. Check the original records and clocks.",
  incomplete: "The full set could not be confirmed. Check the window and the list with its owner.",
  unavailable: "The independent list check is unavailable. Confirm read permission before trying again.",
};

export function jobAdvice(j, now = Date.now()) {
  const advice = (title, why, target, warning = false) => ({ title, why, target, warning });
  if (j.archived || j.stage === "cancelled")
    return advice(
      "Keep the record private",
      "This job is closed. Its history is available to the owner.",
      "history",
    );
  const need = j.practice || j.pilot;
  if (need && !j.checkReady && discrepancy(j))
    return advice("Investigate the signup result", discrepancy(j), "evidence", true);
  if (j.blocked || (need && j.proof && now >= j.proof.expires))
    return advice(
      "Pause this handover",
      "Evidence changed, expired or became unavailable. Check the original attempts before doing more work.",
      "evidence",
      true,
    );
  if (j.stage === "planning")
    return advice(
      "Review the proposed plan",
      "Check the work, the deadline and the limits. Each task needs a clear result.",
      "plan",
    );
  if (["inbox", "clarify"].includes(j.stage))
    return advice("Complete the request", "Agree on the result that will count as success.", "request");
  if (need && !j.checkReady) {
    if (!j.release)
      return advice(
        "Identify the version to check",
        "The evidence must belong to this job and the exact version under review.",
        "evidence",
      );
    return advice(
      "Check the original records",
      "A matching check and a separate review are still needed. Check for missing or repeated records before trying again.",
      "evidence",
      true,
    );
  }
  if (j.stage === "work") {
    if (j.feedback && !j.work)
      return advice(
        "Review the requested correction",
        "Read the feedback on the previous version before preparing the new one.",
        "draft",
      );
    const incomplete = (j.items || []).filter((i) => !i.result);
    if (incomplete.length) {
      if (j.balance?.minutes <= 0 || j.balance?.cents < 0)
        return advice(
          "Check the agreed limits",
          "Unfinished work has no remaining time or is over budget. Check the agreement before continuing.",
          "limits",
          true,
        );
      const next = incomplete.find((i) => i.role === "owner");
      return next
        ? advice("Record the next result", next.label, "task")
        : advice(
            "Check the assignment",
            "Only the assigned worker can record this result. Check who is responsible before continuing.",
            "review",
          );
    }
    if (!j.work || j.work.text.length < 24 || j.work.sources.length < 8 || j.work.limits.length < 6)
      return advice(
        "Prepare a draft",
        "Describe the result, what supports it and what remains unknown.",
        "draft",
      );
    if (j.findings?.length)
      return advice(
        "Read the flagged wording",
        "Review the text and check that its claims match the evidence.",
        "draft",
        true,
      );
    return j.closed
      ? advice(
          "Inspect the practice draft",
          "Work stays private. Outside approval and sharing are closed.",
          "draft",
        )
      : advice(
          "Check the submission",
          "Read the draft and evidence together before requesting an independent review.",
          "submission",
        );
  }
  if (j.closed && !j.handover)
    return advice(
      "Inspect the saved version",
      "Outside decisions are closed. Check the earlier record in History.",
      "history",
    );
  if (j.stage === "review")
    return advice(
      "Wait for an independent review",
      "The owner cannot approve their own submission. Check reviewer access if needed.",
      "access",
    );
  if (j.stage === "approved")
    return advice(
      "Review the exact version",
      "Confirm that the evidence and limits match what was approved before you share it.",
      "review",
    );
  return j.stage === "accepted"
    ? advice(
        "Check the accepted version",
        "Confirm the saved handover and follow up on expiry and removal.",
        "handover",
      )
    : advice(
        "Check the shared version",
        "Only the customer can accept this version or request changes.",
        "handover",
      );
}

const descriptions = {
  missing_receipt: "The screen confirmed a signup, but the matching saved record is missing.",
  recipient_mismatch: setAdvice.recipient,
  receipt_changed: setAdvice.changed,
  misrouted: setAdvice.misrouted,
  duplicate: setAdvice.duplicate,
  retry_conflict: setAdvice.retry_conflict,
  record_reused: setAdvice.shared,
  receipt_unknown: "The destination has not confirmed the exact test address.",
  version_mismatch: "The observed version differs from the version under review.",
  outside_scope: "The observed page fell outside the agreed scope. Stop and confirm permission.",
};
export function discrepancy(j) {
  const proof = j.proof;
  if (!proof) return "";
  if (j.release && proof.release !== j.release) return descriptions.version_mismatch;
  const set = proof.setCheck?.state;
  if (set && set !== "aligned") return setAdvice[set] || setAdvice.unavailable;
  const checks = proof.checks || [];
  const problems = checks.filter((c) => c.result !== "pass");
  if (!problems.length) return "";
  const first = problems[0];
  const detail = descriptions[first.result] || "Check the browser result and the matching record.";
  const location = (first.form ? "Form " + first.form + ", " : "") + first.width + " pixels";
  return (
    problems.length + " of " + checks.length + " checks need attention. " + location + ". " + detail
  );
}

export function participantAdvice(j, role, now = Date.now()) {
  if (
    !["client", "reviewer", "maker"].includes(role) ||
    j.waiting ||
    j.archived ||
    j.stage === "cancelled"
  )
    return null;
  const expires = j.proof?.expires || j.handover?.check?.expires;
  if (j.blocked || (expires && expires <= now))
    return {
      title: "Keep this version on hold",
      why: "An up-to-date check is needed. Ask the owner to review the evidence.",
      target: "review",
      warning: true,
    };
  if (role === "client") {
    if (j.stage === "inbox" || j.stage === "clarify")
      return {
        title: "Confirm what you need",
        why: "Describe the result that would satisfy the request.",
        target: "request",
      };
    if (j.stage === "shared" && j.handover)
      return {
        title: "Is the work complete?",
        why: "Compare the handover with the request. Accept only if it matches, or request changes.",
        target: "handover",
      };
    return null;
  }
  if (role === "reviewer" && j.stage === "review") {
    const flagged = j.findings?.length;
    return {
      title: flagged ? "Check the wording first" : "Does this version meet the request?",
      why: "Read the work, sources and limits. Approve only after your own check, or return the version for changes.",
      target: "submitted",
      warning: !!flagged,
    };
  }
  if (role === "maker" && j.stage === "work") {
    if (j.feedback)
      return {
        title: "Review the requested correction",
        why: "Address the feedback and recheck the changed work.",
        target: "draft",
      };
    const next = j.items?.find((i) => i.role === "maker" && !i.result);
    if (next) return { title: "Record the next result", why: next.label, target: "task" };
    if (j.items?.some((i) => i.role === "maker"))
      return {
        title: "Review the draft",
        why: "Check the sources and limits before submitting a version.",
        target: "draft",
      };
  }
  return null;
}

export function decisionCard(j, ai, role = "owner") {
  const owner = role === "owner";
  const item = owner ? jobAdvice(j) : participantAdvice(j, role);
  if (!item) return null;
  const problem = owner && discrepancy(j);
  const aiCheck = owner && ai?.enabled && j.stage === "work" && !j.archived;
  return h`<section class="next-card no-print ${item.warning && "needs-check"}" aria-label="Suggested next step">
    <div><div class="eyebrow">Suggested next step</div><h2>${item.title}</h2>
      <p>${item.why}</p>${j.checkReady && j.proof && Date.now() < j.proof.expires && h`<small>Evidence expires ${time(j.proof.expires)}</small>`}</div>
    <div class="actions">${button("focus-step", "Show me where", "arrow", "secondary", item.target)}
      ${aiCheck && button("assistant", "Review with AI", "spark", "quiet", "gaps")}</div>
    ${
      problem &&
      h`<details><summary>Suggested correction</summary>
       <p>${problem} Preserve the earlier records. Check the first difference with the owner. Do not resubmit. A repair needs its own review.</p>
       <p>Unsaved suggestion. No changes or messages have been sent.</p></details>`
    }
    <details><summary>How this works</summary><p>These suggestions use your view of the job. Opening a suggestion makes no changes. A person must decide.${aiCheck ? " AI only receives text you confirm." : ""}</p></details>
  </section>`;
}
