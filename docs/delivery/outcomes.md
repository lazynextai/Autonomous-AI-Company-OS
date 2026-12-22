# Check an outcome before making a decision

A checkout can display a success message while the account shows two charges. A test run can finish while the wrong item changes. Start with the action agreed in advance. Compare it with evidence from the place where the result should appear.

[Try the twelve examples](https://lazynext.com/outcomes). Each example uses invented records. Choose a task, check a repair, then try a later duplicate. The original and the repair have different job and version references.

For a group, [open the practice desk](https://lazynext.com/practice). Topic words select built-in examples. Check the topic list and invented dollar amounts before starting. A partial reading holds the result until completed. A later duplicate, altered record or expiry withdraws a practice review. The review button simulates a person making a choice. It provides no independent approval.

**Save handover** gives you the example results, history and next steps. **Save to resume** creates a small `ln-practice/1` exercise file containing the topic code, invented settings and up to 240 choices. Opening it repeats the exercise locally. It keeps the original wording out of the file and accepts no precomputed verdicts. This file can be edited. Keep the original evidence separately. The `LAB-` topic code can start an owner draft in the [preparation workspace](../workspace/README.md).

## Using the private tools

Open the [owner dashboard](https://dashboard.lazynext.com/workspace), choose **Open workspace** and go to **All jobs**. The preparation owner can download three self-contained files under **Owner tools**. Open each downloaded file in a browser. A local [founder kit](study-tools.md) also includes all three.

1. In **Result checker**, try **Find 12 problems**. Pick **Show another** to move to the next decision. A match only means the supplied record fits the plan.
2. For a separate exercise, use **Prepare a test plan**. Assign numbers to each job, version, item, person or tool, destination and expected value. Use the same numbers for the same things. The independent observer must have a different number from everyone doing the work. Set a time window within the agreed permission. Save the plan before the work begins.
3. In the separate **Observer sheet**, record what actually happened, including mistakes. Use the same numbering convention, check the time in UTC and preserve the original evidence. A complete reading includes failed and unexpected actions. Leave it incomplete when the source cannot establish all the facts. For a later observation, reopen the full readings file before adding anything. Each saved file includes earlier readings.
4. In **Compare two files privately**, choose the plan and the independent readings. A stopped result calls for investigation. An unclear result needs better evidence. A match still needs a human review. Save the summary and the proposed next step separately. Only the latter describes a single selected job.
5. Choose **Recheck a saved report** with the original inputs. The checker recalculates the report at its original time and checks for subsequent expiration. If a source changed, keep the old and new versions. A fingerprint compares copies. It cannot establish who created a file or whether the observer was independent.
6. In **Monthly planner**, choose **Test an idea** to change time, fees, direct costs and capacity. Choose **Review two months** for an invented example, a blank ledger or a previously saved file. Enter paired measurements and include failures, refunds and departures. Save the input file to continue later. The private summary omits account codes.

Files are local. The tools cannot send messages, charge a card, issue a refund, approve a version or connect to a customer system. Downloads are ordinary files. Use protected storage and the agreed removal date. Keep names, contact data, credentials, real transaction identifiers and message text out. Codes may still be sensitive. Keep the separate lookup key protected. A plan or a checkbox here never grants permission.

**The proposed agency offer remains a supervised signup review.** For agency work follow the [full evidence check](release-set.md) and [access rules](../workspace/README.md). The new comparisons cannot grant workspace access, satisfy those release requirements, replace the original worker evidence or reopen sales.

## What each profile checks

Each event has the agreed job context, item, action, actor, destination, value and order. One observer records the sequence. Any unexpected step, repeated step or reused record requires review. The checks below cover the particular claim in each row.

| Task | Evidence required | Example reason to stop |
| --- | --- | --- |
| Website | Button, destination page and visible result on the same site | Wrong page |
| Signup | Submitted test reference, confirmation and saved reference in the agreed list | Different saved address |
| Payment | Same test order value in the shop, processor and ledger in US cents | Second capture |
| Sales lead | Same lead at intake, creation and assignment | Wrong team |
| Store order | Same quantity ordered, reserved and dispatched for the item | Too little inventory reserved |
| Refund | Authorized amount, matching refund and credit, with separate authorization and execution | Smaller credit |
| Test email | Same reference queued, accepted and received by the intended test inbox | No matching arrival |
| Software | Requirement, build and independent verification of the same version | Author checked their own work |
| AI agent | Permission, action on that target, separately observed result and total cost within the limit | Excess cost or wrong effect |
| Workflow | Input, processing and completed output | Early completion |
| Handover | Same version submitted, reviewed and accepted by distinct parties | Different accepted version |
| Company approval | Request, two separate approvals, then release of that same change | One person approved twice |

An observed action cannot be inferred from a model's claim. The reference numbers depend on correct mapping and trustworthy independent sources. The tool has no visibility into omitted actions. It does not test every feature of a website, assess a full financial account, validate delivery to a real inbox or establish legal compliance.

## Check the group before handover

* Keep a separate copy of the plan before work begins. Select it under **Check against a separate original** to check membership, order, limits and expectations. The checker stops on a mismatch. Without this copy it can only assess the plans you supply.
* For a later comparison, the optional original may instead be your earlier private report. This checks the plan and the original readings together. **Recheck a saved report** also lists plan numbers which lost or gained a match after readings were added. A changed or shortened record cannot count as an addition. If the earlier history length is uncertain, keep both copies and review them manually.
* **Compare the records on this device** shows the expected and observed steps, including private references. Keep that screen private. **Only unresolved tasks** filters the list. **Save group handover** always includes all plans, even hidden ones. It leaves out the references and amounts. The group remains on hold if a conflict or an unknown result remains.
* Keep the same job number for repeated observations. Two plans with the same kind of work, item number and version can describe the same action. Resolve that overlap before handover. A job number alone cannot distinguish two actions.
* When planning multiple agent tasks, enter the shared limit in US cents. For example, two tasks costing $5 each exceed an $8 group limit by $2. Repeated readings count once per task. An incomplete or conflicting expense leaves the total uncertain. Changing the plan list clears the shared limit for review. The checker cannot block a charge.

## Watching for a later change

On a browser offering a file picker for repeated reads, choose the plan, then **Choose readings and start watching**. Select only the observer's cumulative readings file. The checker reads it every 15 seconds while the page stays active. It stops if the page becomes hidden, the first permission expires, access fails or history changes. It keeps no background service. An ordinary one-time comparison is available when the file picker is absent.

The review uses the observer's timestamp. Reading an unchanged file again cannot renew it. The observer can append a fresh observation of the same effects. Original events must still be there. A late duplicate can reopen a previous match. Nothing automatically retries the action. Keep each export for independent reconciliation. A closed page, sleeping computer, interruption or missing observer can leave a gap. Check coverage before drawing conclusions.

### File collection for an operator

Use Node 24 in a clean checkout. These commands create invented records, read local files and write only to the specified new folder or file.

```sh
node verification/outcomes/cli.mjs examples ./practice clean
node verification/outcomes/cli.mjs check ./practice/Plan.json ./practice/Readings.json ./practice/Review.json
node verification/outcomes/cli.mjs verify ./practice/Plan.json ./practice/Readings.json ./practice/Review.json
node verification/outcomes/cli.mjs handover ./practice/Plan.json ./practice/Readings.json ./practice/Brief.txt
node verification/outcomes/cli.mjs guard ./practice/Plan.json ./practice/Readings.json ./practice/Review.json ./practice/Checked.txt
node verification/outcomes/cli.mjs follow ./practice/Plan.json ./practice/Readings.json 15
```

The final command stays in the foreground. Stop it with Ctrl+C. It prints a summary when the decision changes. The default interval is 60 seconds. It freezes the starting plan and checks the previous history on every read. Stop the process immediately if permission changes. Within a session, shortening, reordering or rewriting a previous reading stops monitoring. Reopening from scratch requires a separate check against the original copies. A matching summary can describe a failed job. Read its decision before relying on it.

For automatic local collection, use a dedicated directory in place of `Readings.json`. A separate authorized observer supplies one complete reading object per numbered file, starting at `000001.json` and continuing without gaps. Write each file outside that directory then move it into place as a single operation. The collector reads them in number order, ignores no entries and stops on unexpected filenames. No websites or third-party accounts are contacted. The operator must verify that the directory and files are the intended originals.

`check` returns 0 when all entries are ready for human review, 1 for unresolved work, 2 for invalid input or a file error. `verify` returns 0 only for the same summary and unchanged decision, 1 for a mismatch and 2 for a processing error. A saved report is separate from the stream of status lines.

### Exchange details

- `handover` writes all rows as text. `guard` requires a trusted plan or earlier report before writing the text. Both return 0 when ready for review, 1 for unresolved results and 2 for an error. A mismatching original returns 2 and produces no handover. Output files must be new.
- Use `ln-outcomes/2` for a set with a shared agent limit. It adds `agentBudget` in whole US cents from zero to 200,000,000,000 and requires at least one agent task. Version 1 supports individual limits only. Changing the budget requires a new agreement.

- The plan file uses `ln-outcomes/1` with one to 200 numbered plans. The separate observations file uses `ln-observations/1` with up to 5,000 readings and up to 744 per plan. Each input is limited to 4 MiB. The directory uses the same total size limit. Use ordinary UTF-8 JSON, unique literal keys and nonnegative whole numbers.
- Every file and internal entry has the same scope, either `example` or `private-test`. Examples cannot be mixed into a private batch. A scope label alone never proves authenticity.
- A plan includes `id`, `subject`, `build`, `kind`, `observer`, `from`, `until`, `maxAge` and `steps`. Use UTC seconds and keep clocks synchronized. The end is exclusive. Permission is limited to 31 days and a reading lasts at most a day. A version change needs a new plan and job number.
- A reading includes its job ID, build, kind, observer, time, completeness and up to 32 ordered events. Each event includes its subject, step, actor, target, value, timestamp, original record reference and result. Record failed attempts too. Never substitute planned values for a missing observation.
- The [profiles and validation rules](../../verification/outcomes/check.mjs), [batch checks](../../verification/outcomes/pack.mjs) and [sample generator](../../verification/outcomes/examples.mjs) define the format. `examples` accepts `problem`, `clean`, `partial`, `later`, `changed` or `stale`.
- A later observation can add to a previous partial reading. It cannot undo a documented contradiction. Failed attempts remain visible. An approved repair, if any, is a different version.

## Commercial decisions

The planner models authorized monitoring, evidence collection, monthly reports, release reviews, agency portfolios, AI work checks and company approvals. Every workload and price starts as an assumption. Confirm real willingness to pay and actual costs separately.

- Delivery costs include time at the entered rate plus direct expenses. Only whole accounts that fit the available hours contribute to estimated fees. The target fee covers delivery at the requested margin. The total subtracts overhead once. Taxes, acquisition and other unrecorded costs can change profitability.
- Use one row per coded account per month. Select the main service if an account bought more than one, then combine all its amounts and comparable work. A repeat buyer has accepted work and positive payment after refunds in both months. Retention uses the previous month's count as its denominator. Without previous buyers it is unavailable.
- Count avoided wrong approvals only when the previous approach approved a known bad case that the new approach blocked. Count new mistakes separately. Any incorrect approval in either reviewed month calls for investigation. Keep repair time inside total working time. A fall in complaint counts is an observation. It cannot prove causation.
- The net amount per account subtracts refunds and its own delivery costs. The monthly total also subtracts shared overhead. A practice ledger stays marked as practice through edits and export. The worksheet cannot audit whether supplied figures are complete or represent genuine sales.

## Reproduce the checks

Run `make outcome-test PY=python3` after installing the project and its local browser dependencies. The suite checks all profiles, a bounded set of ordering and evidence changes, the observer worksheet, file comparison, expiration, duplicate handling, privacy and monthly accounting. The browser test simulates the operating system file chooser to exercise the watch logic. These exercises make no claims about accuracy on unseen customer records.

After editing the templates, run `python3 -m verification.outcome_tools` and `node marketing/src/render.mjs` to refresh the offline downloads and public examples. The workspace only serves the blank downloads to the preparation owner. Source files in the repository contain invented examples and general rules.
