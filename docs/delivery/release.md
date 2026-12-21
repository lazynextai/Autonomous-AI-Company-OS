# One issue through two release reviews

Run `make release-demo` to rehearse this process offline. The command creates a private directory under `.delivery/`. Each version contains the source request, a compiled plan, three ticket histories, a simulated set of independent references, three handovers and a release summary. The references share a machine in this exercise. Real review requires separate custody.

Open `build-101/summary/Review.html` first. The changed newsletter form and a second form work. Another important path shows a confirmation while losing the test event. The release stays on hold. Open `build-102/summary/Review.html` next. After reconciliation, a draft reference and new simulated permissions, all three paths reach the test destination and receive simulated reviewer decisions. Neither outcome can deploy anything.

## Register the scope

1. Copy [the Markdown template](issue-template.md) to a private issue in the agency's tracker. Export the issue body locally as `.delivery/issue.md`. This is a file-based exchange with one issue and a draft reply. There is no tracker credential, webhook or automatic posting.
2. Identify one changed form and up to two other agreed forms. Remove unused entries and match the number of reserved slots exactly. Each is an individual issue in the release board. Keep the issue code, source task, kind, path, form, permitted labels, button, confirmation, reviewer, run cap and retention unchanged across the two reviews. A newly agreed target needs a new issue. Never silently relax a condition.
3. Separate the designated reviewer from the delivery owner. Confirm that the [final test subscriber](preview-adapter.md) supplies the address. Check what happens if two saved addresses are exchanged, even when the record count is correct. Verify the written scope, release manifest, approved synthetic destination, stop contact, expiry, rollback record and operator authority independently. Use one release window of at most 24 hours. Set its start before the first authorization and after all previous runs. Contain each ticket's permission within this window. Keep budget limits inside the signed agreement.
4. Compile the redacted request.

```sh
python -m verification.release prepare .delivery/issue.md --out .delivery/plan.json
```

When the input is incomplete the command returns questions and writes no proposal. Only the single fenced block is processed. Natural language and discussion never become executable instructions. The delivery owner and reviewer must compare the structured conditions to the original request. A person may find that essential business behavior is missing, even when the syntax is valid.

Preserve the 64-character plan digest with an independent reviewer **before** testing. Keep approved claims, the external release record, signatures and the actual scope document in their own authorized system. A digest establishes agreement on particular bytes. It cannot prove when permission was granted.

For a workspace review, stop here until the inbox custodian has independently [saved the complete plan](release-set.md). Both records need the same job, issue order, release, destination and approved time window. A complete list of receipts is checked again in the workspace. This later check needs explicit permission. The offline summary by itself cannot clear handover.

## Work one check at a time

For a newly scoped issue only, an authorized operator can use the following command with the dedicated pilot service configured as in [the operating guide](README.md). Replace `check-1` with the selected issue. Provide `PLAN_HEAD` from the reviewer, independently of the local plan. This writes one **proposal** on the release board. It grants no permission and runs no browser.

```sh
python -m verification.release stage .delivery/issue.md --plan-head "$PLAN_HEAD" --check-id check-1
```

Alternatively, enter each proposal on the owner board by hand and compare it to the plan. Enter the plan digest, owner, incident contact, safety and erasure references exactly as agreed. Each release report compares the approval to that plan. For subsequent reviews of an existing issue, use a fresh authorization after the previous decision, reconciliation and cost entry. The board retains prior evidence. Never create extra issues to bypass a cap.

1. Check the exact preview build and the remaining time and cost allowance. Run the changed path first. Follow the separate [browser, receiver and reviewer steps](README.md#5-operate-a-single-ticket). The preview must already implement the isolated destination contract. One authorized run allows one event at each of two widths.
2. Stop immediately if authority is withdrawn, a live effect might have occurred, a wrong version is served or a previous result needs reconciliation. If no destination is safe, use the offline front-end review instead. No partial evidence can certify the full release.
3. Repeat for each required regression path within the approved scope. Record human effort in whole minutes, direct cost in cents and every failure. The client decides whether to stop after a confirmed blocker. Missing checks remain missing in that case.
4. Have the reviewer inspect and retain the latest digest for each ticket, including any cost entry. Recheck the live history immediately before relying on a snapshot. Save private exports as `.delivery/evidence/<issue>.json`. Keep the current independent digests in a separate JSON object keyed by issue. Never substitute the hashes in the exports themselves.

```sh
python -m verification.release check .delivery/issue.md \
  --plan-head "$PLAN_HEAD" --heads "$REVIEWER_HEADS_FILE" \
  --evidence .delivery/evidence --out .delivery/decision-01
```

The command is offline. An invalid or conflicting reference stops verification. Missing evidence, a revoked ticket, a mismatch with this build, expired authority, unreconciled costs, excess spending or a missing decision keeps the release on hold. A hold writes an explanation and exits with code 3. Bad input exits with code 2. Code 0 returns the result to the release owner for a human decision.

Review `Review.html`, `Draft.md` and the private `Costs-and-evidence.json` separately. The Markdown reply is an unsent draft. Delete private copies by their agreed dates. Reject a stale copy if newer evidence, a revocation or a changed build becomes known.

## What is enforced

The worker enforces scoped actions, single-use reservations, one active lease per workspace, run counts, daily limits, expiry and reviewer separation by credential. It calculates the expected control fingerprint from approved labels and compares it with browser evidence. The independent reader counts logical destination records after the agreed window. A replacement, disappearance, duplicate or misroute can overturn an earlier sign-off while the observation permission is open.

The plan calculates the required six submission slots and checks the sum of recorded labor and direct cost when reviewing a release. It cannot reserve external money, enforce a provider's cost controls, discover unreported work or identify missing facts in unstructured prose. Check the remaining budget before each action and enforce provider limits separately. The browser service has no authority to spend, modify source files or deploy.

This activity does not prove a particular customer environment is isolated. Verify the actual preview's outbound restrictions, synthetic-data handling, staff access, deletion, recovery and stop process before using it. Keep any issue that needs an unsupported interaction, additional identity fields, a different transport or a live destination outside this pilot.
