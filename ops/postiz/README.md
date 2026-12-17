# Postiz on Cloudflare Containers — zero external services

Self-hosted Postiz running entirely on Cloudflare primitives. No Neon, no
VPS, no external database — everything runs inside one container or in R2.

## Architecture

```
https://postiz.lazynext.com/*
  → postiz-stack worker → PostizStack2 singleton
    → one container with loopback services
        postiz-app :5000   (frontend and backend)
        postgres   :5432   (Postiz and Temporal databases)
        redis      :6379   (BullMQ queues)
        temporal   :7233   (PostgreSQL driver and Elasticsearch visibility)
        backup loop        (pg_dumpall to R2 while running)
```

## Operating limits

- The current image runs PostgreSQL, Temporal, Redis and Elasticsearch
  alongside Postiz. The worker and image must agree on the service ports,
  data paths and startup commands.
- Treat the container disk as ephemeral. The dated `postiz-backup/` R2
  objects are recovery candidates. An empty disk with storage configured
  needs a trusted baseline. See the [recovery checks](../recovery-test/README.md).
- The backup loop attempts a snapshot every 15 minutes after its initial
  five-minute delay. Check actual object timestamps. Sleep, eviction
  or failed runs can leave a longer gap.
- A new cloud baseline needs the `postiz`, `temporal` and `temporal_visibility`
  databases and a provisioned Postiz organization. Keep outbound delivery
  disabled while verifying a replacement.
- The 30-minute idle timer allows a cold start on the next visit. Running
  continuously incurs container costs.

## Setup

1. **R2 API token** (dashboard → R2 → API tokens → Object Read & Write on
   `lazynext-media`) — one token serves both Postiz's S3 uploader and the
   backup sidecar.
2. **Secrets** (from repo root `.env`-loaded shell):

   ```bash
   cd ops/postiz
   export CLOUDFLARE_API_TOKEN=$CLOUDFLARE_DEPLOY_TOKEN
   for k in JWT_SECRET R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_ACCOUNT_ID \
            CLOUDFLARE_ACCESS_KEY CLOUDFLARE_SECRET_ACCESS_KEY \
            CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_BUCKETNAME CLOUDFLARE_BUCKET_URL \
            POSTGRES_LOCAL_PASSWORD; do npx wrangler secret put $k; done
   ```

   `CLOUDFLARE_*` vars = Postiz's own storage config (same R2 creds);
   `R2_*` vars = the backup sidecar.
3. Run `bash ops/recovery-test/run` from the repository root to test synthetic
   backups with external network access disabled. Verify the intended image,
   snapshot and delivery settings before any replacement. The manual Postiz
   release on `main` pins the image digest from that build. Ordinary source
   changes do not deploy containers.
4. Keep the existing `postiz.lazynext.com` custom domain bound to
   `postiz-stack`. Confirm the binding and the private account read after a
   release. A public homepage by itself cannot prove recovery.
5. **Platform creds**: configure each network inside Postiz's UI — self-host
   still needs your own OAuth apps per platform; check each grant in the dashboard before enabling any delivery.

## Health check

`GET /` → Postiz frontend (after container warm). Logs:
`npx wrangler tail postiz-stack`. Backup verify:
`rclone lsf r2:lazynext-media/postiz-backup/` (or the R2 dashboard).
