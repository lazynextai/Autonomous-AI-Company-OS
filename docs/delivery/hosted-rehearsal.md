# Hosted release rehearsal

Open **Release checks** in the owner dashboard. Verify that the board says **Synthetic workspace** and shows `lazynext-rehearsal`. Use invented task IDs and public form labels. Never enter personal information. A recorded decision here is a practice result. It grants no access to a client and cannot authorize a real deployment.

Deploy the synthetic preview with the same address mapping as the local test handler. Assign a fresh build reference for code changes and pin it in the observer and practice workspace. Apply the four inbox migrations in order and preserve the current expiry limit. A compact practice reading now withholds a result when the chosen address is missing or wrong. Disputed retries also block the decision. See the [paired reading rules](paired-observations.md).

## What runs where

- The dashboard uses its existing owner session. Only the control operator credential and the `DELIVERY_API` service binding are added to it. The proxy compares the requested mode with the service mode before a read or write. A separate reviewer must record a decision.
- The control Worker uses `DELIVERY_MODE=fixture` with isolated D1 storage. That mode stays in the ticket, the exported history and the handover. The dashboard uses `DELIVERY_MODE=rehearsal` to reach the private binding. A missing credential or binding disables the board.
- A second Worker serves the synthetic preview. Its only downstream service is the private test inbox, with a write-only credential. That inbox uses a second database. The independent observer reads records with its own credential.
- The optional company setup example has a third database and its own KV namespace. It cannot send messages, run the fleet, access the release board or take payments.
- All four services disable public routes, Workers subdomains and version preview URLs. The loopback address in a synthetic check belongs to an authenticated local test process. It is never a link to a remote client website. The deployed owner dashboard does not initiate submissions.

## Exercise one check

1. The operator confirms the deployment versions and starts an authenticated local session with remote service bindings. Bind the control, preview and inbox to different loopback ports. Use only the assigned credentials for each role. Keep these roles off the public internet.
2. Open a proposal with a new ID, task, `/landing`, `newsletter`, `Email`, `Subscribe` and `Subscribed`. Use a short retention window and a one-run allowance.
3. Check the exact version configured in `PREVIEW_BUILD`, record a unique permission reference and authorize one synthetic run. The owner may revoke a check at any time.
4. Use the fixture client in `verification.transport` against the local control port. Execute `run_browser` against the bound preview and `observe` against the independent inbox. Check both widths and count the two individual records. Reconcile a missing browser report before any retry.
5. Refresh the board. Keep the issue open if a record is missing, duplicated, routed elsewhere or unavailable. Record effort. A reviewer can inspect the exact run and revision before recording a practice decision.
6. Export and verify the evidence. Revoke the rehearsal, delete both inbox records with the erasure role, erase the check and verify disappearance. Close all local listeners. A rolling usage count can remain after erasure.

## Deployments

Before updating, check for active practice runs and save the prior service versions. Follow the [test inbox migration order](closeout.md) on the isolated inbox alone. Keep its marker table through an application rollback. Update the inbox, controller and private browser helper together before using the new dashboard. The helper needs the same runner, visual checks, intake, work, report, transport, receipt and closeout modules as the tested source. Pin the new private versions only after their bindings and public-access settings match the previous installation.

Use an invented check to verify the entire path and remove it afterward. Inspect both deletion records and the final count. Deleting records does not reset the rolling usage allowance. An idle installation without a timer needs an explicit closeout. The next authorized write also clears expired practice records. A read alone never performs that cleanup.

The existing dashboard configuration expects `lazynext-rehearsal-control`. Create the private dependencies first. Start with the four example configurations in `worker/`. Keep the databases and namespace distinct from the company fleet. Store the operator, reviewer, browser, observer, inbox writer, reader, eraser and company owner secrets separately. Only the preview and inbox share the writer credential. The rehearsal uses no CRM, marketing campaign, publicly reachable form or scheduled submission.

For a standalone dashboard with no rehearsal, omit both the `DELIVERY_API` service and `DELIVERY_MODE`. For an approved agency installation follow the [pilot instructions](README.md#3-isolate-the-pilot) with fresh resources, agreed retention, separate identities and HTTPS origins. Never upgrade a rehearsal workspace in place.
