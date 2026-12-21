# Confirm removal of a test

Use `make closeout-demo` for a rehearsal. This creates a new fictional agency on this computer, checks two local test records, revokes the review, exports and checks its history, removes both records, asks the separate reader to check for zero entries, removes the test review and checks the board. Its HTML summary is always marked as practice. It has no destination setting and cannot take a real account key.

## Before collecting any data

Keep the approval, permission to erase, deadline, responsible people and independent record of removals in the client’s protected system. Agree on how to handle legal holds, incidents and backups with the client first. A deletion instruction from the website under test cannot authorize anything. Use invented test references only. Never put real exports or receipts in Git, public reports, the study or a public page checker.

The private test list uses the dedicated [base schema](../../db/inbox/001_inbox.sql) followed by [the retry block](../../db/inbox/002_closed_traces.sql) then [the address comparison](../../db/inbox/003_recipient_check.sql) and [the retry warnings](../../db/inbox/004_retry_conflicts.sql). Apply each missing migration in order before changing an idle **test** service. Existing records receive an unverified status. Never run these files on the main company database. Run the scheduled sweep and check that it works in the approved environment. Do not upgrade during an open test.

## When the owner authorizes removal

1. Stop the browser, writers, retries and queues. Resolve any pending effects. Revoke the issue from the release board. Obtain the new evidence reference independently, then export the revoked review while it is still available. Check its history against that reference. Keep it only until the agreed deadline.
2. Erase warning-only references too. A rejected attempt can have a warning and no row. The erasure transaction counts saved rows in `deleted` and checks both rows and warnings in `remaining`. A successful repeat can delete zero rows. Removing one side of a collision must leave the other side on hold. Use the test list owner's erasure role for **each distinct reserved trace**, including older and interrupted attempts. Use the [inbox procedure](README.md#7-stop-erase-and-recover). Save each small JSON reply in a restricted working folder. The reader should independently check that nothing remains. If the list was unavailable or returned an incomplete result, keep the issue open with the owner.
3. Confirm the exact revoked revision before erasing the active history. Choose **Save deletion record** on the release board immediately afterward. Check access, copies, logs and backups separately. The control record contains a reference to the revoked history and its count. Each list record contains a digest of a random reference and the remaining row count. These are private evidence. Neither contains a customer address or message.
4. Prepare a private JSON file called `follow-up.json`. Enter the references after each separate check. Leave an empty value for missing evidence. Record provider retention and any exceptions separately. Never invent a reference to make a warning go away.

```json
{"access":"","exports":"","logs":"","backups":"","owner":""}
```

5. Compare those files on an approved computer. This command is read-only apart from writing a new HTML summary. It does not contact any service or erase anything.

```sh
python -m verification.closeout check --audit .delivery/revoked.json --head "$REVOKED_HEAD" \
  --control .delivery/control-erasure.json --inbox .delivery/list-*.json \
  --follow-up .delivery/follow-up.json --out .delivery/removal-review.html
```

The checker rejects unmatched references, duplicate submissions of the same receipt, an earlier record, missing attempts and nonzero remaining counts. The record set is incomplete if any check is outstanding. The checker cannot authenticate a document supplied by an operator. Verify the source of each document separately with its owner.

The list blocks the same random test reference for 24 hours after explicit deletion. It stores only a digest and expiry for this purpose. The next cleanup sweep removes expired markers. A repeated deletion during that period cannot extend it. Stop write access first. A new reference, an old restore or a retry after the window can still add a row. Reapply the independent removal register to isolated restores and check counts before reopening access. A sweep or an empty read alone cannot show what remains with a provider. Keep only the agreed minimal receipt and confirm deletion of temporary files separately.

On an idle practice installation without a cleanup timer, expired entries are hidden and may remain stored until the next authorized write. A new proposal sweeps expired control history in that workspace. A new test record sweeps expired test rows and markers in its dedicated inbox. Reads never perform deletion. Explicitly erase each practice test at closeout. Require an independently checked removal process that meets the agreed deadline before using any client workspace.
