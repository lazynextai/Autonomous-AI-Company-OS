# Two attempts, one observation

A successful confirmation can hide a lost signup. Two real but incomplete readings can also create a misleading picture. If only the narrow attempt can be checked at 10 am and only the wide one at 10.05 am, the answer remains unknown. [Try the examples](https://lazynext.com/replay).

## What permits review

1. After an authorized test on the same release, the browser reports a stable response at 390 and 1280 px, with display checks at 340, 768 and 1440 px. Only the first two submit anything.
2. After the observation window, the independent observer looks up the two different references in one read. The supplied test list uses one database statement and one cutoff for expiry. It limits results, checks both references and reports incomplete evidence rather than silently truncating it.
3. Each reference must have exactly one matching business record for the approved release and destination. Duplicate notifications for that record count once. One record appearing for both attempts blocks the review. The observer compares identifiers in memory. The controller receives counts, digests and a conflict marker, never raw business IDs.
4. An agency review requires a match between each entered test address and the one chosen for the final subscriber. The test list compares synthetic aliases locally. A missing comparison holds approval. A mismatch blocks it. Creation and expiry times are part of the evidence, even if a changed time remains inside the window.
5. The operator and reviewer still need to check scope, visual quality, cost and permission. The customer decides on handover. An automated result never releases a website.

| Observation | Effect |
| --- | --- |
| Both match and the browser evidence is current | Ready for the designated reviewer |
| Partial read, unavailable service, unsupported adapter or wrong scope | Hold. Recheck the original references only |
| Missing, duplicate, shared, replaced or misrouted record | Block and reconcile with the owner |
| Different evidence after sign-off, including unavailable evidence | Reopen on the next permitted check. An unreadable source alone does not establish loss |
| New version or expired test window | Confirm scope and permission again. Never replay a submission to fix a read |

A later complete observation may resolve an earlier gap before acceptance. It cannot silently replace an earlier identity. A review that has reopened needs human resolution. This is a bounded test. No continuous monitoring, real mailbox delivery, production conversion, compliance determination or proof against a dishonest observer is implied.

## Compatibility

Update the independent inbox, controller, dashboard and private observer together. Keep the old single-trace GET for erasure checks. Agency decisions use the read-only POST to `/observations` with `pair/2` and the existing `journey/1` history. Install [the third migration](../../db/inbox/003_recipient_check.sql) once on the isolated test inbox only, outside open tests. The local fixture and practice path use `pair/1` to teach the count checks. They cannot establish address evidence for an agency. Existing records stay unverified. Do not relabel an earlier reading or mix policies on one run. Old handovers remain historical and cannot provide new release clearance. If data cannot be read, stop and reconcile before any new test. Preserve the earlier receipt log and pin its digest outside the control service. A copied export cannot update itself.

## Reproduce locally

Run `node worker/scripts/receipt-matrix.mjs` with Node 24 from the project root. Two successful invented browser traces are fixed. The program considers six readings per side (unavailable, missing, one record, a different record, duplicate, wrong list) and one shared-record case. This produces 37 possible reading pairs per turn. It walks all reachable sequences through three readings, with and without simulated approval at every eligible turn. A block or reopening stops that path. Every visited decision is counted once for that path and review timing. Identical reads leave state unchanged.

The independent comparison uses only scenario labels, prior visible identities and sign-off timing. It compares each decision with the actual service rules. The expected tally is 3,071 decisions, including 888 after approval. Of the total, 108 were ready or remained accepted, 199 needed more information, 1,900 were blocked and 864 reopened. A narrower counterfactual would reuse the last readable observation through a gap. In 224 decisions this would provide two apparent matches with no other visible fault. These counts describe a deliberately chosen model, with correlated prefixes. They are separate from the [60 browser cases](https://lazynext.com/benchmark) and cannot estimate real-world error rates.

Run `make delivery-test`, `make workspace-test` and `make site-test` to check the adapters, combined workflow and public examples using disposable local records.
