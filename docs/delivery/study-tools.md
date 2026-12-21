# From practice to independent evidence

A reviewer should be able to answer three questions. What changed? Can someone else reproduce the problem? Does the buyer save enough to pay for the review?

## Work privately

Use a checkout with local dependencies installed, keep files in a private directory and use invented records for practice. For the commands below, run from the project root with the Python environment active. Choose a new output path each time. Keep the source files, both independent references and any permission records separate from public code. Stop before any real study without specific permission for the people, actions, data, retention and environment.

```sh
mkdir -p .delivery
python -m verification.kit --out .delivery/kit
python scripts/check_founder_kit.py .delivery/kit
```

Open `Start.html`. The offline kit includes these exercises.

* **History** follows the first attempt through the repair, independent decision and cleanup. A past acceptance cannot authorize a new check.
* **Retry** runs two invented signups together or one at a time. Reopen a saved order and compare the examples. See [what each step means](order-check.md).
* **First look** presents 12 shuffled pairs of observations made on a disposable preview. Keep the coordinator page separate from the reviewer. Let the reviewer save the first choices, then open that exact file in **Coordinator**. An unavailable list leaves evidence missing. An available list returning zero records after success needs repair. Keep help, interruptions and setup time in a separate note. Repeating a teaching exercise cannot establish a field result.
* **Fieldbook** starts empty. It never contacts a candidate. Keep any study export in private storage. The optional reuse check needs three separately permitted development cases from different agencies, sites and templates. Confirm rights on the current UTC date. The exercise draws only from six fixed topics. No private text, identity or address enters the exercise. Discard superseded copies according to the applicable terms.
* **Price** and **Calculator** explore assumptions. Avoid counting uncollected proposals, test signups or hypothetical subscriptions as revenue.

## Check a historical handover

```sh
python -m verification.history demo --out .delivery/closed-example.html
```

For a separately approved, retained record, preserve the review reference at sign-off and the closing reference at revocation. Supply the complete evidence and the follow-up record in the [cleanup format](closeout.md). Use the actual list of permitted removal receipts. An empty or missing response never establishes removal.

```sh
python -m verification.history build --audit "$AUDIT" --control "$CONTROL" \
  --review-head "$REVIEW" --closing-head "$CLOSED" --follow-up "$FOLLOWUP" \
  --inbox "$RECEIPT_1" "$RECEIPT_2" --out .delivery/history.html
python -m verification.history compare --audit "$AUDIT" --control "$CONTROL" \
  --review-head "$REVIEW" --closing-head "$CLOSED" --follow-up "$FOLLOWUP" \
  --inbox "$RECEIPT_1" "$RECEIPT_2" --copy .delivery/history.html
```

A replayed history identifies later evidence and the versions reviewed. Comparison rebuilds the whole page and checks it byte for byte. Exit code 2 means the inputs or page did not match. Exit code 3 means removal or follow-up questions remain. Even a match cannot verify a person, a private policy or the contents of unrelated storage. Keep the original sources only within the approved period.

## Keep study answers and results separate

Follow the [sampling, safety and scoring rules](evaluation.md). Use fresh data and a separate folder for each study. The coordinator collects anonymous references. A person outside the implementing team keeps dated copies and the original fingerprints. The program can detect differences when the original fingerprints are available. It cannot prove identity, intent or time of collection.

1. **Freeze** the complete register before any labelling or trial. Include exclusions. Keep the first printed reference as `PIN`.
2. **Seal** after the independent people label the cases, before any runs. The register identifies one case in five for a second label. Resolve conflicting answers with a third person. Keep unknowns. Preserve the second printed reference as `ANSWERS`. A later change to a blind label or its reference invalidates the check.
3. **Mask** after all attempts and before decisions. Keep the printed matching reference as `KEY`. Preserve the original folder unchanged. Keep `Coordinator.json`, the register and the answer key private. Inspect the redacted evidence for clues to tool names or previous decisions. A labeler or operator in this comparison cannot review the cards.
4. **Match** the returned sheet to the original cards. A changed observation, missing card or different anonymous reference set prevents a match. A matching sheet cannot authorize work. Keep every disagreement and unresolved case. Check the evidence independently before recording separate decisions.
5. **Report** with both original fingerprints after independent review and follow-up. Preserve earlier observations. Replacing the first outcome with a later success would invalidate the study.

### Review privately without a spreadsheet

With permission, give the independent person a copy of `Review.html` and the corresponding redacted evidence for each random card. Check the copy against the SHA-256 fingerprint in `Read first.txt` through a separate trusted route. Keep the matching key private. If a permission is missing or the evidence reveals the method, stop.

Open the page locally. Check the original evidence for each code and choose an outcome. Use a distinct anonymous reference for each review note. Use **Save private draft** to pause. Reopen the original page and choose **Resume a draft**. No draft is saved automatically. Save downloads in approved private storage and handle copies according to the retention agreement. Return only the **finished sheet** (`Reviewed.csv`) through the approved private route. The page cannot send it.

Alternatively use copies of `Observations.csv` and `Decisions.csv`. Keep the three observation columns unchanged. Fill only `judgement` and `reference`. The finished rows can come back in a different order. Use the same returned file path with `--responses` below. Older sheets with three columns still match only with their own older key. Their output flags that no returned observations were checked. Never treat file checks as proof of what a reviewer actually saw or of who reviewed it.

```sh
python -m verification.study freeze .delivery/plan.json --out .delivery/register.json --packs .delivery/sheets
python -m verification.study seal .delivery/labelled.json --head "$PIN" --out .delivery/answers.json
python -m verification.study mask .delivery/runs.json --head "$PIN" --answers "$ANSWERS" --cards .delivery/cards
python -m verification.study match .delivery/runs.json --head "$PIN" --answers "$ANSWERS" \
  --cards .delivery/cards --key-digest "$KEY" --responses .delivery/Reviewed.csv \
  --reviewer OutsideReviewer --out .delivery/matched.json
python -m verification.study report .delivery/observed.json --head "$PIN" --answers "$ANSWERS" \
  --html .delivery/decision.html --dashboard .delivery/Agency-summary.json
```

A mismatching reference is a stop. Missing references keep the comparison incomplete. Use a current fieldbook or compatible CSV source. Reports for older registers and training exercises cannot earn a new claim. Review the summary in the owner’s Analytics view. Only that small, private summary belongs there. The page reads it in memory on the device.

## Match cost to real work

Track each attempt, including failed setup, missed access, unknown results and retries. Enter hands-on minutes exactly once across setup, maintenance, review, repair, handover and recovery. Use a blended hourly cost including founder labor. Exclude labor from direct cash expenses to avoid counting it twice. Measure elapsed time separately. Give the time to first issue for a blocked attempt. A missing measurement is different from a measured zero. Keep the results of all repeats. A repeat that disagrees with a pass needs investigation.

For each completed month, reconcile all work to receipts after refunds. Include failed sales and unpaid work. Enter sales time and acquisition spending, other founder pay, insurance, fixed expenses, taxes and staff capacity. Keep an independent closing reference. Reconcile every prior recurring buyer including departures. The last complete calendar month determines the monthly check. A missing close leaves earnings unknown. With zero receipts, percentages stay undefined even when a cash loss can be counted.

Look for three accepted and fully paid trials and two actual returns. Record introductions and repeat needs separately. A buyer’s measured benefit is saved time at its own labor rate plus documented avoided expense or resold capacity. Never count the same saving twice. Test the proposed 20% retained buyer value and 81% gross margin on the **same** trial. Check monthly capacity and the 15% operating goal as well. These internal goals do not establish an industry ranking, future earnings or a valuation. Verify the underlying accounts and compare businesses with a similar service mix and period.
