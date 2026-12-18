# Encrypted company history

The existing backup job saves encrypted history in a restricted Google Drive folder. The company clock requests it at minute 30 of each UTC hour, the start of each hour in India. The separate D1 export stays at 03:00 UTC on Sundays (08:30 in India). The job uses the trigger and explicit inputs, so a delayed hourly run cannot turn into a database export. Hourly runs skip the database credentials, export tools and GitHub artifact entirely.

The existing platform tick runs every ten minutes. When the company clock is enabled, only the minute 30 tick can request `backup.yml` on `main`. It passes `hourly_history` with all other options off. There is no new public endpoint, Drive credential or timer. The archive provider still accepts only the protected main-branch job. Its identity and access checks are unchanged.

The scheduled time is a target. [GitHub can delay or drop scheduled runs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule). Check the latest successful history step and the file in Drive when judging how recent the backup is. A green Sunday database run or a dispatch receipt alone does not confirm a history copy.

### Switching the time source

The platform switch `flag:hourly_history_clock` defaults to off. Before turning it on, verify a history-only request in the protected environment. Set the environment variable `HISTORY_CLOCK_SOURCE` to `company` to silence the earlier minute 37 GitHub timer, then set the platform switch to `on`. Check `history:clock:last` and the corresponding GitHub run. The private clock status contains only a UTC hour, a short status and an optional run number. Never save a token or provider response in it. If GitHub declines the request, turn the platform switch off and restore the previous time source. The existing protected `HISTORY_DRIVE_ENABLED` switch pauses automatic delivery from either source.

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

The save entry point authenticates the current GitHub-hosted run with a signed, short-lived identity. It checks the issuer, audience, repository and owner IDs, workflow, branch, environment and run type. The caller cannot supply content, credentials, queries, an encryption key or a destination. Public responses contain no data or account details.

Google access uses a company-only application and a dedicated `drive.file` grant. The provider confirms the company owner, folder identity, marker, sharing permissions and available space. It checks the folder again before the final upload chunk. It checks both the file and the folder after readback. Every successful copy has a matching byte count, SHA-256 digest and complete encrypted readback. Retrying the same run and attempt verifies the existing file. Each new run gets its own name.

The service requires the existing public age recipient fingerprint. It never receives a private recovery key. Archive data streams into age before upload. The worker accepts only fresh service snapshots in the supported format, applies read-only D1 queries and reads exact source objects with version checks. It never executes database dump text. No raw content goes into GitHub artifacts, caches or job summaries.

### Automatic offline checks on the enrolled Mac

The existing Mac health check also starts a local verification pass. It keeps its original interval, arguments, outputs and exit status. The backup check has a separate, private status file. A successful cloud delivery and a successful offline recovery are recorded separately. Neither the recovery check nor its status report can send messages.

The Mac signs a request for one UTC day of transfer metadata or one sealed run. The Worker checks an Ed25519 signature over the method, exact endpoint, time, nonce and target. A signed request expires after one minute and can only be reused for that same read within its time window. The server enrollment contains a public key and earliest permitted time. Unauthenticated requests fail before Google access. The device cannot select a Drive folder, set a URL, change sharing, upload, delete or use the save identity. The Worker checks private ownership, file type, completeness, length and digest and rechecks file and folder access before releasing the last block.

The local network process has a separate signing key. Its sandbox denies access to the company recovery folder except for the approved program, pins and client files. The coordinator checks the digest and holds ciphertext in a temporary, unlinked file. The recovery process has no network or file writes. It checks the installed age executable, authenticates the entire stream, reads the text and records, and checks each attachment against its declared name, size and media type. Only aggregate results and transfer receipts persist. A wrong key, partial archive, failed authentication or missing attachment cannot produce a success.

The Mac must be signed in. When asleep, off or disconnected it can fall behind. The next passes scan missed days in batches, check the newest file first and retry failed downloads. The report flags missing hours after a grace period, incomplete files, changed digests and sources more than an hour behind. Keep good copies while investigating a warning. An offline success proves the saved archive could be read, with no guarantee that an upstream application saved every edit.

Keep the deployed Mac programs in a private directory outside any mutable checkout. The local installation retains the previous health job configuration for rollback. Keep the signing key and the company recovery key separate. Never put either key in the Worker or repository. Preserve the public `OFFLINE_READER` enrollment with `--keep-vars` on updates. To revoke access remove that setting and confirm the old device can no longer read backups. This leaves the protected GitHub save path in place.

## Operator checks

From the repository root with Node 24 and the project Python environment, run

```sh
npm ci --prefix worker --ignore-scripts
npm ci --prefix ops/history-drive --ignore-scripts
npm test --prefix ops/history-drive
node --test ops/history-drive/test/workerd.integration.mjs
node --test worker/test/history-clock.test.mjs
python -m pytest tests/unit/test_history_destination.py tests/unit/test_d1_backup.py tests/unit/test_backup_history.py tests/unit/test_history_offline.py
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
