# A safe first installation for an owner

## Choose one outcome

| Need | Starting point | Where it stops |
| --- | --- | --- |
| Take a request through work, review and customer handover | [Open the private workspace](../workspace/README.md) from the owner dashboard. | One owner, one job per guest code, separate reviewer and customer decisions. Hosted signup checks use the practice installation. |
| Try a local company and repeatable form review | Run `make demo` after the [quick start](../../README.md#start-with-a-disposable-agency). | Disposable storage, simulated permissions, no company or provider account. |
| Evaluate an owner profile in a private environment | Use [the owner entry point](../../worker/src/company-worker.ts) and the steps below. | A single owner can review settings and select a bundled starter. It has no external action, payment or client access. |
| Verify an approved client preview | Follow the [separate delivery handbook](README.md). | Isolated scope, inbox, browser and reviewer. Selecting a company profile grants no authority here. |
| Operate the original internal company fleet | Review the [system architecture](../../README.md#system-architecture) and the installed fleet's actual bindings. | A separate, privileged application with external effects, provider dependencies and recurring costs. |

Start in a fresh copy without inherited environment files. Keep the existing Lazynext operating environment separate. Do not copy credentials, service IDs, production D1 or KV data, queued work, customer evidence, billing data, signing keys or personal credentials into an evaluation.

## Run the local checks

```sh
npm ci --prefix worker
make company-demo
make owner-demo
make company-recovery
```

These targets use Node 24 or newer and run without a cloud login. The first exercises the real template selection code against SQLite. The second uses a standalone Worker with two disposable storage bindings and an in-memory owner credential. It confirms the proposed settings and selects startup, agency, then startup again. The third interrupts a schema upgrade after adding the consent column, tests rollback, reopens the file, applies the missing steps once, verifies a backup and rejects a modified migration history.

The recovery test creates its own temporary database. It intentionally accepts no user-supplied file. It checks the schema, migration history and a synthetic company record. It does not convert a production database or establish hosted backup coverage. The company migration files include one-time changes. Do not replay them indiscriminately.

## Plan an owner-controlled trial

Use the [example configuration](../../worker/wrangler.company.toml.example) only with permission for that account, specific resources, applicable location and expense. Review the provider's current pricing, retention and access terms before provisioning. Record who owns the account, who can revoke access, the amount approved, how cost is measured and how to shut the service down.

| Cost | Unit to estimate | Control |
| --- | --- | --- |
| Worker | Requests, compute time and provider plan | Keep the route private and limit traffic at the hosting layer. |
| Dedicated D1 and KV | Stored data, reads and writes, backups | Use a new database and namespace per owner. Set a removal date. |
| Operations | Setup, review, support, recovery and upgrades | Record minutes at replacement cost. Include failed setup attempts. |
| Optional pilot | Separate control and inbox services, runner, observation, review and provider logs | Quote separately after scope, isolation and authority checks. |
| Fleet | Model, browser and container use, provider accounts, developer support and queues | Outside this owner review. Do not provision these for the sample. |

The private starter has no recurring charge or sales route. `COMPANY_MONTHLY_CAP_CENTS` records a planning ceiling. It cannot limit a hosting provider's invoice. Set provider limits and alarms independently. Stop before incurring any unapproved cost. A provider requiring personal documents or a selfie is incompatible with the founder's verification preference. Use a supported company-only process with specific approval, or leave that integration pending.

## Configure and verify a dedicated owner deployment

1. Use a separate owner account or authorized project, private endpoint and access restrictions. Start with a new, empty D1 for `DB` and a new KV namespace for `EPHEMERAL`. Keep them separate from the OS, pilot and inbox services. Initialize only [the review schema](../../db/company/001_review.sql). The profile table is created by the existing manifest module. A different or prepopulated company database must not be reused.
2. Make a private copy of `worker/wrangler.company.toml.example` named `worker/wrangler.company.toml`. Set a unique instance reference, company name, organization sender, exact HTTPS product and API origins, proposed test destination code, plan `owner-review` and planning cap in USD cents. Do not include secrets or contact records. Replace every demonstration value. Neither sender nor origin is contacted.
3. Generate a different 32-byte random secret encoded as 64 lowercase hexadecimal characters for `COMPANY_OWNER_TOKEN`. Keep it in the owner's secret store. Restrict access to the intended single owner and apply strong identity and network controls. Never place the secret in a URL, guide, ticket, command argument or source file.
4. After the infrastructure owner approves a private deployment, use the company configuration with `src/company-worker.ts` as the entry point. Do not use the original `worker/wrangler.toml`. Inspect the planned bindings first. The starter takes neither a queue nor a cron trigger. It has no route for an arbitrary SQL statement, grant, user registration, provider credential, client record or task execution.
5. Use an approved private HTTP client with the owner bearer supplied from the secret store. On `GET /setup` compare each value, the returned digest, the list of available versions and effective privileges with the intended settings. Preserve that decision independently. A denied request without the owner credential must return 401 when configured.
6. Only after verifying the actual settings, confirm the exact instance and digest with `POST /setup/confirm`. Use a JSON body with exactly the two keys below. The example values are placeholders.

```json
{
  "instance": "approved-instance",
  "configuration_hash": "replace-with-the-64-character-reference-from-the-review"
}
```

7. To select a profile use `POST /setup/profile` with the same two keys plus `name` and the numeric `version` from the catalogue. A typical choice is `agency-accessibility` version `2`. Use only a bundled profile. A custom body, additional permission or different version is rejected.
8. Read `GET /setup` again. Check the approved settings, profile name, version, goals, intended buyer and effective privileges. D1 is authoritative. The KV pointer is a compatibility copy. An older KV pointer cannot select the effective buyer. To switch back, explicitly select the prior bundled profile and check the response again.
9. Confirm access is denied from a second deployment. Confirm there are no original OS or pilot bindings, public preview routes, jobs, billing or provider credentials. Keep exposure private. Revoke credentials and remove the trial resources on the agreed date.

An immutable binding protects the reviewed settings after confirmation. A configuration mismatch should return 409. Restore the known-good settings or stage a fresh dedicated installation. Do not edit the lock to make an incompatible database appear to match. A changed profile body needs a new version and a reviewed upgrade. Confirming settings does not prove domain ownership, legal identity, delivery, isolation or permission to act.

## Upgrades and rollback

- Export only through the owner's approved private storage procedures. Keep the database, namespace, code revision and configuration digest together under controlled access. Store secrets separately. Record retention, removal and deletion exceptions.
- Restore into a disconnected environment with fresh credentials, no pending actions, no routes to production and the appropriate erasure register applied. Check integrity, the one selected profile, independent digest and version, remaining limits and absence of prohibited bindings. Inspect the expected migration history against reviewed source.
- Exercise an interrupted upgrade on a copy before changing a deployed instance. If history, ownership or effective privileges diverge, hold access and return to the known-good version. Review both database and code compatibility. Do not apply a source rollback over an incompatible schema.
- Track real setup success, time, owner help, failed operations, continuing use and abandonment in the [fieldbook](field-guide.md). The tests here provide local evidence only. No third party has been observed completing this setup unassisted.
