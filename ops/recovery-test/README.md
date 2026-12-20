# Postgres recovery for Postiz, Listmonk and Mattermost

Run both commands at the repository root with Docker running.

```bash
bash ops/recovery-test/run
bash ops/recovery-test/run-crypt
```

The test uses fresh, isolated PostgreSQL 15 (Debian) and 16 (Alpine)
containers with network access disabled. It imports synthetic rows, tests
a deliberately damaged database and removes only its own test containers.
No production environment or backup is required. The storage adapter uses
a directory inside each disposable container. R2 network availability is
outside this test.

The second command fetches and verifies a pinned Linux rclone archive
before starting the disconnected test. To use a local archive, set
`RCLONE_TEST_ZIP` to the matching zip file. It exercises real encryption,
wrong passwords, corrupted ciphertext, account mismatches and a paired
Mattermost attachment restore. The network and live credentials stay out
of every test container. No application or sending service starts.

## What the images do

The three service images are built from separate Docker contexts. Keep their
`pg-archive.sh` files identical. The test compares them before exercising
the application-specific wrappers and startup failures.

- Existing PostgreSQL files win. On a startup failure the entrypoint stops
  and preserves the files for inspection.
- An empty data directory with cloud storage configured requires an encrypted
  `vault:latest.sql.gz` or a paired Mattermost `vault:latest.tar.gz`.
  A failed download, a missing database or a failed import
  stops startup. An intentional first boot without storage is for isolated
  development only. A partial storage configuration is an error.
- The import uses a temporary server with only a private Unix socket and
  stops on the first SQL error. PostgreSQL creates its initial superuser
  during initialization. Only that duplicate role creation is skipped,
  in the global preamble before any database contents. Activation requires
  the application tables, an organization or user, and a clean shutdown.
  A dump is executable input. Use only trusted sources in the recovery bucket.
- A backup first checks the source schema, verifies the export and writes
  a timestamped candidate with rclone's immutable option. Each uploaded
  candidate is read back and compared before promotion. The promoted file
  is also checked. A lookup failure, a missing baseline
  or a drop of 15% or more in compressed size leaves the earlier recovery
  point in place. Size is a review signal. It cannot establish completeness
  or prevent gradual data loss. Monitor failed runs and inspect dated copies
  if `latest` falls behind.
- The first baseline for a new cloud installation needs a separately
  verified seed. A failed backup or a temporary loss of access must never
  cause the service to manufacture an empty baseline.

## Configure a private archive

This format requires provisioning before rollout. Existing image digests
keep their existing behavior. Keep original snapshots and the old service
available during a separately authorized migration.

1. Create a private bucket with no public domains. Grant the archive process
   credentials scoped to that bucket. Supply `R2_BUCKET`, `R2_ACCOUNT_ID`,
   `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. Keep public asset storage
   and its credentials separate. Run `make storage-check` in the operator
   environment with the private bucket specified.
2. Generate a different high-entropy password for each service. Keep an
   independent company-controlled recovery copy. Use the output of
   `openssl rand -hex 32 | rclone obscure -` as the `R2_ARCHIVE_PASSWORD`
   secret, piping it directly into approved secret storage. Treat the
   obscured value as a password. The [crypt backend](https://rclone.org/crypt/)
   encrypts contents and filenames. The `vault` remote wraps
   `r2:<private-bucket>/sealed-v1/<service>`. Keep the key off the storage
   service, out of shell history and out of version control.
3. Identify the specific continuing Postiz organization ID, Listmonk list
   UUID or Mattermost team ID with its owner. Set `RECOVERY_ANCHOR_SHA256`
   to the lowercase SHA-256 of that identifier's exact UTF-8 text without
   a trailing newline. A matching count alone cannot establish continuity.
   Review this setting before intentionally replacing that organization,
   list or team.
4. Review a candidate in a disconnected environment. Never run untrusted
   SQL. Clear pending sends from the approved replacement through a separate
   review, preserve opt-outs and rotate access before any reconnection.
   Automatic restore stops for queued Postiz items and scheduled or running
   Listmonk campaigns. Mattermost bundles the file store and database in
   one encrypted object. Its restore refuses an existing file store.
5. Seed only an empty encrypted namespace with the verified baseline. Check
   the decrypted digest against the approved source before allowing a
   replacement. No plaintext fallback is provided. Test the first new dated
   copy, the current baseline and the rollback path before resuming service.

Archive readback incurs additional storage requests. Monitor disk headroom
for staging, especially for attachments. Raw application logs stay local.
Only fixed boot and heartbeat markers should be used for remote diagnosis.

## Before activating a replacement image

Keep the existing service and all dated backups intact. Record the image
digest, Worker version and most recent healthy snapshot timestamp. Inspect
backup continuity and verify the intended point in time with the service
owner. Keep all external delivery and background jobs disabled during an
authorized recovery. Reconcile later changes and consent or unsubscribe
records before considering a cutover. A storage rollback can bring back
old scheduled jobs and obsolete credentials.

Postiz, Listmonk and the WordPress blog use only their configured custom
domains. Keep the default and preview addresses disabled when releasing
or rolling back. Check the actual host bindings after deployment.

Listmonk startup leaves publishing accounts alone, even when the Worker
still has old integration settings. Removing the startup step does not
revoke an existing account. Review restored API users and disable obsolete
access before allowing traffic. If publishing is approved again, create
a separate account with only the permissions needed for that work.

For Postiz, check organization ownership, integrations and scheduled
work. For Listmonk, check user access, intended list identifiers and the
suppression state. Do not substitute a different list or reactivate old
provider grants. Failures require private recovery before activation.
Keep previous artifacts available for rollback. Reverting a Worker alone
does not recover a database.

The production workflow requires an explicit manual release from `main`.
Routine pushes and pull requests run only the synthetic recovery test.
The Postiz runtime uses a pinned, customized application image. Verify
any replacement contains the required application changes before release.
