# Verify connector access

Open **Capability readiness** in the owner dashboard. Search for a connector or filter by missing proof or linked accounts. Open **Settings → Connector library** to replace a rejected credential. Settings reports presence only.

## Interpreting the result

| Evidence | What the check establishes |
| --- | --- |
| Account | An authenticated identity or account endpoint returned the expected fields. |
| Resource | The configured board, page, phone, list, bot or other resource matched the returned identifier or membership. |
| Integration | The selected integration was active or a protected collection was readable. |
| Profile or service | Only a public profile or service responded. Authentication remains unverified. |
| Linked via | A publishing service reported the account in its current enabled list. The direct connector is evaluated independently. |
| No read available | A private callback, browser session or signing key cannot establish remote access by a safe read. |

A read cannot establish permission to publish, collect payment, sign a document or deliver a message. Keep delivery tests in the [hosted sandbox](../worker/verification/README.md). A successful response from the sandbox only confirms the exercised code and fixture.

The full sweep runs every six hours. On each ten-minute tick the Worker finishes token renewal first. A renewed grant triggers a read of that connector even if a full sweep ran recently. A partial check leaves the full sweep schedule intact. The operator-only `POST /capability/check` accepts a JSON object such as `{"capability":"telegram"}`. It can reuse a matching read for five minutes. It accepts no custom destination, credentials or message. The dashboard uses a dedicated session-protected route with a confirmation header. The read-only service proxy stays unchanged.

The matrix checks a keyed proof against the installed credential, connector ID, reader revision and observed result. A credential or target change invalidates the earlier verdict. Allow time for Workers KV propagation. Authenticated checks also require the corresponding D1 row. After seven days, an old read is stale. The public [catalogue](https://lazynext.com/connectors.json) only describes reader implementations.

## Restore access

1. For an expired or rejected token, use the provider's approved company application to renew the existing grant. Verify the intended account and resource before saving. An authorized owner can use the OAuth button where available. The scheduled refresh retains the selected target and skips manually replaced or disconnected grants. [Tumblr documents offline renewal](https://github.com/tumblr/docs/blob/master/api.md#oauth2-authorization) and [Pinterest documents its refresh flow](https://developers.pinterest.com/docs/getting-started/set-up-authentication/).
2. For an insufficient scope, compare the approved grant with the requested read. For example, a [YouTube channel lookup](https://developers.google.com/youtube/v3/docs/channels/list) requires an applicable read scope. Do not expand access silently.
3. For a missing target, have the owner match the intended list or integration. Never fall back to the first available destination. If a self-hosted service was rebuilt, check backups and the original installation before provisioning new accounts.
4. For disabled or absent connections, confirm the provider's requirements for the company first. [LinkedIn](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2) and [TikTok](https://developers.tiktok.com/doc/tiktok-api-v2-get-user-info) separate identity reads from publishing permissions. [Snapchat](https://developers.snap.com/marketing-api/Public-Profile-API/ProfileAssetManagement) needs Public Profile access and an uploaded media ID. [Viber](https://developers.viber.com/docs/api/rest-bot-api/) requires a business bot. Keep providers that require personal verification on hold.
5. Rerun the check. If a provider is listed through a publishing service, use that fact only as evidence of the link. The checker never switches dispatch destinations.

## Operational limits

Private requests use fixed HTTPS hosts, bounded response bodies, timeouts and manual redirect handling. Installation-specific checks are limited to the supported company hosts. Provider lookups include read-only GraphQL queries and the [Viber account information request](https://developers.viber.com/docs/api/rest-bot-api/). Google may exchange an existing refresh grant for a temporary access token. Responses are reduced to approved status codes and catalogue names. No provider response body is saved.

The reader never logs into a personal session, follows a supplied webhook URL, signs a live event or posts a message. For a hosted test, use separate test keys, disposable records and an isolated receiver. Never direct the fixture runner at a production domain.
