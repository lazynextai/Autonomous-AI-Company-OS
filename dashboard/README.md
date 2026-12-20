# Lazynext owner dashboard

Open **Product guide** for the current offer, practice release, six-record example and owner evidence view. [Agency positioning](../core/operations/offering.json) is shared with the company services. Keep the repository root available when building. The build selects only four public text fields. The maintenance database cannot change them.

Open **Analytics** with the owner account. Choose the small `Agency-summary.json` made by the [study report](../docs/delivery/field-guide.md#owner-summary-and-private-design-permission). Leave the full workbook and all handover files in private storage. The selected summary stays on the device. Clear it or reload to close the view.

The [dashboard](https://dashboard.lazynext.com) connects the owner to agency preparation, internal work and operations. The [workspace entry](https://dashboard.lazynext.com/workspace) checks the owner session and opens the separate private service. The owner can prepare a blank worksheet, review an invented request or inspect a previous handover.

## Access and safe use

- Only the owner can sign in. The dashboard ignores existing member sessions. Registration remains closed. Member login, confirmation and password recovery are paused. Old links display a notice without calling a service. The member endpoint always returns 403.
- Reopening requires a separately approved release. Keep old member sessions invalid, replace affected credentials, and verify fresh logins, recovery and revocation before restoring access. A rollback to the earlier dashboard would restore member access.
- The existing owner authenticator is required for every new sign-in. Preserve the original enrollment. Confirm the owner’s factor is available before release. An unavailable check blocks new sessions. Enrollment changes are unavailable during owner-only operation.
- The owner dashboard and workspace have different sessions. Keep workflow and evidence credentials separate. Preserve the exact read allowlist and independent reviewer.
- The practice environment accepts invented examples only. No customer identities or private preview links belong there. See [first agency preparation](../docs/workspace/first-agency.md).

## Local verification

Use Node 24 and Python 3.11 or 3.12 with Playwright, Chromium and the worker dependencies. From the repository root run the following with no production environment loaded.

```sh
npm ci --prefix dashboard
(cd dashboard && node --test && npm run lint)
make delivery-ui-test
make workspace-test
```

The browser check starts a temporary dashboard and simulated services with disposable credentials. It covers old registration links, owner gating, role separation, request handling, evidence, costs, review and removal. Running the development server by itself does not connect to deployed company services.

### Why these versions travel together

The dashboard uses the [Next.js ESLint configuration](https://nextjs.org/docs/app/api-reference/config/eslint) with ESLint 10. Next.js has supported this combination since 16.4. Three plugins bundled through that configuration still declare older peer ranges. The package overrides apply only to those specific versions under the Next.js configuration. The [compatibility test](test/lint-compatibility.test.mjs) exercises each plugin with actual source examples. Remove an override when its plugin supports the new version directly.

Use the Node 24 types that match the build and keep the dashboard on the latest compatible TypeScript 6.0 release. Its [lint parser](https://typescript-eslint.io/users/dependency-versions/) still needs the older compiler interface. The worker has a separate toolchain. For an upgrade, run `npm ci --strict-peer-deps`, `npm ls --all`, `node --test`, `npm run lint -- --max-warnings 0` and `npm run build` in this directory, then repeat the browser check.

## Publishing

After verification, use the project's Cloudflare build and release process. Confirm the company, private control and workspace service bindings match the intended environment. Check actual pages and owner-only data boundaries after release. A redirect to sign-in alone does not confirm that an owner page exists. Keep rollback versions outside this repository.
