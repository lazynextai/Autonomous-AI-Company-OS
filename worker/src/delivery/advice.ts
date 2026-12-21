import { effective, needsReconciliation, verdict } from "./model";
import type { Ticket } from "./model";

// Operator-reviewed repair suggestions. Nothing here mutates the client's site.
const steps: Record<string, [string, string]> = {
  permission_required: ["Awaiting approval", "Confirm the test environment, controls, destination and reviewer with the client."],
  ready: ["Ready for a keyboard check", "Run the browser once against the approved release."],
  browser_pending: ["Browser claimed", "Wait for the runner. Never repeat an uncertain submission."],
  unobserved: ["Browser report missing", "Only the inbox was observed. Reconcile these traces with the owner before arranging another check."],
  receipt_pending: ["Waiting for receipts", "Let the observation window close. Check each trace in the test destination."],
  record_reused: ["One record counted twice", "The same record appeared for both attempts. Inspect the two references in the test list before doing anything else."],
  exact_match: ["Ready for review", "Check the visible form and reply on this exact release before recording the reviewer’s decision."],
  legacy_review: ["Earlier check", "Arrange a fresh approved check with current display, reply and test list evidence."],
  low_contrast: ["Text is hard to read", "Check the label, typed address, button and reply against their backgrounds. Improve the text contrast and retest."],
  contrast_unknown: ["Text needs a visual check", "A background or visual effect prevented a reliable contrast reading. Ask a person to inspect it."],
  layout_review: ["Another screen size needs review", "Inspect the noted width for hidden or unreadable controls or replies. No extra submission was made at that width."],
  confirmation_changed: ["Conflicting reply", "Compare the changed success message with the test records. Resolve any error before a fresh review."],
  unsupported_form: ["Outside the email-only test", "This form has extra controls. Check it manually without guessing consent or adding a real address."],
  signed_off: ["Accepted", "Retain the review reference and retest on the next approved change."],
  missing_form: ["Form missing", "Restore the agreed form on this preview or request a new scope if the journey moved."],
  wrong_form: ["Unexpected form", "Compare the form identifier and approved action with this release before testing."],
  missing_field: ["Field not identified", "Restore a visible label bound to the email field. Retest with a keyboard and assistive technology."],
  ambiguous: ["Several matching controls", "Give the intended form and control distinct accessible names. Do not guess which one to submit."],
  unreachable: ["Keyboard path blocked", "Restore logical Tab order and native input and button behavior."],
  disabled: ["Submit stayed disabled", "Check validation with a valid test address. Make the submit control reachable after input."],
  hidden_control: ["Control hidden", "Restore the visible label and controls, including the opacity of their parent elements."],
  visibility_unknown: ["Visibility needs review", "Check for overlays, clipping or an offscreen control at this width. Confirm what a keyboard user can see."],
  no_confirmation: ["Confirmation missing", "Check the receipt before retrying. Show a clear status message when the signup succeeds."],
  version_mismatch: ["Release could not be confirmed", "Check the preview release header. Ask for approval again if the build changed."],
  outside_scope: ["Unexpected external request", "Pause the pilot. Review the preview’s connections with its owner before another run."],
  unavailable: ["Browser evidence unavailable", "Investigate the interrupted observation and reconcile the destination before retrying."],
  receipt_unknown: ["Delivery unknown", "Check both original records together, including the mapped test addresses for a pilot. Do not resubmit."],
  misrouted: ["Wrong destination", "Compare the form mapping to the approved test list. Reconcile both destinations."],
  missing_receipt: ["No matching record", "Check the submission handler and queue after the agreed wait. A success message alone is insufficient."],
  recipient_mismatch: ["Wrong test address", "The list received a different test address. Check the final field mapping before requesting a new release."],
  retry_conflict: ["Conflicting retry", "A record number was reused for a different signup, list or version. Hold handover and compare the original request with the retry. Do not send again."],
  receipt_changed: ["Record details changed", "Ask the inbox owner to compare identity, time and recipient evidence. Do not submit again."],
  duplicate: ["Duplicate records", "Compare event identifiers and make processing idempotent before another test."],
  review_declined: ["Reviewer declined", "Resolve the reviewer’s concerns in a draft and request a new review."],
  reviewer_reopened: ["Issue reopened", "Reproduce the reported regression on a newly approved version."],
};

export function guidance(t: Ticket, now: number) {
  const status = effective(t, now);
  const reconcile = needsReconciliation(t.run) && !["running", "awaiting"].includes(status);
  const [title, next] = status === "revoked" ? ["Access revoked", "No further submissions are permitted."]
    : status === "expired" ? ["Approval expired", "Obtain fresh permission for another check."]
    : status === "unknown" && (t.status === "verified" || t.status === "accepted") ? steps.legacy_review
    : status === "unknown" && status !== t.status ? ["Observation timed out", "Stop the runner. If the permit is open, check the original receipts. Reconcile any effects before reauthorizing."]
    : status === "unknown" && t.run?.resolvedBy ? ["Reconciled, result still unknown", "Retain the reconciliation reference. Obtain fresh approval for any further run."]
    : steps[t.reason] ?? ["Review required", "Inspect this run before proceeding."];
  return { status, title, next, reconcile, checks: t.run?.probes.map(p => ({
    width: p.width, result: verdict(p, t.run!.release, t.spec.mode === "pilot"),
    ...(p.browser?.reviewWidth ? { reviewWidth: p.browser.reviewWidth } : {}),
  })) ?? [] };
}
