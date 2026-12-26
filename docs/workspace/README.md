# From a request to a handover

## Owner preparation

Choose **Prepare for first agency** on the [owner dashboard](https://dashboard.lazynext.com/workspace). Check the outstanding items, try an example and save the worksheet on your device if useful. This page forgets your choices when you leave. The [public planner](https://lazynext.com/pilot) has no contact form. The short planning reference is a description of the selections. It cannot prove permission, verify a person or open a job.

The hosted practice installation uses `WORKSPACE_MODE=prepare`. Choose **Open workspace** to see existing handovers or try **New request → Fill in example**. Use invented details only. Plan tasks for the owner and save a draft. Guest codes, active guest sessions, blank requests, new submissions for outside review and sharing are blocked here. Existing owner records remain available. Use Access to remove any previous guest permissions.

Use the [owner tools guide](owner-tools.md) for Studio projects, the daily review, company exports, checkout tests and publishing one approved version. Studio and the workspace share the on-demand AI limit.

### Find the next decision

To try several subjects together, start in the [practice desk](https://lazynext.com/practice). Choose **View handover** and look for the code beginning with `LAB-`. In the preparation workspace choose **New request**, enter the code and choose **Draft from topics**. Inspect the text before choosing **Save request**. The code carries only the topics. It contains no account, evidence, costs or approvals and cannot open a workspace. A signup on its own keeps the signup rehearsal. Mixed topics use a document with editable owner tasks.

Open **All jobs**. The first card gives one reason and one action. **Show another** changes the selection for this visit. The order uses issues seen on the current saved version, deadlines in UTC, checks that need a fresh look, then open tasks. The board has no background access to other companies or to test lists. Opening a job retrieves its current details. Use **Refresh** to see new work.

**Set aside for 15 min** pauses a routine suggestion in this tab. The job stays in the list. Choose **Bring back now** to restore the suggestions for this company. Due work, known evidence problems and decisions awaiting review or handover stay visible. A new revision, evidence expiry or a new due day can bring the job back earlier. This feature does not schedule a notification.

After applying a suggested plan or draft, **Undo suggestion** restores the previous tasks and assignments or previous draft text. It asks first if you edited the replacement. The undo lasts until you save, use another suggestion or leave. Changing any plan detail clears the approval box. Check the new plan before agreeing again.

**Show me where** takes you to the relevant evidence, plan, task, draft or handover. A separate reviewer can send the work back. Only the intended customer can accept an available handover. During preparation, outside decisions stay closed. If evidence expires on an open page, save your edits and refresh. The server checks again on protected actions.

**Suggested correction** uses the existing signup results. If you choose **Review with AI**, read the proposed text and remove sensitive details before confirming. No suggestion can change an approval. A saved problem requires reconciliation even when a later attempt worked.

Under **Owner tools**, download the [result checker, observer worksheet and monthly planner](../delivery/outcomes.md). Only the owner of the preparation workspace can download the blank tools here. These files contain no workspace records.

## Rehearsing the full workflow

Use the [local checks](#local-checks) with disposable records to exercise all roles. The following describes that example. A [separate, approved agency](first-agency.md) gets one dedicated installation with preview checks and no AI, other company creation or general job types.

1. Open the [owner dashboard](https://dashboard.lazynext.com/workspace) and choose **Open workspace**. Choose a web agency or software company, enter a name and goal, and create the company. These are workspaces under one owner. The internal operating system and its service accounts stay separate.
2. Choose **New request**. Enter a document, support reply, product change or signup practice request. To let the customer write it, open a blank job. The customer describes the outcome and how to check it. Ask for details before planning if the brief is unclear.
3. Open **Access** and create codes as needed. Give each code privately to the intended person. Guests use the dedicated address printed in the code dialog. A code grants one role on one job. Anyone holding that code can take that role. Keep the reviewer independent of the people preparing the work. There is no automatic email, identity check or signature.
4. Agree the scope, due date, tasks and limits. Assign each task to yourself or the worker. The responsibilities are suggestions from the company profile. The owner approves the plan. Record what happened on each task, minutes and direct cost. Reopening a task keeps the earlier time and costs in the total.
5. Save the deliverable, supporting evidence and limits. These three fields will reach the customer. Keep private notes, credentials and personal information out. For a signup job complete the additional check below. Submit the saved version for review.
6. The reviewer refreshes the job, checks the submitted version and gives a reason for approval or changes. The owner then chooses **Share in customer workspace**. The customer can accept, request corrections or save the handover. Sharing here exposes only that version in this job. No messages, billing, external changes or publication follow.
7. To correct work, choose **Reopen work**. This withdraws the available handover and requires fresh review. A previous download cannot be recalled. Use **History** for the owner copy. **Stop job** closes all guest access. Erasure requires a stopped job and its exact reference. Only an empty company can be removed.

Use **Refresh** to see another person's work. If a save is interrupted, check the latest version before repeating it. Save edits in one section before changing another.

## What each person can see

| Person | Access |
| --- | --- |
| Owner | Every company under this installation, plans, full history, costs, access management, AI and owner downloads. Cannot approve as reviewer or accept as customer. |
| Worker | One brief, assigned work, task evidence, remaining limits and team draft. Can submit if assigned a task. |
| Reviewer | Waits until submission. Can inspect the version and evidence, approve or return it. |
| Customer | One request, clarification, scope, due date and progress. Only the currently shared handover exposes the deliverable. Internal task notes, costs and reviewer comments stay private. |

A local rehearsal code works once within 24 hours. An approved agency code works once within 15 minutes and expires sooner if the agreement ends. Replacing or removing a role invalidates its old code or session. A session lasts at most eight hours. Agency guest access stops at the agreed end time even if the session began later. Sign out of both the dashboard and the workspace, especially on shared devices. **Company settings** can close all workspace owner sessions. Revoke guest seats separately. Revocation bars future reads. It cannot remove information already displayed, copied or saved.

## On-demand AI

Only the owner can ask for a plan, a draft or a gap review. Review and edit the text before confirming each request. The approved text, up to 3,600 characters, accompanies fixed instructions to [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/). Remove confidential details. Review the result before using it. The assistant has no tools or decision authority. A suggestion remains unsaved until a person uses it and saves the work.

The installation allows ten attempts across all companies per UTC day, including provider errors after reservation. Only the daily count is recorded by the meter. Manually prepared work remains available when the count is exhausted or the model is off. Usage may count toward the hosting bill. Recorded task limits are independent of provider charges.

## Signup practice

The shared installation uses a private, invented newsletter page and test list. A full guest review can be rehearsed locally. There is no field for a live customer URL.

1. Approve a signup practice plan, set the exact preview version, then choose **Open Release checks**. The link contains only job, check and build references. **Prepare linked proposal** fills a form. Check it before saving. Approve the known practice version for a short period. The default proposal limits the practice to one run and one day of retention.
2. **Copy check reference** in the workspace. On the configured owner's Mac open **Lazynext Practice**, paste the reference and review the prompt. This manual helper uses the installed rehearsal runner and accepts only a practice reference. It cannot change the preview or send a message. It never retries a form automatically.
3. Check the report before accepting a practice decision. The browser submits once at 390 and 1280 pixels and inspects three additional widths without further submissions. A separate observer must find exactly one matching record per submission and no unexpected one. A missing or interrupted result needs investigation in Release checks.
4. Refresh the job. Matching, current evidence and an independent job review are both necessary. The board lists the last job decision. Opening the job checks the evidence again. Changed, expired, revoked or unavailable evidence holds delivery and acceptance. A practice result says nothing about real mail, production or full accessibility.
5. When finished, revoke the check in Release checks. Run the Mac helper with the same reference to clear synthetic receipts. Confirm cleanup there before erasing the separate check. Keep any required history privately first. Removing a workspace job does not remove separate test data.

## Saved files and storage

For an approved agency review, match the saved test address for each attempt as well as the destination and record number. A missing comparison keeps handover on hold. The practice workspace uses invented examples.

Use **Download record** on a shared job. Later, choose **Check a saved copy** on that same job. The browser asks for the currently available handover, compares it byte by byte on your device and leaves your file there. A changed response, a reformat or an edit can all cause a mismatch. Read the current version and ask the reviewer before relying on it. Withdrawal or expiry can prevent comparison. A printed sheet or private owner archive has a different format.

For an authorized agency installation, the [full list check](../delivery/release-set.md) also holds a job when records disappear, repeat, change or cannot be read together. It does not run against any live customer on the preparation site.

**Save private copy** includes internal information, recorded decisions and the submitted versions. **Download record** and print are for the shared handover. These files are readable. Store them in a protected location outside the repository. Open a local copy of [the offline reader](../../workspace/reader.html) and select a downloaded JSON file to check it without uploading it. The reader checks the file checksum and the references of submitted owner versions. It cannot prove who created a file, detect a complete rewrite with recalculated references, restore permissions or determine current approval. Compare a disputed handover against the current job.

The workspace uses a dedicated D1 database. There is no copy to the social, campaign or chat backup archives. Jobs stay until explicitly erased. Service logs, provider recovery windows and independent downloads have separate lifetimes. Review retention and recovery before storing sensitive work. For a recovery exercise, restore into isolated storage, keep external bindings off, clear all access records in the restored copy, verify company and job counts, versions and history, and reconcile newer work before a separately approved cutover. Never replay an old permission, send or acceptance from a restored file.

## Local checks

Use a disposable checkout with Node 24, Python 3.11 or 3.12, pytest, Playwright, Chromium and the locked worker dependencies. Do not load a company environment file.

```sh
npm ci --prefix worker
make workspace-test PY=.venv/bin/python
npm ci --prefix dashboard
make delivery-ui-test PY=.venv/bin/python
```

The local harness uses temporary D1 storage, the actual named service entry points, an isolated substitute for model inference and separate browser contexts. With the relevant Playwright browsers installed, repeat `scripts/check_workspace.py --engine firefox --audit` and `--engine webkit --audit` with `PYTHONPATH=.`. Tests cover expiry, replacement, conflicting writes, private fields, cost limits, review corrections, file integrity, a disconnected controller and pilot isolation. A local result cannot confirm hosted access.

## Deployment and recovery for maintainers

* Pin the active versions, binding names, configuration and rollback targets before deployment. Keep all real identifiers outside git. Use [the example configuration](../../worker/wrangler.workspace.toml.example) with new dedicated `WORK_DB` storage and apply [the workspace schema](../../db/workspace/001_workspace.sql) once to an empty database. Do not apply it to the fleet or the delivery database. The board is intentionally bounded to 30 companies and 500 jobs per owner installation. Each job allows 1–10 tasks, 20 submitted versions and 500 events plus stop. Make a follow-up job if a limit is reached.
* Deploy [the rehearsal controller](../../worker/src/rehearsal-worker.ts) privately with the existing rehearsal-only configuration, role secrets and database. Disable public preview and development hostnames. Check the installed runner's version pin before authorizing new practice. Use the [service binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/rpc/) `RECEIPTS` to `WorkspaceReceipts`. The projection checks release, job, ticket, fixed form, current history, observer, scope and review. It never sends credentials to the browser.
* Deploy [the workspace](../../worker/src/workspace-worker.ts) with the static assets in `workspace/public` and the approved [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/). Set `PRACTICE_BUILD` to the pinned fixture version. Enable `WORKSPACE_AI` only with approval and an AI binding. The [D1 statements](https://developers.cloudflare.com/d1/worker-api/d1-database/) use conditional writes and batched access changes. The workspace has no fleet, mail, publishing or payment binding.
* Build and deploy the dashboard with `WORKSPACE_OWNER` bound only to `WorkspaceOwner`. Check the owner session and same-origin POST gate. Only the owner can request a one-use pass for the next minute. The exchange uses a fixed HTTPS origin and a host-only, secure, HttpOnly, strict same-site session [cookie](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html). Keep these values out of URLs, logs and local storage. Deploy site links after verifying owner entry, unauthorized denial and a synthetic job.
* Follow the [first agency checklist](first-agency.md) before a separate installation. Use [the pilot handbook](../delivery/README.md) and a separate control deployment using [PilotProof](../../worker/src/pilot-proof-worker.ts), isolated storage, operator, browser, reviewer, observer and approved scope. Pin the same `PILOT_COMPANY` on both services, `PILOT_CONTROL_SPACE` on the workspace and the private `PILOT_PROOF` binding. A pilot needs the agreed plan reference, matching release, confirmed readiness and visual review. Never turn the shared rehearsal into a customer service.
* To roll back, keep customer access closed. Restoring a version that predates the enforced hold requires blocking guest operations separately first. Remove the new entry links by restoring compatible marketing and dashboard versions. Restrict access at the workspace host and invalidate workspace sessions before retiring a first deployment. Restore a compatible workspace and controller pair and verify the runner pins. Preserve data for reconciliation. Check the live domains, denial paths and owner login. Never delete a worker or database as a rollback shortcut.
