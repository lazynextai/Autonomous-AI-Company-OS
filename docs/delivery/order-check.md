# Find a signup order that breaks a repair

[Try the signup lab](https://lazynext.com/retry). Pick **Partial fix**. The original three steps work again, but a double tap now creates an extra row. Pick **Show a new failure**, then **After fix**. Choose **Save this order** for a local regression case.

The file holds only a version, the number of forms and the letters of one order. Keep it with the repair. It never contains account details, site addresses, submissions or a reviewer decision. Anyone can create this file. Its presence cannot prove a check ran.

## Run a saved example

Use Node 24 in the project root. The examples below are local and use invented test accounts.

```sh
node worker/scripts/order-check.mjs order.json
make order-check
make order-study
```

The first command uses the exact downloaded order twice with fresh state. The next checks the built-in subscriber mapping on every order for three forms with zero or one retry. The last runs twelve deliberately faulty examples and compares two versions. Exit status 1 means a held sample. Status 2 means the command did not complete, including an invalid order file. Treat either condition as a hold.

A and B stand for phone and computer widths on form 1. C and D are form 2. E and F are form 3. A repeated letter has exactly the original test address, list, version and test reference. A letter can appear a second time only once across the whole sequence. No order contains simultaneous writes. Every letter uses a fresh input object. A distinct form or width has its own address.

## Check a local copy of your own mapping

Use only trusted, synchronous code in a disconnected test environment. Keep real contacts, credentials, third-party libraries that send telemetry and production handlers out. Do not run code from a downloaded test file. The command accepts data only. To compare two trusted functions, import the library from a local test in the project root.

```js
import { check, localMapping } from './worker/scripts/order-check.mjs';
import { compareVersions } from './marketing/public/order-engine.js';
import { newsletter } from './worker/src/delivery/subscriber.ts';

// Replace the sample selectors with your own offline saving functions.
// Recreate all state inside the factory, once per order.
function earlier() {
  let previous;
  return localMapping(input => {
    const chosen = input.letter === 'A' && previous === 'B' ? 'other-list' : input.destination;
    previous = input.letter;
    return newsletter(input.email, chosen);
  });
}
const current = () => localMapping(input => newsletter(input.email, input.destination));
const delta = compareVersions(earlier, current, 2);
const result = check(current, 2);
console.log({ delta, result });
if (delta.status !== 'clear' || result.status !== 'clear') process.exitCode = 1;
```

For different storage rules pass a factory returning two methods directly.

* `submit(input)` exercises the actual selector and returns the attempted record. Use `recordForInbox(input, finalSubscriber)` from [the subscriber adapter](../../worker/src/delivery/subscriber.ts). The input exposes `letter`, `form`, `width`, `trace`, `email`, `release` and `destination`. Read the selected address, logical number and actual list from the final subscriber. An echo of the desired result can hide a defect.
* `read()` returns `{complete:true, records}` from the entire fresh in-memory destination. Each record contains `trace`, `id`, `release`, `destination` and `mappedEmail`. Set `complete:false` if any row might be missing from that view. A thrown error, missing observation or disagreement needs review.
* Check that changing the final subscriber changes the observation. [The separate mapping check](preview-adapter.md) deliberately makes that change. Nothing here proves an adapter tells the truth.

## What the search establishes

For n distinct signups, the complete order count is n! plus n × (n+1)! / 2. The checker visits 8, 264 and 15,840 full orders for one, two and three forms. After every action it compares the attempted record and the whole saved set with the expected identities. It also evaluates a baseline that checks every saved field only at the end. Each order counts once per version. A hold includes an unavailable reading. The shortest prefix that first triggered a hold is replayed from a fresh start. Ties use alphabetical order. A repeated prefix that disagrees is flagged as unstable.

The [published example results](../../marketing/public/order-results.json) include the orders saved by the partial fix, new failures and failures remaining on both versions. Comparisons repeat each order and leave missing or inconsistent evidence unresolved. Prior and new outcomes can pass the same order for different reasons. Review the actual mapping independently.

### How few checks can we keep for quick feedback?

For each full order the compiler records which of the selected examples it catches. Orders with identical coverage are interchangeable for this objective. Dynamic programming keeps the least costly union for each coverage pattern, first by number of orders, then steps, then alphabetical order. It handles up to 12 trusted examples. It reports unreachable cases separately. The minimum for all twelve three-form examples is three orders.

1. `AABCDEF` exercises an immediate repeat at phone width.
2. `ABBCDEF` exercises an immediate repeat at computer width.
3. `ABCDEBF` puts several other attempts before the repeat.

One retry cannot be in two of these three positions at once. Each is needed for a distinct example in this catalogue. A test outside the catalogue can escape all three. The [independent test](../../worker/test/delivery-orders.test.mjs) demonstrates that risk with a fault requiring `DABD` on two forms. Always use the full check before considering a repair.

## Repeat the integration audit

With the pinned worker packages installed, run `node worker/scripts/retry-audit.mjs 1` for a quick check. Substitute `2` or `3` for larger audits. `make order-audit` selects three. The script creates a disposable local service with no external access. It writes orders using the sample selector, checks the actual saved fields, calls both private observation formats on the affected pair and applies the shared whole-set rule. No remote database or application access is accepted. The three-form run can take several minutes.

Within this injected fault model, a non-adjacent retry tries the wrong list. A final row comparison misses all 10,800 rejected attempts. The updated warning holds those 10,800 and the repaired sample matches on 15,840 orders. Reproduce it with the integration script. The 4,320 newly broken orders in the partial fix come from the separate model.

The audit uses invented records, an emulator and serial actions within each order. It does not establish a production failure rate, list-provider behaviour, email delivery, timing bounds, buyer demand or an advantage over a careful independent implementation. A client run still requires its own permission, preview, evidence and reviewer. See [test list rules](paired-observations.md) and [handover decisions](release-set.md).

## What if two signups overlap?

Open [the timing exercise](https://lazynext.com/retry#overlap). Compare taking turns, working together and the same order after the repair. Save the order. To try it again without a command, choose [Open a saved order](https://lazynext.com/retry#saved-order) on that page or open the same section in the private kit’s `Retry.html`. A file gives the order only. Every built-in example is compared again. The file contains no decision.

```sh
make overlap-check
node worker/scripts/overlap-check.mjs order.json
make overlap-audit
```

The first two commands check local functions. The last uses disposable local copies of the actual practice page and inbox. That exercise sends the same synthetic address three times, checks the paired read, mixes in a conflicting version, list or record number, races a retry with cleanup, then confirms late retries are refused. The timing measurements describe one local machine. No external systems or customer sites are used.

A pair names two distinct signup letters from the six available across three forms. In a timing order, capital letters start requests and lowercase letters finish them. A and B denote the first requests, C and D their respective first retries and E and F their second retries. Each request can finish only after its own start. Each retry starts after its previous attempt has started, even if that attempt is still open. At most two retries occur across both signups.

There are 1,566 orders per pair. Of these, 22 take turns and 1,544 overlap. The 15 pairs of six signups give 23,490 orders per version. The tests compare attempted writes with stored records at each step, including timestamps in the real practice reader where available. A final list can look right after a refused write. A failure at an earlier step still counts.

For a trusted offline selector, reuse the subscriber adapter. Create fresh state for each order. The selector takes an input with `email`, `destination`, `form`, `width` and `repeat` and returns a function to finish the request. Capture the actual final subscriber. Do not substitute the expected input. Replace the examples with separately authorized, isolated code only.

```js
import {connector, compareConnectors, sharedFieldSample, separateFieldsSample}
  from './worker/scripts/overlap-check.mjs';

const report = compareConnectors(connector(sharedFieldSample, 3), connector(separateFieldsSample, 3));
console.log(report);
if (report.status !== 'sample matched') process.exitCode = 1;
```

Each sample has two boundaries per request. It does not cover arbitrary instructions inside a write, every delivery delay or a third simultaneous signup. It cannot certify a website, customer list or release. Record the approved scope and recheck any actual change with the independent reviewer.
