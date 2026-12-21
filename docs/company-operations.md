# Internal company operations

Use this reference to maintain the company tools. Start with the [agency product](../README.md) for a signup review and the [workspace guide](workspace/README.md) for customer preparation. None of the internal jobs below are required to try the public examples.

## Boundaries

- The public site, owner preparation workspace, dedicated agency installation, test inbox and company services have different purposes and storage. A healthy company service cannot clear an agency handover.
- Use the [company offer](../core/operations/offering.json) for positioning and the [operating guide](resumption-review.md) for resuming work. Keep any known installation names as routing identifiers.
- Keep unattended promotion, prospect processing and routine report emails off by default. Existing sign-in, payment, messaging and sending restrictions still apply. Backup alerts have dedicated settings.
- Treat the [remaining evidence list](remaining-actions.md) as a decision aid. Dated notes and credential counts do not establish current access, delivery or sales.

## Where to check the running system

| Responsibility | Current source or guide | What to verify |
| --- | --- | --- |
| Owner dashboard | [Dashboard](../dashboard/README.md) | Owner sign-in, additional verification, disabled member routes, permitted actions and correct account. Test an authenticated page and an unknown page separately. |
| Company services | [Gateway](../worker/src/gateway.ts) and [published API description](https://ai-company.lazynext.com/api/v1/openapi.json) | Review each route and its scope. A public health response establishes availability only. Keep operator credentials out of the browser. |
| Provider access | [Current checks](connector-readiness.md) and [access checks in code](../worker/src/connector_checks.ts) | Distinguish a listed connection, authorized read and confirmed delivery. Check permissions, pauses and evidence age. Never use an external send as a routine health check. |
| Background jobs | [Local runner](../scripts/run_agents.py) and [cloud worker](../worker/src/index.ts) | Review configuration and active schedules before starting anything. Keep administrative actions separate from delivery. |
| Data and recovery | [Recovery plan](disaster_recovery.md) and [hourly history](../ops/history-drive/README.md) | Check backup scope and age, verify decryption in isolation, test restoration and preserve evidence. Verify whether the latest source work was included. |
| Companion scanner | [Separate project](https://github.com/lazynextai/accessibility-checker) | Keep both deployed copies consistent. Use the project deployment script with its service binding. Check the release versions and rule manifests. |

## Roles and automation

The [agents](../agents/) cover internal planning, engineering, testing, finance, knowledge, operations and growth. Roles are definitions. Verify which jobs are enabled and who has authority to act. A generated suggestion, proposed task or code block is never a completed release. Require a passing test and check the resulting files or published revision.

Use separate working directories for simultaneous changes. Confirm the correct branch and repository, compare the exact changed paths and keep private settings out of source control. Never change the active background worker’s branch during a release.

The company task records, message streams, memory and internal rewards measure operating activity. Keep them separate from [agency research](delivery/field-guide.md), invoices, renewal evidence and the [current review decision](delivery/release-set.md). Optional AI assistance can suggest a plan, a draft or questions for review. A person remains responsible for the decision.

## Installation

A new company installation can create resources, costs and scheduled work. Verify the intended account, ownership, required permissions and recovery plan first. Do not point development at a live installation. Check the [local setup](../README.md#start-with-a-disposable-agency) and [isolated tests](../README.md#check-the-branch-locally) before any separate release. Review the [configuration example](../.env.example), [build tasks](../Makefile), [worker settings](../worker/wrangler.toml) and current [service restrictions](external-dependencies.md). Keep all real values outside the repository.

## Configuration

### Service configuration

Use the [settings definitions](../core/config.py) and [configuration example](../.env.example) for supported variable names and defaults. Inspect the active environment privately. Avoid publishing values or copying them across installations.

| Setting | Scope |
| --- | --- |
| `CLOUDFLARE_API_URL` and `CLOUDFLARE_API_TOKEN` | The existing platform endpoint and the application’s private bearer token. Keep them out of local exercises. |
| `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_DEPLOY_TOKEN` | The account and its separate deployment credential. Map the deployment credential to Wrangler’s token variable only for the approved operation. |
| `DASHBOARD_PASSPHRASE` and `DASHBOARD_SESSION_TOKEN` | Owner access. Protect the registered authenticator and require its additional check. |
| `LAZYNEXT_API_KEY` | Scoped company access. Leave this unset for an isolated local run. |
| `LLM_MODEL`, `CEO_LOOP_INTERVAL` and `CTO_LOOP_INTERVAL` | Check supported model settings and intervals against the running configuration. The defaults can change independently of an installation. |
| `PRODUCTS_BASE_DIR` and `KNOWLEDGE_BASE_DIR` | Locations of existing projects and private knowledge files. Keep private records out of version control. |

Optional connections need a verified account, a legitimate job and the appropriate approval. Leave checkout in test mode. A stored key alone never authorizes sending, payments, customer tests or content publication.

### Database Schema

Use the full ordered set in `db/migrations/`. With the Worker dependencies
installed, rehearse on a disposable local D1 store from the repository root.

```sh
store=$(mktemp -d)
node worker/scripts/apply-schema.mjs --local --persist-to "$store"
node worker/scripts/apply-schema.mjs --local --persist-to "$store"
```

The second run skips existing campaign columns. A failed statement stops the
runner. For a planned remote installation, `make worker-migrate` uses the D1
database configured in the Worker. Review the target and backup before running
the remote command. The schema includes campaign segments, email events,
scheduled social posts, scan statistics and signing requests alongside the
core application tables.

Apply `017_api_key_windows.sql` before deploying the gateway update. It
creates a counter table without altering existing API keys. REST, MCP and A2A
share each key's per-minute budget. The gateway returns HTTP 429 with
`Retry-After` for an exhausted budget and HTTP 503 when authorization storage
is unavailable. A new minute reuses the same row. Rolling back the Worker
leaves the table unused.

- `company_brain`: Single row with full company state
- `agent_memories`: Per-agent performance and memory
- `task_log`: All tasks with status and results
- `milestone_log`: Achieved milestones
- `bus_messages` / `bus_deliveries` / `bus_offsets`: Message bus streams + consumer groups
- `episodic_events`: Agent + company event feeds
- `knowledge_chunks`: RAG chunk text (embeddings in Vectorize)
- `download_history`: Knowledge downloader history

## Background work

Use the [local checks](../README.md#check-the-branch-locally) for development. A foreground `make dev` launches the company workers and can affect deployed systems. Before any authorized start, check whether a supervised instance is already running. Use only one instance. A supervised process can restart automatically. Check that no job is in progress before maintenance and confirm the original supervision, protected settings and schedules afterward.

### Maintenance target

Use a pre-existing, independently checked checkout under `PRODUCTS_BASE_DIR/accessibility-checker`. The project name, repository, fetch target and push target must identify the free checker. Empty configuration is a hold. A legacy project reference can identify the same checker without redefining the business. Keep deployments, publication and customer actions separate.

## Deployment and recovery

### Existing services

1. Check identities, versions, bindings, storage, access controls, allowed origins, usage limits and timers. Compare them again after release. Keep a rollback reference. Do not create replacement databases for an in-place release.
2. Run the isolated checks above and compare the tested tree with the reviewed commit. Use [the dashboard build](../dashboard/README.md), [the workspace instructions](workspace/README.md) and the existing private configurations. The dashboard needs its server code, owner session and private service bindings. A static upload is insufficient.
3. Test an authenticated page and a missing page. Confirm the public examples, private workspace refusal and actual public assets. Verify no messages, payments, invitations or customer tests were enabled. Verify the monitoring and recovery configuration separately.

### Backups

The encrypted weekly company database export and [hourly private history](../ops/history-drive/README.md) have different coverage. Neither provides a complete copy of the workspace. Use the [recovery guide](disaster_recovery.md) and check the intended installation before relying on recovery.

### Horizontal scaling

Measure cost per complete review including setup, retries, support and follow-up. Check exclusive claims, tenant isolation, duplicate handling and recovery before increasing concurrency. A low time per synthetic submission cannot establish field capacity. Keep one supervised local fleet process per working tree. Use independent disposable environments for capacity tests.
