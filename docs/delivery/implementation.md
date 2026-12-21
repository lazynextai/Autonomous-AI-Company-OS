# What changed in Lazynext

**21 December 2026 · Current product.** One request connects the work, review and handover. [Try an address mix-up](https://lazynext.com/handover#address-check) where every record number is correct. Compare the [six-record example](https://lazynext.com/handover) and [joint record check](release-set.md). The shared workspace is for owner preparation. A real review requires a separate installation and written permission. The [current decisions](founder-decisions.md) distinguish test results, buyer evidence and open questions. The earlier assessment below records the origin of the work. Use the current procedures and dependencies linked from the [project guide](../../README.md).

For current signup evidence and compatibility, see [paired observations](paired-observations.md). For the offline founder kit and buyer decisions, see the [founder guide](founder-decisions.md). The dated inventory below describes the earlier release.

**16 December 2026 · Local implementation and verification.** The first product under test is supervised evidence for web agencies. One authorized native email form should work with a keyboard at two widths and deliver exactly one synthetic record per submission to its intended test inbox. A decision applies to the agreed preview. The agency controls acceptance and deployment.

The current business decision is **run discovery**. No external agency took part in the synthetic checks. No automatic production access, new hosted accounts, outreach, collection, product distribution, operating uptime, technical novelty or company valuation follows from a test result.

## Walk through it

1. Use the [quick start](../../README.md#start-with-a-disposable-agency). Run `make demo` to check fresh company setup and a single ticket from delivery failure to a simulated review.
2. Run `make preview-demo`. The two acknowledgements are visually identical at each width. An independent reader distinguishes the wrong destination from the intended one. Inspect the [private adapter](preview-adapter.md).
3. Run `make release-demo`. Read the [two release decisions](release.md). On the first build a regression check catches a dropped record. On the second, all three paths clear simulated review. The release owner still decides whether to ship.
4. Run `make reviewer-demo` for a separate example. The reader can practice a decision in a browser. Saving a draft never records a choice. The [reviewer procedure](README.md#optional-decision-page-for-the-reviewer) checks a separately held digest and requires the reviewer credential.
5. Read the [evaluation](evaluation.md). Compare with a maintained checklist on the same data. Use the [field guide](field-guide.md) to register actual observations, including negative results.

## Recommendation coverage

The page numbers refer to the founder assessment of 16 December. The right column lists work that still needs external evidence or a separate operational decision.

| Pages and objective | Implemented in these branches | Evidence or action still required |
| --- | --- | --- |
| 3–5, 32 · One credible public offer | The marketing home, example, pilot request, technical overview, limits, pricing and privacy pages describe a supervised service. The form prepares an optional email draft locally. It does not register a customer. | Review brand, proposed price, support obligations and terms before publication. Verify real processing and service availability in each deployed environment. |
| 5–7 · Distinguish interest from orders | Interest routes avoid campaign enrollment. Sandbox checkout stays separate from commercial evidence. Billing and operating views distinguish test events, operational records and known collections. The public status page reports scoped HTTP responses and unknowns. | Separate consent for any communication. Verify company contracting and collection eligibility before a paid engagement. No personal ID workflow is assumed. |
| 6–7, 28 · Existing free tools | Accessibility reports distinguish observations, heuristics and manual work. The copy checker compares two drafts with optional team rules and a local CI command. Relevant examples invite a voluntary review. A separate study counts consented organizations, repeated changes, CI use and requests for shared policy. | Observe unrelated users returning with real work. Do not infer this from package downloads, scans, test jobs, visits or email opens. |
| 8–10, 18 · Stop false completion | Shared outcome rules in `core/operations/outcome_rules.json` guide Python and Worker triage. Writer evidence, repeated deterministic failures and tasks needing review have explicit handling. Mission, ledger and dashboard distinguish execution from acceptance. | Verify each real delivery independently. Language rules are fallible and grant no operational permission. Measure results after a supervised rollout. |
| 11–17 · Sell an inspectable outcome | The [issue template](issue-template.md), `verification/intake.py`, runner, observer, reviewer sheet and handover connect a source ticket, agreed controls, release, evidence, repair reference, version change and decision. The preview handler records actual test events in a separate inbox. | Observe the agency's current tools and time. The issue transfer is a private Markdown export. The site owner implements and approves any real patch. No tracker or production write occurs. |
| 17–19 · Separate authority and state | Four control roles, three inbox roles, owner dashboard, dedicated databases, fixed scope, one-time reservations, leased work, re-observation, revocation, erasure, hash-linked audit and a separate reference digest. Conflicting receipts can reopen an accepted check. | Provision a private instance per agency. Verify role holders, egress, isolation, access logs, retention, recovery and incident ownership on real infrastructure. Bearers and hashes alone cannot verify people or protect against a compromised administrator. |
| 18–19 · Operate within limits | Time, page assets, submission shapes, concurrent browser claims, run counts, retries and direct costs have explicit limits or reconciliation. A browser interruption, disconnected restore, missed cleanup, two workspaces and local traffic bursts are exercised. No inference is needed on the submission path. The connector catalogue distinguishes read-check code from actual installation and delivery. | The browser is customer-run and manually invoked. There is no always-on runner, funded monitoring plan or hosted throughput guarantee. Measure queue delay, missed work, support time, alarms and vendor spend before changing that. |
| 20–22 · Test technical advantage | Controlled intake asks for missing fields. The runner uses approved alternative labels, form identity, native navigation, keyboard behavior and control fingerprints. It refuses ambiguous matches. The [comparison](evaluation.md) includes shared baselines, uncertainty, repeated failures and a publication filter. | Hold out entire organizations and templates, freeze consented historical tickets, recruit independent reviewers and compare current practice, maintained scripts and a coding agent at equal budget. These fixtures cannot establish novelty or superiority. |
| 23 · Use accurate evidence | A report describes a particular state and records unknowns. The free checker carries test scope and a nullable conformance result. The [pilot worksheet](pilot-scope.md) covers data handling, stop conditions, human testing, evidence and deletion. Source rights are separated in the root README. | Engage people with relevant disabilities and specialist reviewers. Resolve ownership, permissions, accessibility scope and contracting with appropriate advisers. The OS root license still needs an owner decision. |
| 24–28 · Test economics | `verification/study/business.py` models buyer value, time and support budgets, acquisition, payback, retention, margin, capacity assumptions, alternative pricing and target revenue scenarios. The records separate unpaid decisions, paid work, refunds, unsuccessful effort and unrelated ventures. | Collect verified company payments and measured costs, including founder labor and failures. A hypothetical multiple or target account count cannot predict a valuation. |
| 29–32 · Prepare fieldwork | A private fieldbook, ten controlled data tables, import and export, scope, interview guide, pre-registration, blinded comparison rules, cost reporting, dated checkpoints and draft case format. The founder kit includes a separate list of 100 public service pages and questions, without personal contacts. | Qualify candidates, secure permission, conduct the discussions and independently substantiate every observation. The directory is a research starting point. It is neither consent nor a list of customers. |
| 33–37 · Preserve the company OS | One authoritative active profile, rollback and version checks. Starter profiles default to no scheduled work or connector grants. [Owner setup](owner-setup.md) includes an isolated Worker, migration interruption, resume, restore and a local demo. Alternative studies cover ten technical owners and separate product economics. | Confirm every effective setting and provider limit in a fresh hosted instance. Compare unaided onboarding, repeat use, quality and economics before selling general OS access. Expand only after repeatable paid use. |

## Integration notes

The OS and Accessibility Checker use separate Git repositories. The OS branch starts at `fb69ead`. Its local companion is based on `4a0b5dc` and includes `35c8d53` and `b3f1343`. The matching companion revision for that earlier comparison was `b3f13434844070e05f6af6abf9ef00a23198ce73`. Both branches are named `codex/verified-agency-delivery`. The OS checkout alone does not carry the companion repository.

- For both checker suites, supply that clean checkout at `products/accessibility-checker`. The comparison command also accepts an explicit `--checker` path. The copy checker lives inside the OS repository.
- **API migration** — `section508.conforms` is now `null` even when reading older reports. Use `section508.assessment` for automated findings. Account for a nullable Go pointer and historical clients that used booleans. CSV keeps its old columns by default. Request `?evidence=1` for the additional classification column. Review consumers and release compatibility before publishing any package.
- The dashboard requires a separate service binding and owner-only access. Pilot databases use dedicated schemas in `db/delivery` and `db/inbox`. The optional owner installation uses `db/company`. Do not apply those schemas to a live fleet database. The inactive configuration examples contain no production bindings.
- No customer is provisioned by selecting a profile or using the planning checklist. Existing running agents, secrets, payment routes and marketing pages stay as they were until separately integrated and deployed.

## Local checks before release planning

Use an isolated checkout without a production environment file. The full [operator handbook](README.md) lists prerequisites and the purpose of each check. The owner tests use fresh, local credentials. The simulated studies must remain separate from any future fieldwork.

```sh
make local-test
(cd worker && ./node_modules/.bin/tsc --noEmit && node --test)
(cd dashboard && node --test && npm run lint)
make delivery-ui-test
make site-test study-test companion-test
make demo delivery-drill delivery-interruption
make preview-demo release-demo reviewer-demo
```

The review of the production environment, actual publication and any live trials remain separate work. Stop on uncertain effects, unexpected access, a false critical approval or a missing independent reference. Preserve failed trials and the strongest alternative in every decision.
