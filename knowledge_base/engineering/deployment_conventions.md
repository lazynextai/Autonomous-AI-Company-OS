# Lazynext engineering guide

## Current surfaces

| Area | Source | Verification |
| --- | --- | --- |
| Signup checks and examples | `verification/`, `worker/src/delivery/`, `worker/src/inbox-worker.ts` | `make delivery-test`, `make delivery-drill`, `make release-demo` |
| Private requests and handovers | `workspace/public/`, `worker/src/workspace/` | `make workspace-test` |
| Owner dashboard | `dashboard/` | Node tests, lint, production build and `make delivery-ui-test` |
| Agency site | `marketing/src/`, `marketing/public/` | Regenerate with `node marketing/src/render.mjs`, then `make site-test` |
| Company operations | `core/`, `agents/`, `worker/src/` | `make local-test`, worker type check and Node suite |

Use a clean isolated checkout. No production environment, customer records or provider credentials are required for local checks. The companion accessibility checker is a separate repository. The writing checker is in this repository.

## Publish only the intended surfaces

Compare current service bindings, owner access, private storage, compatibility settings and rollback versions before a release. The private inbox and controller must agree on the [observation contract](../../docs/delivery/paired-observations.md). Keep credentials, real identifiers and installed private configurations outside Git. Preserve existing backup, alerting and opt-out safeguards. Verify the domain, page content, permissions and actions separately after publication.

Do not start a fleet, run a real campaign or touch a customer website to demonstrate a local build. A test pass cannot authorize an external action.
