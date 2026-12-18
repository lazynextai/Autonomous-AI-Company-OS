# Encrypted company history

The existing backup job requests a new encrypted history archive in the restricted Google Drive folder at minute 37 of every UTC hour, seven minutes past each hour in India. The separate D1 export stays at 03:00 UTC on Sundays (08:30 in India). The job uses the schedule that triggered the run, so delays across Sunday or midnight cannot turn an hourly run into a database export. Hourly runs skip the database credentials, export tools and GitHub artifact entirely. The protected environment is unchanged. This provider has no timer.

The scheduled start time is a target. [GitHub can delay or drop scheduled runs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) and can disable inactive public repositories' schedules. Check the latest successful history step and the file in Drive when judging how recent the backup is. A green Sunday database run alone does not confirm a history copy.

For an immediate check, select `save_history` when starting the job on the main branch. A manual run encrypts a known database sample unless `export_database` is explicitly selected, including on Sundays. Confirm that the history step ran and that a new, complete file appeared in the private folder.

## What a copy contains

Each file is a new, cumulative snapshot of eligible work still present at capture time. The start time in `src/safety.mjs` keeps this collection separate from the previously recovered history. Active campaign and post drafts are included even if they began before the start time.

- Lazynext company posts, campaign text and images or videos in the company media library
- Postiz posts and media for a single company organization with an active owner
- Listmonk campaign content and known company image and video uploads
- Mattermost messages and referenced image and video attachments from open, unshared channels in the pinned company team, requiring current local membership

An hourly snapshot cannot preserve work that disappears between snapshots or before the source services save it. It also cannot capture content stored only on an external social network or behind an unrelated link. An earlier file can still contain work later edited or deleted. The provider never prunes earlier files. Allow space for up to 24 scheduled copies per day, including repeated media in each copy.

The archive is for reading and recovery. It contains `History.txt`, `Records.json` and any matching files in `Attachments/`. It does not contain mailing lists, private chats, credentials from account settings, contact records or delivery queues. Rich text is reduced to inert text, with links, addresses, template fields and likely secrets removed. This is a best-effort filter. Treat every archive and its contents as confidential. The archive has no send, publish or live restoration path.

## Access and verification

The entry point authenticates the current GitHub-hosted run with a signed, short-lived identity. It checks the issuer, audience, repository and owner IDs, workflow, branch, environment and run type. The caller cannot supply content, credentials, queries, an encryption key or a destination. Public responses contain no data or account details.

Google access uses a company-only application and a dedicated `drive.file` grant. The provider confirms the company owner, folder identity, marker, sharing permissions and available space. It checks the folder again before the final upload chunk. It checks both the file and the folder after readback. Every successful copy has a matching byte count, SHA-256 digest and complete encrypted readback. Retrying the same run and attempt verifies the existing file. Each new run gets its own name.

The service requires the existing public age recipient fingerprint. It never receives a private recovery key. Archive data streams into age before upload. The worker accepts only fresh service snapshots in the supported format, applies read-only D1 queries and reads exact source objects with version checks. It never executes database dump text. No raw content goes into GitHub artifacts, caches or job summaries.

## Operator checks

From the repository root with Node 24 and the project Python environment, run

```sh
npm ci --prefix worker --ignore-scripts
npm ci --prefix ops/history-drive --ignore-scripts
npm test --prefix ops/history-drive
node --test ops/history-drive/test/workerd.integration.mjs
python -m pytest tests/unit/test_history_destination.py tests/unit/test_d1_backup.py tests/unit/test_backup_history.py
```

Tests use isolated fixtures, generated test keys and a simulated Drive. Recheck the live installation after any provider or source change.

1. Build from the reviewed lockfile with the worker settings in `wrangler.toml`. Verify the application database and media bucket against the company worker. Avoid any scheduled trigger or preview link.
2. Supply six protected settings to this provider only. `HISTORY_CONNECTION` contains the dedicated client ID, client secret, refresh token, exact scope and folder ID. `RECIPIENT` and `RECIPIENT_SHA256` identify the public age recipient. `CHAT_TEAM` and `MAIL_OWNER` pin SHA-256 digests of the approved team ID and mailing administrator username. `MEDIA_ORIGIN` identifies the company's managed media host. Never place credentials, a grant, a recipient file or private backups in the repository.
3. Verify a manual run with `save_history` enabled and `export_database` disabled. Independently check Drive ownership, download and authenticate the new file with the existing recovery key on an offline machine. Confirm that the record types, dates and attachment bytes match the authorized source.
4. Enable `HISTORY_DRIVE_ENABLED` in the protected backup environment only after those checks pass. Set it to `false` to suspend scheduled history delivery without suspending D1 backups. Removing Drive access separately invalidates the connection. Never turn on public sharing to resolve an access failure.

## Failure and recovery

Review the existing backup job's result after a missed or failed run. Check the company connection, Drive space, sharing, source freshness and configuration pins privately. Files marked `incomplete` preserve available records but do not count as success. Correct the source problem and start a fresh run. Leave earlier good copies in place.

The provider requires current PostgreSQL COPY snapshots, all less than six hours old, and a matching attachment archive when a channel message has a file. It rejects changed schemas, ownership changes, unpaired chat files and unfamiliar archive formats. Stop and revalidate the reader before changing source backup formats. Each compressed service snapshot is capped at 10 MiB and decoded to at most 16 MiB. Each archive accepts at most 3,500 media items and 2 GiB of media, subject to the worker's runtime, memory and request limits. Monitor size and remaining Drive space as the collection grows.

To recover on a trusted disconnected machine, verify the saved checksum where available. Use the official age tool and the matching private key to decrypt to a new private directory, check authentication succeeded and inspect the tar member list before opening the archive. Only generated filenames belong there. Extract into a new empty private folder. Keep restored content outside any watched posting or mailing folder. Do not import it into live services automatically.
