# Check all required signups together

A correct total can hide a failure. Imagine six attempts across three forms. One signup disappears and another appears twice. The count is still six. [Try the example](https://lazynext.com/handover) with invented data. It runs without contacting an inbox.

In an authorized review, each of the two keyboard attempts per form must have one distinct, matching record. Before relying on an approval, read all required records together. A second person still checks the work and the agency decides whether to release it.

A record number can be reused in a rejected write that leaves the visible rows unchanged. Read both the current records and [retry warnings](paired-observations.md#when-a-retry-disagrees) in the same snapshot. A warning produces `retry_conflict`. Hold even a previously accepted handover, investigate and require a fresh authorized check. An unavailable reader cannot clear it.

## Where this applies

The [owner preparation workspace](../workspace/README.md) stays closed to customers. Its practice controller uses invented examples. The stronger test-list check is for an isolated, separately authorized [agency installation](../workspace/first-agency.md). A downloaded demonstration or a green offline review grants no access.

## Keep two decisions separate

* The agency and site owner authorize the approved private preview, test list, synthetic addresses, read window, retention and later rechecks. Stop if the destination can send anything. The inbox and controller custodians verify the evidence independently. A customer declining later reads means this workflow cannot clear handover.
* The owner and reviewer compare the [original issue](issue-template.md) to the [compiled plan](release.md). Protect the original plan reference separately **before** the first attempt. Use the workspace job as the project and its changed-form reference as the first issue. Reserve exactly one slot per required form. A new release requires a new decision and plan.
* Protect the inbox and control databases with separate accounts or equivalent controls. Keep the external plan, reviewer records and permissions under separate custody. Anyone able to rewrite both stores and their configuration remains a trust dependency.

## Operator instructions for an approved installation

1. Use the existing [test inbox procedures](README.md) with a new isolated database. Choose `worker/src/pilot-inbox-worker.ts` as the entry file. It retains the documented receipt routes and adds the private `ReleaseRecords` service. Keep public preview and development aliases off. Retain the existing writer, observer and cleanup separation. Never connect a production mailing list.
2. Privately set `RELEASE_WINDOW` on that inbox. Copy the five exact strings `company`, `space`, `host`, `start` and `end` from the approved agency window and include the approved test-list code as `destination`. Do not copy the underlying documents, review references or passwords. Include the narrower approved reading interval in the plan.
3. The inbox custodian checks the plan reference against the signed scope. Get separate written permission from both the agency and the site owner to recheck the original records for that exact list, release and time window. Opening or refreshing an authorized job, reviewing it, downloading it and comparing a saved copy can each trigger another read. No form is resubmitted. If the agreement covers just the first read, stop here.

   After checking the approval independently, the custodian creates a private file named `read-approval.json` with exactly four fields. Set `format` to `handover-reads/1`, `planDigest` to the independently held fingerprint of the approved plan, `recheckRef` to a distinct private record reference, and `allowRepeatedReads` to the JSON boolean `true` only when that permission is in force. Keep private documents, names and contact information out. The file records a decision made elsewhere. It cannot grant access.

   The controller custodian verifies the same reference independently and includes it in `PILOT_AUTHORIZATION`. Run the following with a fresh private output path. A practice request, a missing record or permission for another plan is refused.

```sh
python -m verification.release pin-inbox .delivery/issue.md \
  --plan-head "$PLAN_HEAD" --read-approval .delivery/read-approval.json \
  --out .delivery/Inbox-plan.json
```

4. Install that exact file as a private `RELEASE_PLAN` setting on the dedicated inbox. The new `inbox-plan/2` includes the repeat-read decision and its reference along with the ordered issues, project, plan fingerprint, space, release, list and time limits. A version 1 plan has no recheck permission. Never relabel it. Obtain a fresh decision for a new plan. Never shorten it to fit a partial result. Keep both settings out of source control.
5. In the controller's private configuration bind `RELEASE_RECORDS` to the new inbox service with entry point `ReleaseRecords`. Only the controller needs this private binding. Do not give the workspace credentials for the test list. Follow the [separate workspace setup](../workspace/first-agency.md) for permissions and the `PilotProof` binding.
6. Review each result, costs, corrections and latest approved references as described in the [release procedure](release.md). The controller custodian verifies the complete release and installs the new `Workspace-review.json` as `PILOT_REVIEW`. Old reviews without the current time limits must be checked again.
7. On withdrawal, stop reads and access, clear the private approvals and plan, reconcile effects, revoke access and follow the [closeout procedure](closeout.md). A saved copy cannot be remotely deleted.

## What a match means

The controller checks the release, the ordered review references, each current approval and the original pair of attempts for every required form. It sends the expected opaque references and times through the private service binding. The inbox reads only matching, unexpired records in one bounded database query. It checks the test list, release, original record identity, duplicate or reused records and timing. Seven records already exceed the maximum of six. Missing, partial, uncertain, stale and contradictory evidence all hold handover. The response carries a request identifier, outcome, reading time and cutoff. It returns no addresses or record contents.

The controller reads the latest approval references again after the response. The answer has to arrive within ten seconds. The earliest relevant cutoff wins. A refreshed workspace cannot reuse an incompatible approval. A reader can use **Check a saved copy** to compare the original file exactly with the authenticated handover available at that moment. Even a formatting edit changes the bytes. A mismatch needs review and does not identify its cause.

This is evidence at a point in time. It cannot rule out changes after reading, a problem that disappeared between observations, an event without the agreed reference, misleading evidence from a compromised source, or two identical records recreated with indistinguishable details. It assumes accurate clocks. It does not prove receipt of an email, future performance, accessibility conformance or permission to publish. Stop after any later contradiction and review the evidence again.

## When the record number stays the same

The list compares the synthetic alias from the final subscriber with the expected reference. An agency handover requires all address checks to match. The evidence includes the exact times recorded by the test list. A changed timestamp can therefore hold the decision even if the substitute time seems plausible. An older list with no comparison cannot establish this result. An adapter that repeats the browser input can hide the mistake. Exercise the [negative controls](preview-adapter.md#test-the-connection-offline) with the real mapping and capture functions in isolation.

## Repeat the checks

```sh
node worker/scripts/release-set-matrix.mjs
node worker/scripts/release-set-matrix.mjs --recipients
cd worker && node --test test/delivery-release-set.test.mjs test/workspace.test.mjs
cd .. && make workspace-test
```

The [comparison notes](evaluation.md#checking-several-forms-at-once) distinguish deliberately constructed examples from evidence about a buyer's own work.
