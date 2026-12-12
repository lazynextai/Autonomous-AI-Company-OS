# Postiz API recovery — 2026-12-12

Uncommitted ops note. No Postiz source change, no hard restart, no secret
rotation, no commit from this recheck.

## What failed

After the platform worker deploy (`b6be4104`), `postiz.lazynext.com/` still
307'd to `/auth`, but the API was down:

- `GET /auth` → HTTP 500 Next error page
- `GET /api/` and `GET /api/user/self` → **502** from nginx
- A wait/recheck did not clear the 502s
- Connector presence only proved the credential existed

## What recovered it

Documented soft restart: `POST /__admin/restart-container` with
`x-admin-key` (`ADMIN_RESTART_KEY`). `hard=1` was not used. Filesystem and
Postgres were left intact.

Post-restart:

| Path | Status | Body / note |
| --- | --- | --- |
| `/auth` | 200 | login shell |
| `/auth/login` | 200 | |
| `/api/` | 200 | `App is running!` |
| `/api/user/self` | 401 | expected unauthenticated response |
| `/` | 307 | `/auth` |

## Recheck ~23:02–23:04 IST

Same live results with User-Agent `curl/8.7`: `/api/` **200** `App is
running!`, `/api/user/self` **401**, `/` **307** `/auth`. Postiz is still up.
No further restart.

## Not done

No dispatch, no post, no payment, no credential change.
