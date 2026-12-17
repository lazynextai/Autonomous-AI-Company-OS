# Postgres recovery for Postiz and Listmonk

Run `bash ops/recovery-test/run` at the repository root with Docker running.
The test uses fresh, isolated PostgreSQL 15 (Debian) and 16 (Alpine)
containers with network access disabled. It imports synthetic rows, tests
a deliberately damaged database and removes only its own test containers.
No production environment or backup is required. The storage adapter uses
a directory inside each disposable container. R2 network availability is
outside this test.

## What the images do

The two service images are built from separate Docker contexts. Keep their
`pg-archive.sh` files identical. The test compares them before exercising
the application-specific wrappers and startup failures.

- Existing PostgreSQL files win. On a startup failure the entrypoint stops
  and preserves the files for inspection.
- An empty data directory with cloud storage configured requires a valid
  `latest.sql.gz`. A failed download, a missing database or a failed import
  stops startup. An intentional first boot without storage is for isolated
  development only. A partial storage configuration is an error.
- The import uses a temporary server with only a private Unix socket and
  stops on the first SQL error. PostgreSQL creates its initial superuser
  during initialization. Only that duplicate role creation is skipped,
  in the global preamble before any database contents. Activation requires
  the application tables, an organization or user, and a clean shutdown.
  A dump is executable input. Use only trusted sources in the recovery bucket.
- A backup first checks the source schema, verifies the export and writes
  an immutable, timestamped candidate. A lookup failure, a missing baseline
  or a drop of 15% or more in compressed size leaves the earlier recovery
  point in place. Size is a review signal. It cannot establish completeness
  or prevent gradual data loss. Monitor failed runs and inspect dated copies
  if `latest` falls behind.
- The first baseline for a new cloud installation needs a separately
  verified seed. A failed backup or a temporary loss of access must never
  cause the service to manufacture an empty baseline.

## Before activating a replacement image

Keep the existing service and all dated backups intact. Record the image
digest, Worker version and most recent healthy snapshot timestamp. Inspect
backup continuity and verify the intended point in time with the service
owner. Keep all external delivery and background jobs disabled during an
authorized recovery. Reconcile later changes and consent or unsubscribe
records before considering a cutover. A storage rollback can bring back
old scheduled jobs and obsolete credentials.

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
