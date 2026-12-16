# Connect an isolated form preview

## Rehearse locally first

`make preview-demo` starts three disposable local Workers, two separate databases and a Chromium browser. The example uses a synthetic newsletter form. It makes four local submissions across two independent installations. No account, provider credential, live website, CRM, mailing list or customer data is used.

| Installation | What a keyboard user sees | What the observer sees at each width | Review |
| --- | --- | --- | --- |
| Wrong list | Subscribed | Zero matching records and one record on another test list | Blocked |
| Intended list | Subscribed | One matching record and zero elsewhere in the sandbox | Verified for this version, reviewer still needed |

Open the new `.delivery/routing-…` directory. Each HTML file is a handover. The JSON includes the two sets of counts and SHA-256 digests of the confirmation panels. The screenshots show only the fixed message in this example. The runner refuses this image feature for pilot mode. Matching pixels say nothing about the records in a separate system. Cross-machine rendering can differ.

## What to reuse

- [Server-only preview helpers](../../worker/src/delivery/preview.ts) validate the configured build, request and single synthetic email. They deliver a narrow test record through a private service binding. There is no fallback to an external URL.
- [The reference application](../../worker/src/preview-worker.ts) exposes `/landing` and a single native form submission. Its list comes from the test application's routing configuration, independently of the destination expected by the observer.
- [Private configuration example](../../worker/wrangler.preview.toml.example) has no public route, provider account, cron, production database or real destination. It needs the client-owned [test inbox](../../worker/src/inbox-worker.ts) and a writer-only credential.
- [Integration tests](../../tests/delivery/test_preview.py) run the browser, reference handler, control and observer. [Transport tests](../../worker/test/delivery-preview.test.mjs) cover a repeated record, invalid input, stale build, misconfiguration, partial acknowledgement and redirect.

## Adapting the client's existing handler

1. Complete the [scope worksheet](pilot-scope.md). Rehearse isolation, recovery and deletion independently. Restrict access at the network and identity layer. The preview headers indicate test mode and version. They do not authenticate the caller.
2. Make a private copy of the affected release using the agency's build process. Pin the full agreed build identifier from that process and confirm it independently. Keep deployment authorization separate. Disable live deliveries, analytics, production databases and unrelated external effects. Never wire the test helper into a production form.
3. Keep the existing component, validation, route selection, mapping and agreed integration path. Replace **only the terminal side effect** with an isolated test record. A copy of the demonstration app can validate wiring. It cannot establish whether the agency's original handler is correct.
4. Apply `checkPreviewRequest` before serving approved preview documents and static assets. Set `X-Lazynext-Preview` to `sandbox` and `X-Lazynext-Release` to the independently established build on every response. Neither comes from request-supplied values. Block other methods and paths.
5. Before any submit effect, call `syntheticSubmission` on the exact approved handler. It accepts only the native request with one synthetic address under `lazynext.invalid`. The preview must validate its own business rules. The destination passed to `saveTestRecord` comes from the handler's actual routing decision. Never substitute the expected destination just to pass the check.

```ts
// Server-side excerpt inside a private, approved handler.
// routeInTestTenant is the agency's real mapping logic with test-only outputs.
const attempt = await syntheticSubmission(request, env, "newsletter")
const record = await routeInTestTenant(attempt.trace)
await saveTestRecord(env, {
  trace: attempt.trace,
  release: attempt.release,
  id: record.logicalRecordId,
  destination: record.testListCode,
})
```

6. Use only opaque synthetic identifiers. An existing logical record retains its ID when a notification is retried. Two genuinely different records must have different IDs even if their trace is the same. Never assign the trace as the record ID when that would hide duplication. The standalone example implements one subscriber per unique synthetic address.
7. Set the private `TEST_INBOX` service binding to the isolated inbox. Set `TEST_INBOX_WRITE_TOKEN` using the approved secret manager. Keep the observer's reader and eraser credentials off this service. A missing binding, unresolved write or redirect must leave confirmation unavailable. Return a fresh visible confirmation only when the intended test handler succeeds.
8. Run the [release procedure](release.md) with a separate observer. Compare the expected list with all records in the test inbox. Reconcile every inconclusive delivery before a new action. Let a different person decide what to accept. Confirm revocation, retention and removal of all copies afterwards.

For a stack without a safely replaceable terminal operation, limit the service to an approved, local, no-submit front-end review. Record delivery as unknown. No result here proves that a live CRM accepted a lead, that a recipient received an email or that a website meets a legal standard.
