# Lazynext | Signup reviews and private handovers

Lazynext helps web agencies check repaired signup forms on private previews. A team records a request and its fix, checks both the screen and the destination, then asks a separate reviewer to approve that version before handover.

[Find a retry that breaks the repair](https://lazynext.com/retry) · [Try the address mix-up](https://lazynext.com/handover#address-check) · [Try the six-record puzzle](https://lazynext.com/handover) · [Try eight examples](https://lazynext.com/replay) · [Read a handover](https://lazynext.com/sample) · [Prepare a review](https://lazynext.com/pilot) · [Owner workspace](https://dashboard.lazynext.com/workspace)

An approved preview uses a keyboard at two widths. Both attempts must have distinct records in the intended test list during the same observation round. For a supervised agency review, the test address saved by the form must also match the address typed. Uncertainty holds the decision. New contradictory evidence reopens the review. A human still decides whether to accept the work. [Evidence rules and compatibility](docs/delivery/paired-observations.md)

The proposed agency trial costs $450 for two reviews in 30 days. A retest uses one review. Registration, the public waiting list and live payment are closed. No agency or customer information belongs in the examples.

For a separately authorized agency release, the [whole review](docs/delivery/release-set.md) checks two, four or six original records together before relying on approval. The private workspace can compare a saved handover with the current authorized copy without uploading the file. The [owner's study](docs/delivery/field-guide.md) measures whether this saves time against ordinary tests, survives removing one agency and pays for the work.

## Keep the smallest example of a failure

[The signup lab](docs/delivery/order-check.md) finds and replays a short sequence of invented signups. A fix can make a known failure disappear and create another. Check both directions. Save the order for a developer to run offline. The private test list also flags rejected attempts that reuse a record number for a different signup, version or list.

Use `make order-check` with Node 24 to check the sample mapping on all 15,840 serial orders for three forms and at most one retry. `make order-study` compares the designed faults, including a partial repair. `make order-audit` exercises the local storage path on the same orders for a faulty and a repaired selector. Each test starts with invented records. See [scope and limits](docs/delivery/order-check.md).

[Try two signups at once](https://lazynext.com/retry#overlap) or [reopen a saved order](https://lazynext.com/retry#saved-order) on your device. `make overlap-check` compares all 15 pairs of the six example signups with zero, one or two retries. `make overlap-audit` runs the practice form and test list locally with overlapping requests and verifies cleanup.

[The private kit](docs/delivery/study-tools.md) includes shuffled practice reviews with a separate answer sheet, an evidence history and actual cost tracking. Freeze the case list and independent answers separately before comparing tools. Stop on **any** incorrect approval, including a repeat or a lower-priority failure.

## Tools for the owner

[Try a checkout](https://lazynext.com/practice#test-shop) with an invented order. Delay a receipt, repeat it or change the amount and see when access should stop. No card or account is needed.

The [owner guide](docs/workspace/owner-tools.md) covers Company Studio, the practice inbox, creative work, checkout tests, daily reviews and software releases. The owner approves each version before the Mac publisher can change a site.

## One decision at a time

[Practice a whole handover](https://lazynext.com/practice). Describe an invented problem or pick several topics. Compare the expected result with what happened. Try a repair and record a practice review, then change a record. The exercise withdraws that review. Save the summary to read or the exercise file to resume. Only a short list of topics can be carried into a new internal request.

In the [offline result checker](docs/delivery/outcomes.md), compare the agreed scope with a trusted original and check shared spending limits. A single unresolved task holds the whole group. Practice decisions grant no authority.

[Try twelve business examples](https://lazynext.com/outcomes) using invented records. Check a repair, then see what a late duplicate changes. The [owner workspace](https://dashboard.lazynext.com/workspace) recommends a next step from current job information. Every approval stays with a person.

The [offline tools](docs/delivery/outcomes.md) let an owner prepare plans, a separate observer record actions, and a reviewer compare both files. They also support watching an authorized local file, reviewing a batch of results and comparing operating costs and repeat work. The examples do not establish customer use or authorize live checks.

## Prepare for a first agency

The [public planner](https://lazynext.com/pilot) runs on the visitor’s device. Customer access is closed. Use **Prepare for first agency** in the [owner dashboard](https://dashboard.lazynext.com/workspace) to check the scope and save a private worksheet. Choose **Open workspace** for internal examples and earlier handovers. Keep customer details out of the practice installation.

The [workspace guide](docs/workspace/README.md) covers the local rehearsal, independent review, corrections and handover. A real agency would need a [separate approved installation](docs/workspace/first-agency.md). No invitation, message, payment or live test follows from preparing a worksheet.

The Mac background workers leave automatic promotion, processing of prospective buyers and routine emailed summaries off by default. A named mailbox or connected social account does not turn them on. Backup failure alerts use their own controls. These defaults do not change separate owner-initiated actions or existing cloud schedules.

## Test the field choices offline

Run `make mapping-check` with Node 24. The example compares what the form was given with its final test subscriber. A second example deliberately copies the input and must be held. [Use the check on trusted local mapping functions](docs/delivery/preview-adapter.md#test-the-connection-offline) before wiring the private preview. No account or external service is needed. A correct local example grants no approval.

## Start with a disposable agency

The [December founder decisions](docs/delivery/founder-decisions.md) map the research to working software, tests and the evidence still needed. After installing the demo dependencies, use `make founder-kit` to build and check a private, offline guide with a working example, a printable scope, the buyer calculator and an unstarted fieldbook. Use `make enquiry-demo` to rehearse routing changes with invented records. Neither command contacts prospects or creates a live customer connection.

Use Node 24, Python 3.11 or 3.12, Make and a Chromium browser. In a fresh checkout, install only the demo dependencies first.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install 'playwright>=1.66.1,<2'
.venv/bin/python -m playwright install chromium
npm ci --prefix worker
make demo
```

If an appropriate Chrome installation already exists, set `BROWSER_EXE` to its absolute executable path and skip the browser download. The runner also recognizes standard Chrome locations on macOS and Linux. Installations can use the network. The demo itself uses loopback, temporary databases and fresh test credentials. It reads no fleet secrets. Run it from the checkout, without sourcing a company environment file.

1. Check a fresh company schema, switch between two starter profiles, inspect the owner-only settings and restore an interrupted local upgrade. The local company has no active jobs.
2. Reproduce a visible confirmation with two missing test records.
3. Reconcile the original traces. Simulate a repair and obtain new permission to retest at 390 and 1280 pixels. Watch the reply for 2.5 seconds. Inspect the same page at three more widths without extra submissions.
4. Verify the independent receipt counts and record a clearly simulated review. No production changes, campaigns or charges occur.

To keep a local handover, choose new private filenames. The exporter refuses to overwrite prior evidence.

```sh
mkdir -p .delivery
.venv/bin/python -m verification demo --report .delivery/example.html --audit .delivery/example.json
.venv/bin/python -m verification verify .delivery/example.json
```

| Task | Guide |
| --- | --- |
| Trace the founder recommendations and remaining work | [Implementation and limits](docs/delivery/implementation.md) |
| Prepare a supervised pilot | [Operator and reviewer handbook](docs/delivery/README.md) |
| Compare checks and measure costs | [Evaluation and decision rules](docs/delivery/evaluation.md) |
| Confirm removal of test data | [Removal record and local rehearsal](docs/delivery/closeout.md) |
| Review a private installation | [Owner setup and recovery](docs/delivery/owner-setup.md) |
| Review one to three signup forms together | [Issue through two releases](docs/delivery/release.md) |
| Review goals and limits | [Company profiles](templates/README.md) |
| Prepare an approved pilot scope | [Field guide](docs/delivery/field-guide.md) |
| Separate company operations from agency evidence | [System architecture](#system-architecture) |

**Operational boundary.** `make dev` starts the company fleet and can act on configured systems. The live fleet is separate from the pilot. A member login, a stored template, a clean scan and a sandbox checkout each have a limited meaning. None authorizes testing a client site.

## Check the branch locally

Run `make local-test` from a clean checkout after installing the worker, Python test and browser dependencies. This compiles a local Worker bundle in dry-run mode with a disposable configuration, initializes local D1 and KV, and runs the Python suite including authenticated integration and API checks. It rejects a checkout containing a root `.env`. Use `make local-api-test` for only the API and integration checks. Neither target deploys the application. Running `pytest tests/e2e` directly uses its configured network endpoint.

## Live platform

| Open | What to do there |
| --- | --- |
| [Signup reviews](https://lazynext.com) | Try a repair, compare the test evidence and prepare a private checklist. |
| [Owner workspace](https://dashboard.lazynext.com/workspace) | Practice the request, work, independent review, correction and handover with invented information. |
| [Owner product guide](https://dashboard.lazynext.com/products) | Check the current scope, limits and examples. |
| [Owner analytics](https://dashboard.lazynext.com/analytics) | Inspect a small study summary locally. The workbook and handover stay on the device. |
| [Status](https://lazynext.com/status) | See the scope of each availability check. A responding site cannot establish a successful delivery. |

## What counts as evidence

| Observation | Decision |
| --- | --- |
| One page shows a success message | Look for a separately observed test record. |
| One record for each attempt with the expected list and version | Check each final saved test address. An address mix-up can leave every total unchanged. |
| A missing comparison, expired permission or incomplete reading | Keep the decision open. Never submit again simply to obtain a better result. |
| A confirmed wrong address, missing record, duplicate or altered receipt | Hold the handover. Investigate and keep the earlier result. |
| All required records match in one reading | A separate person reviews the evidence. The agency controls its release decision. |

[Compare the rules and their limits](https://lazynext.com/benchmark). A direct address comparison caught the same invented swaps. A separately maintained script and the agency’s existing process are important alternatives. The [field guide](docs/delivery/field-guide.md) describes how to measure rework, total time, independent decisions, actual payments and repeat use.

## Additional tools

The separate [Accessibility Checker](https://checker.lazynext.com) finds potential problems on authorized pages and examples. Its [API guide](https://api.lazynext.com/openapi.json) and [source project](https://github.com/lazynextai/accessibility-checker) cover the scanner and its software libraries. The [writing checker](https://slop.lazynext.com) reviews draft copy. Both are optional. A scan score cannot prove delivery, conformance or customer demand.

## System architecture

The public examples run from [site files](marketing/). A real, separately authorized review connects a [browser and observer](verification/), [version and evidence checks](worker/src/delivery/), [private workspace](docs/workspace/README.md) and [owner dashboard](dashboard/README.md). Keep the practice service, agency records, company systems and test list separate. A real agency needs its [own approved installation](docs/workspace/first-agency.md).

The [company operating reference](docs/company-operations.md) covers internal roles, configuration, service access, maintenance, deployment and backups. Check [current access evidence](docs/connector-readiness.md) before relying on a connection. A configured key can be expired or paused. Keep credentials, customer material and private reports out of the repository.

## Release and recovery

Use the [operating guide](docs/resumption-review.md) and [service boundaries](docs/external-dependencies.md). Keep a verified previous version and test with invented work. Check the released files, private access rules and restoration separately. The [database recovery guide](docs/disaster_recovery.md) and [hourly history guide](ops/history-drive/README.md) cover different records. Keep opt-outs, sign-in protections and backup alerts in place.

## License and provenance

The historical README referred to MIT. This root checkout does not include an accompanying OS license file. Confirm rights with the relevant owners before redistributing the OS or relicensing contributions. The companion checker has separate terms in its own checkout. The copy checker has its own [license](ai-slop-checker/LICENSE), [notice](ai-slop-checker/NOTICE.md) and [attributions](ai-slop-checker/ATTRIBUTIONS.md). Check each component separately.
