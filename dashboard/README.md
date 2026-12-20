# Lazynext owner dashboard

Open **Product guide** for the current offer, practice release, six-record example and owner evidence view. [Agency positioning](../core/operations/offering.json) is shared with the company services. Keep the repository root available when building. The build selects only four public text fields. The maintenance database cannot change them.

Open **Analytics** with the owner account. Choose the small `Agency-summary.json` made by the [study report](../docs/delivery/field-guide.md#owner-summary-and-private-design-permission). Leave the full workbook and all handover files in private storage. The selected summary stays on the device. Clear it or reload to close the view.

The [dashboard](https://dashboard.lazynext.com) connects the owner to agency preparation, internal work and operations. The [workspace entry](https://dashboard.lazynext.com/workspace) checks the owner session and opens the separate private service. The owner can prepare a blank worksheet, review an invented request or inspect a previous handover.

## Access and safe use

- Existing members can sign in and use account recovery. Member access does not grant owner privileges. The old registration page shows the public example. The signup action refuses new accounts.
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

## Publishing

After verification, use the project's Cloudflare build and release process. Confirm the company, private control and workspace service bindings match the intended environment. Check actual pages and owner-only data boundaries after release. A redirect to sign-in alone does not confirm that an owner page exists. Keep rollback versions outside this repository.
