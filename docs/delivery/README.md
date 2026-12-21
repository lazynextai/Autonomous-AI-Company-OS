# Release checks for an agency

For a connected agency workspace, use [the separate setup](../workspace/first-agency.md) and [the complete list check](release-set.md). Those require **pilot** entry points for both the control service and the inbox. The standalone examples below continue to support independent exercises.

For the complete two-review offer and the evidence needed before expansion, see the [founder decisions](founder-decisions.md). The instructions below cover one form at a time.

The pilot covers **one email-only form on an instrumented preview**, one synthetic destination, a desktop and a narrow Chromium viewport, and a named reviewer. The browser follows the approved route. The observer reads the test inbox independently. The agency owns the deployment decision.

Use an issue ID from the agency's tracker to link the records. A draft reference can be a pull request ID. Nothing here edits the tracker, deploys a fix, posts a message, subscribes someone, charges a card or tests an arbitrary customer URL.

## 1. See a failure before connecting an account

Follow the [local setup](../../README.md#start-with-a-disposable-agency) and run `make demo`. Node 24, a browser and Python Playwright are sufficient. On this path no cloud account, provider key, business account or trained model is needed. The OS boot check and the ticket walkthrough have separate disposable data.

| Command | What it exercises |
| --- | --- |
| `make order-check` | Replay every order with up to one retry on the [local sample mapping](order-check.md) |
| `make order-study` | Compare repairs, saved fields and rejected attempts on invented examples |
| `make order-audit` | Check both observer formats and the actual local test inbox on three forms |
| `make company-demo` | Fresh in-memory OS schema, integrity, profile activation, rollback and empty outbound state |
| `make owner-demo` | [Owner-only install](owner-setup.md), isolated settings and a profile switch using disposable D1 and KV |
| `make company-recovery` | Interrupted local upgrade, retry, digest comparison and disconnected restore |
| `make delivery-demo` | A dropped submission, draft repair reference, changed preview, reacquired permission, independent inbox and simulated review |
| `make preview-demo` | [Private preview adapter](preview-adapter.md), two visually identical confirmations and independent receipt checks |
| `make reviewer-demo` | A local reviewer sheet with keyboard controls for a practice decision. The resulting draft has no authority. |
| `make release-demo` | One changed form, two regression paths, two releases and private handovers under `.delivery/`. |
| `make delivery-interruption` | Close a real local browser after a single test write. Wait for the 90-second lease to expire, recover the original receipts and prove no second submission or approval occurred. |
| `make delivery-drill` | 30 sequential and 120 burst proposals, paging, contention, replay refusal, restore, revocation, a missed sweep and cleanup |
| `make delivery-benchmark` | Published fixture comparisons. The sibling scanner is included if its checkout exists. |
| `make local-test` | Full Python suite including the OS public, authenticated and integration checks on a disposable loopback Worker |
| `make delivery-test` | Python integration and Node worker tests. Install the full project and test dependencies first. |
| `make delivery-ui-test` | Local built dashboard, owner session, role limits, evidence, sign-off, export and erasure. Install `npm ci --prefix dashboard` first. |
| `make site-test` | Public pages, source parity, claim limits, accessibility checks and offline browser cases. |
| `make study-test` | Offline workbook, records, study protocol, cohort model and independent decision gates. |
| `make companion-test` | Both checkers with the matching sibling repository, browser report and a local change to a draft. |

For the complete Python suite run `.venv/bin/python -m pip install -e . pytest` in a clean checkout, without live environment variables or a production `.env`. Keep local evidence under `.delivery/`, which Git ignores. The Make targets assume a POSIX shell. The demo creates temporary, in-memory credentials and separate loopback databases. A forced process kill may leave a temporary directory. Remove only the directory of that stopped test.

### What counts as evidence

| Signal | Limit |
| --- | --- |
| A task says a change was made | A claim. Inspect writer receipts, tests, review and the deployed release separately. |
| A scan reports no findings | Limited to the rules and state observed. Check interaction and assistive technology separately. |
| The browser observes the confirmation | A page result. The expected record may still be absent or duplicated. |
| The observer finds one matching record for each unique trace | A test destination result for this release and observation window. |
| Both checks succeed | Verified and awaiting the designated reviewer. |
| The reviewer accepts the exact run | Human decision reference for one version. The credential holder's identity must be verified separately. |
| A later contradiction arrives | An accepted check reopens. The old evidence and review remain in the history. |

## 2. Establish authority

Complete the [scope and field guide](field-guide.md) with the delivery owner before using any client environment. Identify one person allowed to stop work and another who can review the change. Agree on the preview build, independent release identifier, test list, names of controls, allowed synthetic identity, purpose, action, locations, data owners, time limit, retention, cost limit and incident response. Confirm deletion dates for all copies.

Start with a clean, privately reachable test deployment. Disable production webhooks, real email delivery, analytics submissions, payments and customer-facing automations in the preview. Use a dedicated test tenant with no live contacts. The preview should exercise the handler under investigation, with its real terminal action replaced by the approved synthetic destination. A mock that simply echoes a trace cannot establish delivery through the intended path.

If the agency cannot supply that environment, use a separately approved, redacted, local HTML copy. This command disables page scripts, blocks requests and uses Tab without submitting.

```sh
.venv/bin/python -m verification.frontend .delivery/approved.html \
  --form newsletter --label Email --button Subscribe
```

The saved copy may lack styles and dynamic behavior. Its output leaves receipt evidence and acceptance unavailable. Do not infer conformance or production behavior.

## 3. Isolate the pilot

The Lazynext dashboard configuration targets an [internal rehearsal](hosted-rehearsal.md).
Its synthetic records stay separate from client evidence. Use a dedicated
installation for each authorized client.

Provision only after the owner approves the specific infrastructure, location and costs. Use a different private deployment, storage, scoped credentials, test destination and runner for each agency or incompatible scope. The supplied configuration examples have no live identifiers and no public route. Keep the company fleet, its graph, billing and general SQL interface out of these workers.

| Component | Setup and authority |
| --- | --- |
| Control service | Copy [worker/wrangler.delivery.toml.example](../../worker/wrangler.delivery.toml.example) to a private config. Use [db/delivery/001_pilot.sql](../../db/delivery/001_pilot.sql) on a new dedicated D1 database bound only as `DELIVERY_DB`. Use `src/delivery-worker.ts`. |
| Client test inbox | Use [worker/wrangler.inbox.toml.example](../../worker/wrangler.inbox.toml.example) with [001_inbox.sql](../../db/inbox/001_inbox.sql) then [002_closed_traces.sql](../../db/inbox/002_closed_traces.sql) then [003_recipient_check.sql](../../db/inbox/003_recipient_check.sql) and [004_retry_conflicts.sql](../../db/inbox/004_retry_conflicts.sql) on a second dedicated database, `INBOX_DB`. Use `src/inbox-worker.ts`. |
| Owner dashboard | Use an isolated deployment with existing owner authentication. Add a `DELIVERY_API` service binding to this control service. Set `DELIVERY_MODE=pilot` and its operator secret. Owner APIs never require reviewer, inbox or browser secrets. |
| Browser | Run under client control in a disposable, nonprivileged environment. Restrict egress to the approved origin and control service. Deny access to internal networks, metadata services, real systems and other clients. Use an empty browser profile and no ambient credentials. |
| Destination observer | Use a separate process and isolated credentials that can read the named test destination and report counts. Keep the production CRM and mailbox unavailable. |
| Designated reviewer | Use only a release-review credential and the separately agreed reviewer code. No patch, deployment or approval power is given to the test writer. |

Configure private HTTPS endpoints for the control and inbox workers. The dashboard requires the service binding for a pilot. An explicitly configured loopback HTTP fallback exists only for local fixtures. Include the agreed retention sweep handlers when provisioning. The scripts in this repository run no scheduled browser submissions. Costs may include hosting, database traffic, browser runtime, log storage, review labor and support. Set provider limits independently.

Use separate randomly generated 32-byte secrets encoded as 64 hexadecimal characters. Store them in a secret manager under the exact names below. Never paste them into a ticket, report, terminal argument or committed config. Give each role a distinct environment. The control service verifies four different bearer credentials. A bearer establishes possession only. Apply the customer's access controls, MFA, revocation and supervision to the people and devices behind them.

| Location | Settings |
| --- | --- |
| Control worker | `DELIVERY_MODE=pilot`, `DELIVERY_SPACE`, `DELIVERY_PREVIEW_ORIGIN`, `DELIVERY_DESTINATION`, `DELIVERY_REVIEWER`, `DELIVERY_WINDOW_SECONDS` (5–300), `DELIVERY_RUN_LIMIT` (1–100). Use exact HTTPS origins without a trailing slash. |
| Control secrets | `DELIVERY_OPERATOR_TOKEN`, `DELIVERY_BROWSER_TOKEN`, `DELIVERY_RECEIPT_TOKEN`, `DELIVERY_REVIEWER_TOKEN` |
| Inbox worker | `TEST_INBOX_DAYS` (1–14), `TEST_INBOX_WRITE_TOKEN`, `TEST_INBOX_READ_TOKEN`, `TEST_INBOX_ERASE_TOKEN`. Keep retention within the client agreement and long enough to cover authorized observations. |
| All pilot CLI roles | `DELIVERY_URL`, `DELIVERY_SPACE` and their one role credential. No fleet configuration is loaded. |
| Browser role | `DELIVERY_BROWSER_TOKEN` and independently pinned `DELIVERY_PREVIEW_ORIGIN`, optionally `BROWSER_EXE` |
| Observer role | `DELIVERY_RECEIPT_TOKEN`, `DELIVERY_DESTINATION`, `TEST_INBOX_ORIGIN` and `TEST_INBOX_READ_TOKEN` |
| Reviewer role | `DELIVERY_REVIEWER_TOKEN` |
| Operator export | `DELIVERY_OPERATOR_TOKEN` |

To verify setup, load **Release checks** as the owner. The screen must name exactly the agreed space, preview origin, destination and allowance. Test stop, expiry and deletion with disposable records first. Ensure a member session cannot read evidence, the runner cannot sign off, the observer cannot write a destination record, and an unavailable inbox yields unknown. Inspect the resulting audit and reconcile who can access the databases. Rehearse recovery on a disconnected copy. A local test passing does not verify the hosted deployment.

## 4. Instrument one preview

For a worked example start with the [preview adapter](preview-adapter.md) and its two local mappings.

For the sample proposal use `/landing`, form ID `newsletter`, label `Email` or `Work email`, button `Subscribe` and confirmation `Subscribed`. Use an immutable release ID from the build system such as a commit hash. Each preview response must carry `X-Lazynext-Preview: sandbox` and the exact `X-Lazynext-Release`. Reject a request for a mismatched release **before** writing. The browser sends those headers on the restricted preview transport. Never trust a client-chosen release value as proof of the server build.

```html
<form id="newsletter" method="post" action="/_lazynext/submit/newsletter">
  <label for="email">Email</label>
  <input id="email" name="email" type="email" autocomplete="email" required>
  <button type="submit">Subscribe</button>
</form>
```

After Tab moves focus, the runner checks the effective opacity of the field, its visible label and the button, including their parent elements. It samples the visible area to detect possible clipping or overlays. A CSS hit test is a heuristic. A transparent overlay can trigger review and some low-contrast, hidden or visually confusing states may escape detection. A background request cannot stand in for native navigation. The confirmation must be visible on the returned document. Review focus appearance, readable text and assistive technology behavior separately.

The runner accepts a single email value of the form `<trace>@lazynext.invalid`, encoded as a native URL-encoded POST. Return a 200 HTML document with a new visible `<p role="status">Subscribed</p>` after the handler finishes. No live forms, cookies, trackers, redirects, personal data, attachments or payment forms are supported. Keep scripts, styles and images inline or in up to 12 marked assets under `/_lazynext/assets/`. See [the exact allowlist](../../verification/browser.py) for file types and MIME values. The maximum response size is 512 KiB per resource. This narrow adapter intentionally limits what can be tested.

The preview's terminal operation writes a real **test** record into the client-owned inbox. Send `POST /records` with the writer secret via server-side bearer auth. Supply four identifiers and the alias from the **final** mapped test address. The inbox derives a comparison result and discards the extra alias. A legacy four-field write has no address evidence and cannot pass an agency review. The record ID identifies the logical destination record. Reuse that ID for retries of the same record. A genuinely second record must have a different ID.

```json
{"id":"record-42","trace":"0123456789abcdef0123456789abcdef","release":"build-101","destination":"qa-list","savedAlias":"0123456789abcdef0123456789abcdef"}
```

The observer uses a read-only `POST /observations` with exactly two test references. The supplied inbox reads both in one database statement. An independent adapter must return the matching observation policy, both references in order and all attributable test records, including incorrect destinations within this sandbox. Use `complete=false` for any incomplete lookup. Never translate a timeout into zero matches or combine readings across different snapshots. The original single-reference GET remains available for cleanup. See [paired observations](paired-observations.md).

```json
{"policy":"pair/2","traces":["0123456789abcdef0123456789abcdef","fedcba9876543210fedcba9876543210"]}
```

A response showing one missing record would look like this.

```json
{"policy":"pair/2","probes":[
  {"trace":"0123456789abcdef0123456789abcdef","complete":true,"events":[{"id":"record-42","destination":"qa-list","release":"build-101","created":1800000000000,"expires":1800086400000,"mapping":"matched"}]},
  {"trace":"fedcba9876543210fedcba9876543210","complete":true,"events":[]}
]}
```

An isolated destination cannot prove where copies outside its boundary went. Enforce network isolation separately. A source with limited or ambiguous record identity cannot qualify for a pass.

The observer deduplicates identical record notifications and binds the sorted IDs, destinations, releases, exact creation and expiry times and the address check to the trace and policy. The isolated list compares the final alias with the reference for that attempt. It returns only `matched`, `different` or `unverified` for the address check. Only a match can support an approval. Times are in milliseconds since the Unix epoch. A second logical ID counts twice. The control store retains the digest and counts, without supplied customer text, screenshots or raw destination record IDs. The isolated test inbox holds the original opaque IDs for reconciliation. Keep production analytics and browser session capture disabled.

## 5. Operate a single ticket

The commands use an activated Python environment and illustrative identifiers. Each role runs only its step. Keep the client build and the separately approved test controls fixed.

1. In **Release checks**, choose **New check**. Save the source issue, form and control names, maximum runs and evidence retention. Use a pseudonymous ID such as `check-41`. Never insert a real customer's email or a sensitive path. The only supported fields are short IDs and interface labels. The booking, support and inquiry categories refer only to email request forms.
2. Review the pinned scope. Use the current [release plan](release.md) for one to three forms. Enter its digest and the separate delivery owner, stop contact, safety and erasure references. Confirm permissions, privacy clearance, isolation and removal arrangements. These are operator declarations. Check the actual records independently. Authorize one release with a fresh permission reference and 5–1,440 minutes. Leave enough time for two browser checks, the observation window and the separate review. A changed destination, window, reviewer or origin needs a new scope.
3. The browser holder runs `python -m verification browser check-41`. The control service leases one job per workspace and checks each one-time reservation. Do not retry a lost write response. Read the current evidence first.
4. The observer runs `python -m verification receive check-41`. It waits for the approved window and queries both traces. `--no-wait` exits early if the observation window is still open. If the inbox was unavailable, repeat only this read step within the permission window after recovery.
5. The reviewer runs `python -m verification review check-41`. Compare the scope, observations, release, timestamps and digest with the agreed criteria. Independently confirm the issue and relevant adjacent paths, including human assistive-technology checks as appropriate. Save the digest in an authorized separate system.
6. A blocked result includes a repair suggestion. Inspect any preceding effects before recording reconciliation. Attach a draft ID, record all effort and get a fresh release permission after a human approves the change. Do not change the original criteria to obtain a pass.
7. For a verified run check the label, typed text, button and reply visually on this exact version using approved evidence, without submitting again. Confirm this with the independent review sheet or the acceptance flag below. A reviewer records `accept` or `reject`. Use the actual inspected run and revision, the reviewer code and a separate decision reference. A later `reopen` needs the latest accepted revision. A second receipt observation can reopen an accepted issue while the read permission remains valid.

```sh
python -m verification decide check-41 accept --visual-review --run "$REVIEWED_RUN_ID" \
  --reviewer "$REVIEWER_CODE" --reference "$DECISION_ID" --revision "$REVIEWED_REVISION"
```

8. The operator records minutes and other direct costs once per attempted run. Include setup, review, triage, false alarms, fixes, support and failed attempts. These entries document effort and never book revenue. A new run must have a fresh approval and the prior run's cost entry.
9. Export with the dashboard or the operator command. Compare the **current** head from a separate trusted record. New actions create a new digest, including a cost entry. For independent later verification preserve the relevant earlier digest and revision too.

```sh
python -m verification export check-41 --audit .delivery/private.json \
  --report .delivery/handover.html --head "$CURRENT_TRUSTED_HEAD"
python -m verification verify .delivery/private.json --head "$CURRENT_TRUSTED_HEAD" --work
```

Share only an approved, reviewed copy of the report. The private export contains references, test traces and the complete history. The report omits raw traces and credentials, but can still identify the preview and reviewer code. The hash chain detects changed, reordered and missing events relative to an independently saved digest. It cannot authenticate a database administrator who rewrites the whole chain and the reference together.

The private work record links the task and permission to a particular release, destination count, reviewer decision and total observed costs, including failed attempts. A positive record requires the supplied audit reference, current runner, matching evidence, complete costs and acceptance. Use the full release assessment for a decision. A passing record describes only the preview. It cannot start another action or establish a payment, sale, conversion or production result.

Permission references are compared without regard to capitalization. A settled pilot requires a changed release for another attempt. For interruptions, reconcile the original reservation and inspect any receipts before considering further work. A closed or ambiguous action never grants another submission.

### Optional decision page for the reviewer

Run `make reviewer-demo` for the local example. Open the new HTML file under `.delivery/`. Use the page to check the exact labels and counts, choose a response and save a draft JSON file. No data is submitted. A practice file cannot be used for a client. A held, incomplete or expired check offers no acceptance action.

For a real review only the designated reviewer uses the following commands in a separate, authorized environment. Prepare the sheet personally from the trusted service. Keep an independent copy of the returned digest and verify the agreed build with the release owner. A downloaded file alone cannot authenticate a reviewer. Anyone who holds a file can modify its contents.

```sh
python -m verification.reviewer prepare check-41 --out .delivery/reviewer.html
```

Before recording anything, review the draft and independently confirm the decision, reference, reviewer code and evidence digest. Substitute the saved file path and the specific choice `accept`, `reject` or `reopen`. This command **writes a reviewer decision** with the reviewer credential. It checks the current release, digest, revision, role and choice again. A change, including a new cost entry, requires a fresh sheet. If a response is missing, read the current state before any further action.

```sh
python -m verification.reviewer record "$PRIVATE_DRAFT_PATH" \
  --head "$CURRENT_TRUSTED_HEAD" --reviewer "$REVIEWER_CODE" \
  --reference "$DECISION_ID" --confirm "$REVIEWER_CHOICE"
```

Store the page and any downloads privately. Browser downloads may land outside the pilot directory. Remove them when review and retention rules require. Use the text-only review process above if file downloads are unsuitable.

## 6. Review a complete release

Use the [issue and release procedure](release.md) to register the exact set of one to three approved forms. A change to the identity or count of previously observed receipts can reopen a review. Read the original and latest records and reconcile the cause before another test.

### What runner 1.2 checks

Keyboard submissions use 390 and 1280 px only. Flat colors are tested for contrast. The new reply must remain visible for 2.5 seconds. A conflicting message blocks acceptance. Uncertain paint or a problem on the resized 340, 768 or 1440 px document calls for review. A required second answer or consent checkbox is unsupported and the runner stops without a submission. The observation is time limited and uses one browser. Older snapshots remain readable, but cannot qualify for a new acceptance. Reconcile any open jobs before changing runner or service versions.

## 7. Stop, erase and recover

Use the [removal register procedure](closeout.md) to compare control and test list receipts locally. Do this only for a signed scope and an independently authorized removal. Test the process with disposable data using `make closeout-demo`.

- Revoke from the owner board immediately on a scope change, a suspected live effect or withdrawn authority. Also stop the runner and revoke destination access at the client. A reservation already in transit cannot be recalled. Reconcile the original trace and inform the incident owner through the approved process. No automated customer alert is sent.
- Each one-use reservation renews a 90-second browser lease. Stop the runner if its report is lost. After the lease expires, the operator sees an unknown result. If at least one submission was reserved and the original permit still allows observation, the observer can run `python -m verification receive check-41` again. The service waits for the lease plus the agreed receipt window, then reuses the two original traces. The observer reads the test destination and appends only the counts and digests to the control history. It cannot create browser evidence or approve the ticket.
- A partial observation, even with two correct receipts, still requires owner reconciliation. Record effort, investigate any unexpected destination or duplicate, document the result and close the prior authority. Never treat a recovered receipt as a reason to replay the submission automatically. Obtain a fresh permission for a new run. Expired, revoked, closed and never-reserved checks have no interrupted receipt access. If there is no time left for a complete observation, stop and reconcile with the destination owner under separately agreed authority.
- The rolling submission allowance uses anonymous minute buckets over approximately one day. Erasing an issue does not free the allowance. Scope and ticket limits are additional to the daily budget. Set infrastructure limits outside this service too.
- Check all traces in the private history. The inbox owner can erase a test trace with `DELETE /receipts/{trace}`, the erasure credential and a matching `X-Confirm-Trace` header. Verify the result. Revoke the issue and confirm its ID and revision to remove the active control history. Never reuse an erased issue ID or its operation IDs. Maintain a separate client-controlled erasure register without customer payloads so a backup cannot reintroduce deleted records.
- Expired data is excluded from service reads. The provided retention handler removes expired records on the configured sweep. Confirm sweeps and independently reconcile backup, export, logs, monitoring and provider retention. A deleted database row alone cannot erase all copies.
- Restore a backup only into an isolated, disconnected environment with new credentials and no external access. Apply retention and the erasure register first. Compare every revision with the separately stored digest. Revoke restored permissions before opening access. Start new approvals after the incident review. The local recovery drill proves this procedure only for its synthetic cases.

## 8. Decision boundaries

The standalone worker and tagged test-inbox path are implemented and locally exercised. Production access, a real agency stack, delivery through a live CRM, independent security review, a business agreement, collected renewals and accessibility conformance remain outside those checks. The system uses deterministic gates. No language model controls the browser or decides that its own work was accepted.

See [evaluation](evaluation.md) for experimental baselines and [the field guide](field-guide.md) for buyer qualification, compensation, commercial limits and evidence thresholds.
