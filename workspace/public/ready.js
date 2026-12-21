import { h, icon, button, heading, render } from "./ui.js";
import { readBrief, saveText } from "./brief.js";

const safeguards = [
  [
    "Close the privacy review",
    "Have an authorized person finish any required reporting and confirm what can be stored. Keep the records in a separate protected location.",
  ],
  [
    "Get the site owner’s written permission",
    "Agree on the forms, version, timing, submission limit and fee. Get permission to recheck just those records before handover. Name the person who can stop work.",
  ],
  [
    "Prepare a separate workspace",
    "Use a dedicated job, storage and role codes for the agency. Verify each person privately. Keep AI, real email, payments and publishing off.",
  ],
  [
    "Check the test setup",
    "Use invented addresses and an empty test list. Check that a swapped address stops handover. Confirm that other systems cannot receive submissions. Approve repeat checks of the test list separately. Agree on a cutoff, a stop procedure and a deletion date.",
  ],
  [
    "Choose the reviewer",
    "Keep the person approving each version separate from the people doing the work. The agency decides what goes live.",
  ],
];

const stages = [
  ["Request", "Check one changed signup form. Agree on the exact reply and who owns the decision."],
  [
    "Work",
    "Test the keyboard path on the small and large screens. Inspect three other sizes without submitting again.",
  ],
  [
    "Review",
    "Match the address typed to the one saved in a single test record. Stop if any record is missing, duplicated or uncertain. Keep the first result with the retest.",
  ],
  [
    "Handover",
    "Check every expected record together against the original plan. Share the approved version. Ask the agency to accept it or request changes. Remove access and confirm cleanup.",
  ],
];

export function preparation(state) {
  const closed = state.data.account.mode === "prepare";
  return h`${heading("Owner preparation", "Your first agency", "Use this worksheet to plan a signup review. Keep names and private records out.", button("home", "Back", "back", "secondary"))}
  <div class="stack">
    <div class="readiness-state">${icon("lock")}<div>
      <h2>${closed ? "Customer access is closed" : "Practice only"}</h2>
      <p>${closed ? "Guests cannot join or open jobs here. You can still prepare a draft and read your practice handover." : "This is an isolated practice session with invented details."}</p>
      <p>Checking items below never opens access, grants permission or starts work.</p>
    </div></div>
    <div class="two-columns">
      <section class="panel stack" aria-labelledby="prep-title">
        <h2 id="prep-title">Before anyone joins</h2>
        <p class="hint">For your own notes. Your choices clear when you leave. Save the sheet if you need a private copy.</p>
        <div id="safeguards">
        ${safeguards.map(
          ([title, desc], i) => h`<label class="verify">
          <input type="checkbox" data-gate="${i}"><span><strong>${title}</strong><span class="hint">${desc}</span></span>
        </label>`,
        )}
        </div>
        <p id="prep-count" role="status" aria-atomic="true">0 of 5 marked checked. Customer access remains closed.</p>
        <div class="actions">${button("sheet", "Save private checklist", "download", "primary")}
          ${button("clear-sheet", "Clear choices", "", "secondary")}</div>
      </section>
      <div class="stack">
        <section class="panel stack" aria-labelledby="fit-title">
          <span class="token">${icon("sheet")}</span>
          <h2 id="fit-title">Check the scope</h2>
          <p>Try the <a href="https://lazynext.com/pilot" rel="noopener noreferrer" target="_blank">public planner</a> or use our example. Its short reference only describes the choices.</p>
          <label>Planning reference
            <input id="brief-ref" type="text" maxlength="10" placeholder="LN-R1-0000" autocapitalize="characters" autocomplete="off" spellcheck="false" aria-describedby="brief-help">
          </label>
          <p class="hint" id="brief-help">Use only a planner reference. Never paste a password or invitation.</p>
          <div class="actions">${button("example", "Use an example", "", "secondary")}</div>
          <div id="brief-result" aria-live="polite" aria-atomic="true"></div>
        </section>
        <section class="panel stack">
          <h2>What a customer would see</h2>
          <p>The customer sees their own request, scope, progress and reviewed handover. Internal notes, costs and drafts stay with the team.</p>
          <a href="https://lazynext.com/retry" rel="noopener noreferrer" target="_blank">Find a retry that breaks the repair</a>
          <a href="https://lazynext.com/replay" rel="noopener noreferrer" target="_blank">Try eight repair decisions</a>
          <a href="https://lazynext.com/handover" rel="noopener noreferrer" target="_blank">Would you hand over all three forms?</a>
          <a href="https://lazynext.com/sample" rel="noopener noreferrer" target="_blank">Read the sample handover</a>
        </section>
      </div>
    </div>
    <section class="panel stack"><h2>From request to handover</h2>
      <ol class="review-steps">${stages.map(([title, desc]) => h`<li><h3>${title}</h3><p>${desc}</p></li>`)}</ol>
    </section>
  </div>`;
}

export function worksheet(action) {
  const root = document.querySelector("#safeguards");
  if (!root) return;
  const choices = Array.from(root.querySelectorAll("[data-gate]"));
  const field = document.querySelector("#brief-ref");
  if (action === "example") field.value = "LN-R2-1100";
  if (action === "clear-sheet") {
    choices.forEach((choice) => {
      choice.checked = false;
    });
    field.value = "";
  }
  const b = readBrief(field.value);
  const count = choices.filter((input) => input.checked).length;
  document.querySelector("#prep-count").textContent =
    `${count} of ${choices.length} marked checked. Customer access remains closed.`;
  render(
    document.querySelector("#brief-result"),
    b
      ? h`<div class="stack"><h3>${b.title}</h3><p>${b.need}</p><p>${b.scope}</p><p class="hint">${b.progress} ${b.advice}</p></div>`
      : h`<p class="hint">${field.value ? "Use a complete reference from the planner. This entry will be left out." : ""}</p>`,
  );
  if (action === "sheet") {
    const text = [
      "LAZYNEXT   /   FIRST AGENCY",
      "Private planning notes · Access remains closed",
      "These marks are reminders only. Keep written approvals separately.",
      "",
      ...safeguards.map(
        ([title, desc], i) => `[${choices[i].checked ? "Marked checked" : "Pending"}] ${title}\n${desc}\n`,
      ),
      "WORKFLOW",
      ...stages.map(([title, desc]) => `${title}\n${desc}\n`),
      "WRITTEN PERMISSION CHECKLIST",
      "Keep the signed copy and all private answers outside this worksheet.",
      "• Who owns the site and can authorize testing? Who will review the result?",
      "• Which private version, exact forms, expected reply and test list are covered?",
      "• What are the dates, time zone, submission limit and agreed fee, if any?",
      "• Can the observer find two distinct records per form in the same reading?",
      "• Does each saved test address match the one typed, even after a retry?",
      "• Who has written permission to repeat this check on opening, refresh or download, and until when?",
      "• Who can stop the check and handle a missing or duplicate record?",
      "• How will access end, test records be erased and deletion be confirmed?",
      "• Who is responsible for the final decision and any follow-up?",
      "",
      "An unsigned checklist grants no permission. Confirm the terms before any access.",
      "",
      b?.text || "No planning reference included.",
    ].join("\n");
    saveText(text, "Lazynext-first-agency.txt");
  }
}
