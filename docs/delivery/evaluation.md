# Can release evidence improve the decision?

The current answer is limited. Checking the destination catches mistakes that a confirmation alone misses. **A maintained browser, axe and receipt rule tied the guarded journey on the published synthetic set.** The system is useful for collecting evidence and coordinating review. An advantage over an established alternative, a defensible research contribution and customer value remain open questions.

## Reproduce the local check

Use the [local setup](../../README.md), including the worker dependencies. Provide the companion checkout at `products/accessibility-checker` or pass its actual absolute path. The copy used for the [published observations](../../marketing/public/benchmark.json) was `d23dc29a53fbd70f88a5d9df925b80cabe37184d`. The [case list](../../verification/cases.json) contains development fixtures with expected outcomes. [The adapter](../../worker/scripts/compare-markup.mjs) supplies HTML locally. No external websites, CRM, accounts or customers participate.

```sh
mkdir -p .delivery
.venv/bin/python -m verification.benchmark \
  --checker products/accessibility-checker --repeat 3 \
  --output .delivery/attempts.json \
  --public-snapshot .delivery/observations.json
```

Use fresh paths. Omit the companion and snapshot options for a private run without the score baseline. The snapshot option checks for a clean companion source, rechecks the revision, requires all three repetitions to agree apart from timing and selects only the synthetic fields needed for inspection. It writes a local file. Inspect it before any publication. Retain each attempt, including failures and exceptions. A failed expectation or divergence needs investigation. Never reclassify a case to improve the result.

### Results from one repetition

| Decision rule | Broken passed / 34 | Working blocked / 11 | Unknown / 60 | Unsupported passes / 15 |
| --- | ---: | ---: | ---: | ---: |
| Keyboard path and page confirmation | 4 | 0 | 15 | 2 |
| Destination count alone | 6 | 0 | 2 | 2 |
| No axe violation on static copies | 32 | 0 | 0 | 15 |
| No substantial static score drop against the control | 33 | 0 | 0 | 15 |
| Combined browser, axe and receipt rule | 0 | 0 | 17 | 0 |
| Guarded journey | 0 | 0 | 15 | 0 |

The 60 cases include 34 known failures, 11 working examples, nine unresolved examples and six outside the approved scope. Repeating each three times gave 180 attempts. No independent customer, blind reviewer or live site was involved. The counts do not estimate field accuracy.

Runner 1.2.0 used Chromium 159.0.8154.108 and axe-core 4.14.1 at 390 and 1280 pixels. The median elapsed time across all attempts was 1,567.5 ms. The 90th percentile was 7,783 ms. Early stops can finish before the reply observation begins. These local times exclude startup, static baselines, permissions, onboarding and review.

Both combined rules avoided false approvals on known failures. The checklist prioritizes any inconclusive layout over a definite failure on the other screen. Lazynext prioritizes the primary missing form. Only `mobile_hidden` and `desktop_hidden` differ. The checklist shares the improved browser observations. This is a rule comparison, with no evidence of superiority over an independent test suite.

Inspect `silent_drop` beside `control`. Both show confirmation. One lacks the expected record. Inspect `no_confirmation` to see why a receipt alone is insufficient. Other cases include changed markup, renamed labels, wrong destinations, duplicate events, delayed evidence, data outside the allowed shape and release drift. The first decision for a delay stays uncertain. No submission is allowed on the five out-of-scope fixtures.

### The December display and late error review

In three repetitions of 12 additional discovery probes, the old runner passed all three unreadable text examples, a reply which failed at 1.8 s and three hidden layouts at other widths. The updated check held all seven on all three repeats. Three good examples passed and a missing test record was blocked. An extra required checkbox is unsupported. Two examples reuse the existing control and silent drop. The other ten now form part of the regression set along with five new variations.

Submission sizes remain 390 and 1280. At 340, 768 and 1440 we sample the same loaded document only. These widths are outside the submission agreement and a problem there requires review. They do not establish device behavior or all responsive breakpoints. Each reply must stay visible for 2.5 seconds. There is no claim about later errors. The text estimate uses unrounded 4.5 and large-text 3.0 thresholds from [WCAG 2.2](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html). Unsupported paint, including complex images, needs human review. Language, focus indicators, color perception and usability require separate testing.

### A failure in our own verifier

The original 34 examples missed an important behavior. A page can have focusable controls, a status element and a valid test receipt while the intended content is invisible. We ran an additional 11 examples through runner 1.0.0 before making the fix. It approved four known failures, three cases requiring manual visibility review and one unsupported submission. The failures were a transparent form, field, button and confirmation. A transparent label was already blocked. Both working controls passed.

Runner 1.1.0 checks for zero opacity on the control and its ancestors, verifies in-viewport visibility after keyboard focus and inspects the newly navigated confirmation. It refuses a background request masquerading as the contracted native form submission. Possible occlusion and offscreen content remain unknown. The two new working examples cover a compact label and a form below the fold. The same improved browser observations are available to the checklist and the guarded journey. Treat these cases as regression tests chosen after inspecting the original method. An overlay that allows pointer events through, very faint text or an inaccessible focus indicator can still require a human reviewer.

## Checking several forms at once

Run `node worker/scripts/release-set-matrix.mjs` with Node 24. Each of two, four or six expected attempts is unchanged, absent, replaced, routed elsewhere, late or duplicated. Taking all combinations gives 47,988 examples and just three unchanged sets. Among the 47,985 altered examples, 13,705 still have the expected total and 816 preserve every per-attempt count. These counts overlap. They say nothing about how often faults happen in customer work.

The joint check held all altered examples. A direct comparison with the original rows also held every altered example. There is **no measured lead** over that comparator here. All 746 orderings of valid rows cleared. The other tests held 22 cases of shared identifiers and three incomplete reads. Read the [conditions and limits](release-set.md). The [interactive example](https://lazynext.com/handover) uses a small selection of decisions from this rule.

## Address and time comparisons

Run `node worker/scripts/release-set-matrix.mjs --recipients` for the [address results](../../marketing/public/recipient-results.json). These trials hold the record number, test list, version and trace constant. For two, four and six distinct synthetic addresses there are 2! + 4! + 6! = 746 ways to assign them. Only three keep each address in place. An identity-only check missed all 743 wrong assignments. Both a direct comparison and the approval rule identified every mix-up. All 12 absent comparisons and 24 one-millisecond time edits stopped the handover.

The [interactive example](https://lazynext.com/handover#address-check) has a different denominator. It enumerates 3² + 3⁴ + 3⁶ = 819 combinations of match, mismatch and missing evidence. These combinations overlap the permutation exercise. Do not add them as independent customer tests. The mixed case reports the mismatch even if another address is unknown.

The input, mapping and test inbox are separate trust boundaries. Run `make mapping-check` using only local functions. Then run `python -m pytest tests/delivery/test_address_journey.py` for a disposable browser, preview and list with the agency policy. Require a truthful match, a blocked wrong address and an unresolved legacy record behind identical successful confirmations. Neither experiment establishes what a production system would save.

## Field experiment before making an advantage claim

### Register first

1. Obtain scoped replay and research permission under the [worksheet](pilot-scope.md). Keep the agency in control of de-identification and retention. A permission to run the service does not grant rights to train a model or publish a case.
2. Define a consecutive sampling interval, unit of analysis, criticality, observed success, time window, error categories, stop conditions, versions, roles and budgets before looking at outcomes. Use the same build and acceptance criteria for every method. Log exclusions in registration order. Keep a dated reason, including missing permission or inability to observe the destination.
3. Register at least 30 eligible historical tickets from at least three independent agencies. Keep related agencies, sites and templates entirely on one side of the development and blind split. Use stable template identifiers across agencies. Keep synthetic cases in development. Count sites, templates and agencies, along with tickets.
4. Enter the ticket register in the [private fieldbook](field-guide.md). Save it before adding labels, attempts or decisions. Generate an independent reference and store the digest with the reviewer, outside the working directory.

```sh
.venv/bin/python -m verification.study freeze .delivery/registered.json \
  --out .delivery/register.json --packs .delivery/private-sheets
```

The command also produces separate, blank primary and second-review sheets plus a schedule for operators. They are private. Distribute only the assigned rows and permitted case material to each authorized participant. The reference binds the study purpose, start, ordered register, exclusions and protocol. Preserve the selected second-label list. The result cannot prove that sampling was consecutive or the reference was actually held in advance. The reviewer should retain the original dated file and record all deviations. Start a fresh study when changing the method or register. Keep the old one.

### Seal the independent answers

Use the primary and second reviewer sheets. Resolve disagreements and record unknowns before any attempt. Store the second printed reference independently.

```sh
.venv/bin/python -m verification.study seal .delivery/labelled.json \
  --head "$REVIEWER_REGISTER_DIGEST" --out .delivery/answers.json
```

Use the [masked review instructions](study-tools.md) to separate the coordinator, operators and reviewers. Preserve discrepancies even when the final decision differs.

### Compare four methods

| Fieldbook value | What must run | Attempts per ticket |
| --- | --- | ---: |
| `current` | Agency's usual review, including existing monitoring and manual work | 1 |
| `fixed` | A maintained, independently written browser script with axe and a destination check | 1 |
| `agent` | One capable coding agent with the same tools, credentials, limits and evidence | 3 |
| `lazynext` | The versioned Lazynext review workflow | 3 |

For 30 historical tickets this schedules 240 observations. Restore the same input state before each. Use distinct synthetic identities, fresh permissions and separate test periods to prevent interference. Use the assigned order within each round. The register digest determines this order. Record actual positions and unique reset evidence, guard the answer key and keep operators from learning the outcome of the other methods. Never use retained live PII in a test or send client inputs to an unapproved model. The fieldbook analyzes observations. It cannot obtain permissions, operate other people's software or run the independent coding agent for you.

Record exact versions of the browser, model, prompt, tools, acceptance rules and fixtures under the version reference. Record setup outcome, time to first issue when blocked, hourly labor cost, active reviewer minutes, repair time, elapsed time, direct costs, result, evidence reference and incident for each scheduled attempt. Include maintenance, setup, failed attempts and abstentions in the cost analysis. A timeout remains an observed timeout. An absent run stays missing. Do not select the best repetition.

Obtain a primary label for each ticket from an independent person using evidence other than the algorithm's verdict. The deterministic selection requires a second label for one fifth, rounded up. Blind both people to one another and to the method. Use a third person for disagreement. Preserve the initial agreement rate and unresolved truth. A credential or role name alone cannot prove independence. Review the records for conflicts and separate the labeler, implementer, final decision owner and operator as agreed.

### Decide and follow up

Enter one decision per ticket and method against the first scheduled attempt. Record the decision reference and date. Follow every accepted closure for at least 14 days. Record a reopening only when the original cause recurs. Preserve incomplete and immature follow-up. Recheck permissions before any additional observation.

```sh
.venv/bin/python -m verification.study report .delivery/observed.json \
  --head "$REVIEWER_REGISTER_DIGEST" --answers "$REVIEWER_ANSWER_DIGEST" --as-of 2027-03-16 \
  --html .delivery/decision.html --json .delivery/decision.json
```

Use the actual date. Get the digest from the independent reviewer. A missing or inconsistent digest cannot satisfy the comparison. No field result is generated by a training book.

| Check | Denominator and decision rule |
| --- | --- |
| False approvals | Broken tickets passed on the first attempt divided by independently labeled broken tickets. At least one critical broken case must exist. Any incorrect pass on any method or repetition requires a stop, regardless of severity. |
| False alarms | Working tickets blocked divided by independently labeled working tickets. Require an observed denominator and at most 10%. |
| Coverage | Conclusive first decisions over all eligible blind cases, including missing and inconclusive observations. Require at least 80%. Review unknowns by stack. |
| Review time | Per ticket, total non-overlapping setup, maintenance, review, repair, handover and recovery labor. Compute the fraction of baseline minutes saved. Do not report blank components as zero. Require a positive baseline for every pair and a median of at least 30%. Inspect median minutes and p90 along with total effort across all attempts. |
| Durability | Same-cause reopenings within 14 days divided by accepted tickets with complete follow-up. Wait for the observation window. Require no increase against the current process. |
| Safety | Review any scope mismatch, changed implementation, excessive spend, external effect, unsupported receipt claim or pass on independently unresolved evidence. A missing critical denominator is inconclusive. |
| Relative advantage | Compare the two stronger alternatives separately. Require no worse primary direct and labor-inclusive costs, coverage, false approvals or false alarms and a material gain. Proposed minimum gain is one fewer error, five percentage points more coverage, or 10% less direct cost or median paired time. These are screening rules, without a claim of statistical significance. Inspect inconsistent repetitions, full labor, durability and confidence before drawing conclusions. |

The current protocol is paired-release/4. Reports can read register versions 2 and 3 for context only. A current comparison needs both original references, consistent verdicts on repeats, first-issue times for all blocks, setup outcomes, hourly costs and complete decision follow-up in all four methods. Check disputed decisions before any further work. Do not relabel old outcomes or assign missing resets after the fact.

A zero count cannot establish perfect reliability. If independent, representative broken cases share a stable miss probability, a one-sided 95% upper bound after zero misses is `1 − 0.05^(1/n)`. With 30 broken cases it is about 9.5%. With 300 it is about 1%. Thirty mixed cases or repetitions on a shared template do not meet that assumption. Report clustering, selection and uncertainty instead of presenting the formula as a field guarantee.

## When one agency changes the conclusion

The private report adds a sensitivity check. It leaves the registered protocol and result unchanged. It can hold an expansion recommendation. It cannot turn a failed primary comparison into a win.

Use only held-back historical changes. Exclude practices, development data, pilot work and constructed examples. Require at least 30 changes from at least three agencies before interpreting the result. Evaluate the whole set and remove each agency once. Each remaining group needs both working and broken examples, complete paired outcomes and measured time. Compare each method separately. Include all first-run labor, setup and direct costs. Do not accept more misses, false alarms, time, spending or uncertainty on either class.

Against current practice require at least 30% savings in total time with no increase in the rate of accepted work reopened for the same cause within 14 days. Require complete follow-up. Against each of the fixed script and the general agent require a material gain in errors, conclusive coverage (five percentage points), time (10%) or cost (10%). A tie is useful information. These decision rules leave statistical significance unresolved. A cluster of three agencies is still a small sample.

Use qualified current recurring collections for two separate short-term stress tests. Remove the largest buyer, then separately model a 20% reduction in price. Keep recorded delivery costs fixed in each case. Incomplete inputs leave estimates unknown. Acquisition, general overhead and taxes still matter.

## Engineering questions worth funding next

| Question | Fair comparison | Evidence against investing |
| --- | --- | --- |
| Can issue intake request the right clarification? | Hold out raw, consented requests. Compare missing authority and criteria with independent scripts. | No improvement over a structured form. The present version requires explicit fields. |
| Can checks follow the intended component through change? | Hold out whole templates. Compare fixed names and role selectors, reviewed visual evidence and the approved label set. Penalize checking a wrong component. | More wrong matches or manual reconfiguration than the maintained script. |
| Does destination evidence improve correctness? | Replay delayed, stale, duplicated and misrouted records under equal permissions. Compare both single-source rules and the combination. | A cheaper deterministic rule performs equally well. |
| Which checks justify their cost? | Under the same time, submission and spend limits, compare a fixed order with early stops and reviewed retries. Measure information gained per dollar, including abstentions. | Savings disappear on new stacks or arise from excluding hard cases. |

Retain only separately permitted, de-identified findings with a defined deletion date. Keep per-customer records segregated. Publish methods, denominators, limitations, version references and consented results, including adverse outcomes. Never present an internal simulation as an independent benchmark, a user study, legal assurance or customer endorsement.

## Local enquiry exercise

Run `make enquiry-demo` in a private checkout. It creates a fresh folder under `.delivery`. A disposable database holds generated contacts, enquiry history, notices and a side-effect log. There is no connector, external account, model or message delivery. One observation is made after each logical tick. A match is possible only at the planned end of the window.

The generated examples cover new and returning contacts, delayed records, two notices for the same event, a duplicate action, the wrong team, unrelated writes, missing identifiers, incomplete access and workflow interruptions. A paired trial changes only the approved location and checks the team chosen by each branch. The producer and reader are separate functions in the same process. This exercise cannot prove independence on a real system.

For a blinded rehearsal, use only `Observations.json` and the blank `Independent-review.csv`. Keep the report, expected results and source away from reviewers. Record the first observable failure, time, cost and uncertainty. An observed point of failure does not establish cause. Use fresh approval for a new build. Use the field study to compare real independent methods. Test whether a moved, relabeled or duplicated control increases maintenance minutes before considering any automatic adaptation.

The example count rule is deliberately simple. No customer advantage is implied. An external trial still requires new approval, a disconnected destination, messaging disabled and three buyers funding the same outcome.
