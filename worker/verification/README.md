# Verify an isolated release

Run these checks from `worker/` with its lockfile dependencies installed and
the matching Accessibility Checker checkout at `products/accessibility-checker`
in the repository root. The checker is a separate repository. Record its
revision alongside the platform revision in release evidence.

## Run locally

```sh
node verification/offline.mjs
```

The local runner starts Miniflare on a loopback port and blocks outbound
requests. Pass `core`, `providers` or `connectors` to run individual suites.
The optional `REVIEW_BUNDLE` environment variable names a local file for
inspecting the generated bundle. The production Worker never imports these
modules.

## Run in Cloudflare

Use a dedicated process with `CLOUDFLARE_ACCOUNT_ID` and a scoped deployment
token in `CLOUDFLARE_API_TOKEN`. In the normal project environment the latter
name holds the platform bearer token. Map the deployment token **only** for
this command. No platform, email or other provider credential is needed.

```sh
CLOUDFLARE_API_TOKEN="$CLOUDFLARE_DEPLOY_TOKEN" node verification/hosted.mjs
```

The hosted run creates a fresh private Worker and three temporary D1
databases. It uses Cloudflare resources. It accepts no target URL, database
name, SQL, connector key or payload from the command line. The runner
checks resource identities before migrations, disables public routes and
preview URLs, verifies the bindings and connects through a private service
binding. Each suite requires the per-run secret and a matching single-use
database marker. Anonymous calls, nonempty request bodies and replay must
fail.

A successful run emits one JSON record on standard output with `ok: true`,
`publicIngress: false`, `databasesRemoved: true` and an empty `cleanup` list.
Keep this with private release evidence. The runner deletes its own test
resources in `finally` and checks that they are gone. A forced interruption
can prevent cleanup. If that happens, compare the generated run name, Worker
bindings and D1 identifiers against the deployment history before removing
only those disposable resources.

## What the evidence establishes

- `core` exercises the real platform fetch handler and database migrations,
  including create, read, update, delete, key revocation and authorization.
- `providers` exercises callbacks, billing, support, mail, signature requests
  and confirmation links through synthetic destinations. It also invokes the
  checker with a service binding to the isolated platform.
- `connectors` renders each preview and checks each adapter's ordered requests
  and final synthetic receipt. The signing service uses its dedicated endpoint.
  The test relay verifies a sample Nostr event using a disposable key.

The hosted runner uses real Cloudflare compute and D1. KV, model and vector
responses, provider HTTP responses and the WebSocket relay are local to
the test. The test bundle injects recording transports and rejects unexpected
calls. No message, signature request, charge or post should reach a provider.
Use the [connector access checks](../../docs/connector-readiness.md) for
independent evidence of a current provider grant. A simulated receipt cannot
establish real delivery, account permissions or provider availability.
