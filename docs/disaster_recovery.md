# Disaster recovery

## What is backed up

| Resource | Backup | Schedule | Note |
|---|---|---|---|
| D1 `ai-company-db` (tasks, metrics, ledger, briefings) | `.github/workflows/backup.yml` encrypts the export with age before upload | Weekly (Sun 03:00 UTC), 30-day retention | Recovery requires the matching private identity. |
| D1 remote restore drill | Decrypted copy in an isolated environment, chunked import and bound parameters for oversized rows | Manual drill | The September 2026 drill predates encryption. Repeat after each schema migration. |
| KV `EPHEMERAL` | No scheduled export | Includes unique signing documents and certificates, leads, trials, licenses and connector credentials | Database recovery alone cannot restore these records. |
| Vectorize `company-knowledge` | Not exported | Rebuildable — re-ingest `knowledge_base/` + `docs/research/`. | — |
| Container Postgres + R2 | Dated snapshots, encrypted by provisioned service images | Every 15 min while running | Verify the actual deployed image, archive format and last readable recovery point separately from status markers |
| Worker code / dashboard / product site | Git (this repo + `lazynextai/accessibility-checker`) | Continuous | — |
| Approved history | [Private encrypted Drive snapshots](../ops/history-drive/README.md) | Hourly target | Eligible company-channel, campaign, posting and media history. Verify completion, freshness and offline readability separately. |
| Review workspace and inbox | Dedicated company or agency storage and scoped private downloads | Per installation | The weekly company database and hourly history do not cover these stores. Confirm the retention agreement. Test recovery and re-check authorization before opening a restored copy. |

Do not mix saved jobs, workbooks, receipts or credentials with public release materials. Follow the [workspace recovery procedure](workspace/README.md#deployment-and-recovery-for-maintainers). A download is a readable copy, not a backup of access controls.

## Signing links

Provision `SIGN_LINK_SECRET` as a Worker secret using 32 random bytes encoded
as 64 lowercase hexadecimal characters. Keep an encrypted copy under separate
company control. Never put this value in D1, in the repository or in logs.
Include it in the first release that issues v2 invitations. Restore the same
secret after an outage. A different key invalidates issued v2 invitations.

Pre-v2 bearer links are retired. The dashboard owner can request a 15-minute
replacement for individually designated requests. Provision matching
`SIGN_REPLACEMENT_GRANTS` secrets on the dashboard and platform only. Each
entry is indexed by the SHA-256 digest of the public request ID and specifies
an independent 32-byte hex key and a scope of `request` or `certificate`.
Omitting a grant disables that replacement. No reminder or outbound email is
part of the recovery flow. Never roll back to a version accepting raw tokens.

Recover the document snapshots and completion certificates in KV alongside
the corresponding database records. Test a new fictional request and its
certificate in isolation. A missing or changed document blocks signing.
Keep customer notifications disabled during a drill.

## Stateful releases

Use the [offline service recovery tests](../ops/recovery-test/README.md) before rebuilding Postiz, Listmonk or Mattermost.

A new container can start with a fresh disk. A successful HTTP response
does not verify the owner, integrations or delivery history. Before replacing
a Postiz container, verify a dated recovery point, check for pending jobs and
keep external delivery disabled during recovery. If any of these checks is
inconclusive, preserve both the current instance and the dated backups.

Postiz image activation uses the existing manual GitHub Actions workflow
on `main`. A branch push cannot replace a running instance. The release uses
the digest returned by that build, including when the existing Wrangler
configuration already pins another digest. Record the previous digest and
Worker version before activation. Reverting code does not revert database
state. See [Cloudflare's container disk lifecycle](https://developers.cloudflare.com/containers/faq/).

## Storage privacy

Run `make storage-check` with the company account ID and a read-only
`CLOUDFLARE_R2_AUDIT_TOKEN` permitted to inspect bucket domains. The local
operator's Cloudflare email and API key are also supported. Keep account
keys out of CI. The check inspects the worker media binding and the
`R2_BUCKET` setting when specified. It fails on missing or incomplete
settings, any managed public access, or a custom domain binding.

### Check the backup timeline

Run `make archive-check` on demand before a service restart or recovery.
It requires a separate private `R2_BUCKET` and permission to list objects
in addition to the domain checks above. For the earlier unsealed series
use `python -m scripts.check_backup_history --legacy`. That command uses the
specified bucket or, if unset, the historical media bucket. It never falls
back to the earlier series when checking protected archives.

The check reads [object listings](https://developers.cloudflare.com/api/r2/objects/methods/list/)
without downloading files or starting applications. It compares the last
14 days of dated files, including the previous point across the boundary,
and the current recovery copy for each service. It checks attachment timing
separately for the earlier chat format. The offline crypt drill verifies the
encrypted filename lengths used to identify dated and rolling copies.

Review gaps or delays of six hours, size decreases of 15% or more, fewer
than two dated copies, or a current copy differing in size or by over five
minutes from the last dated one. The command exits unsuccessfully for those
warnings and for incomplete checks. Sleeping services, a transfer in progress
or legitimate cleanup can produce warnings. Preserve earlier copies, check
the service history and repeat after any transfer completes. Matching sizes
cannot establish integrity or ownership. Require an isolated recovery drill.

Run the check before releasing storage changes. Review application routes
separately. They should return only registered public media. Serve brand
cards from the public site. Never make a storage bucket public to share a
single image. [Cloudflare explains the two public access
options](https://developers.cloudflare.com/r2/buckets/public-buckets/).

## Weekly backup and rehearsal

Use the **D1 backup** workflow on the current `main` branch. A manual run
defaults to a sample containing one fixed comment. Only the scheduled run or
an explicit selection of **Use the live database** requests a database export.
Start a new run on current main for retries. A rerun of a historical job
uses its historical workflow.

Restrict the `sealed-backups` GitHub environment to the `main` branch. Put the
dedicated `D1_SNAPSHOT_TOKEN` there. Cloudflare requires [D1 Write for
exports](https://developers.cloudflare.com/api/d1/methods/export/). Grant
only this permission on the correct account. Keep the repository's account
ID current. No general deployment token is required by this job.

After a credential change, select **Confirm database metadata** with the
live export box unchecked. Verify that the metadata check and sample both
pass and the live step is skipped. This checks the name and identifier of
the configured database without requesting records. Check the encrypted
sample as described below. Avoid reintroducing legacy repository secrets
that could authorize old workflow versions.

The repository variable `D1_BACKUP_RECIPIENT` holds a single **public**
[age](https://github.com/FiloSottile/age) recipient. Keep the matching
private identity and an independent recovery copy in approved company
storage outside GitHub. An operator can derive the recipient with
`age-keygen -y "$IDENTITY"` using age 1.4 or later. Update the variable
and the reviewed SHA-256 fingerprint of the recipient without a newline
together. Keep earlier identities until their backups expire.

The job checks the recipient before export, isolates temporary files and
uploads only `company.sql.age`. Keep diagnostics and plaintext off GitHub.
For each new recipient, download the `d1-sample-*` artifact on a private
machine and extract the encrypted file into an empty directory. Run the
following check there with `IDENTITY` set to the local identity path.

```bash
set -eo pipefail
age -d -i "$IDENTITY" company.sql.age | cmp - <(printf '%s\n' '-- Lazynext recovery rehearsal')
```

Confirm a zero exit status. This checks the sample round trip. A separate
authorized recovery drill must validate a database export and its contents.

## Manual local backup

Use a private, encrypted disk. Store the approved public recipient in a
`*.recipient` file in `~/.lazynext/company-recovery` (directory mode 0700).
Install `age` on the path or in the `bin` directory inside that folder.
The local process checks the same reviewed fingerprint as the weekly job.
It never needs the private identity.

```sh
scripts/db_backup.sh sample    # fixed harmless text, no database access
scripts/db_backup.sh live      # only for an authorized live export
```

The original no-argument command still selects live. Supply
`CLOUDFLARE_ACCOUNT_ID` and `D1_BACKUP_TOKEN` (or `CLOUDFLARE_DEPLOY_TOKEN`)
through the operator environment or the project's private `.env`.
The exported SQL exists temporarily in a restricted working directory while
it is encrypted. Only a dated `.sql.age` file is retained in
`~/.lazynext/company-recovery/local-backups` after normal completion.
After a machine crash, check that directory for interrupted `.export-*`
folders before copying anything off the machine. Check the local encrypted
sample using the same comparison shown above with its own filename.

## Restore in isolation

For a scheduled backup, select a `d1-encrypted-*` artifact by date. Verify its
digest against GitHub's artifact metadata, then extract `company.sql.age`.
Only decrypt an approved recovery point on a private machine with outbound
jobs disabled. Use an empty, restricted directory outside the checkout.

```sh
umask 077
age -d -i "$IDENTITY" -o recovered.sql company.sql.age
```

Stop on any decryption error. Inspect an approved export in a disposable
database first. Large rows can exceed D1's statement limits. See the drill
notes below. Compare table counts and integrity checks, confirm ownership
and outstanding queued actions, and preserve a rollback point before any
separately authorized production change.

## After a restore

1. Re-run billing reconciliation so `license:*`/`subs:active` match Dodo:
   `GET /api/v1/billing/subscriptions` with the admin token verifies the Dodo side.
2. Re-set `conn:*` KV credentials via Settings (or `.env` fallbacks still work).
3. Re-deploy both product workers if scripts were lost (see AGENTS.md —
   `accessibility-checker` + `accessibility-checker-api` must stay in sync).

## Restore drills

| Date | Drill | Result |
|---|---|---|
| 2026-09-26 | `backups/d1-20260924-060635.sql` (5.5 MB) loaded into local sqlite3 + remote scratch D1 via chunked `d1 execute --remote` and bound `params` for oversized rows | **PASS** — 24 tables, `PRAGMA integrity_check` = ok. Row counts: `task_log` 415 (293 completed at snapshot), `agent_memories` 13, `knowledge_chunks` 258, `bus_messages` 1150, `briefings` 49, `episodic_events` 1914. Remote: 27,927 statements, per-table match. See `remaining-work-ledger-2026-10-13.md` Order 7. |

Repeat the drill after each schema migration. Verify the recovery of unique KV objects separately.

## Known gaps

- Artifact retention is 30 days. For longer history keep encrypted copies in
  dedicated private storage with separate access, never in a public media bucket.
- KV has no scheduled export. Protect unique business records in a separately
  approved encrypted backup. Re-enter connector credentials via Settings and
  reconcile licenses with the billing provider only after verifying the account.
