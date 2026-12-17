#!/bin/bash
# Identical in the three independent Docker build contexts. Audit with the
# offline recovery test before changing either image.
set -euo pipefail
umask 077

die() { printf 'Postgres archive stopped: %s\n' "$1" >&2; exit 1; }

case "$1" in
  postiz)
    base=/data2
    db=postiz
    other=(temporal temporal_visibility)
    owner=(runuser -u postgres --)
    # Debian keeps initdb and pg_ctl outside the login PATH.
    bin=(/usr/lib/postgresql/*/bin)
    export PATH="${PGBIN:-${bin[0]}}:$PATH"
    ;;
  listmonk)
    base=/data
    db=listmonk
    other=()
    owner=(su-exec postgres)
    ;;
  mattermost)
    base=/data
    db=mattermost
    other=()
    owner=(su-exec postgres)
    ;;
  *) die 'unknown application' ;;
esac
[[ $2 == backup || $2 == restore ]] || die 'unknown operation'
# Local development can run with storage entirely absent. A partial cloud
# configuration must never fall through to a new cluster.
if [[ -z ${R2_ACCESS_KEY_ID:-} && -z ${R2_SECRET_ACCESS_KEY:-} && -z ${R2_ACCOUNT_ID:-} ]]; then
  [[ ${REQUIRE_PRIVATE_ARCHIVE:-0} != 1 && -z ${R2_BUCKET:-} && -z ${R2_ARCHIVE_PASSWORD:-} && -z ${RECOVERY_ANCHOR_SHA256:-} ]] ||
    die 'missing R2 credentials'
  exit 0
fi
: "${R2_ACCESS_KEY_ID:?}" "${R2_SECRET_ACCESS_KEY:?}" "${R2_ACCOUNT_ID:?}" "${PGPASS:?}"
[[ ${R2_BUCKET:-} =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]] || die 'private bucket required'
[[ $R2_BUCKET != "${CLOUDFLARE_BUCKETNAME:-}" ]] || die 'public and private storage must differ'
[[ ${R2_ARCHIVE_PASSWORD:-} =~ ^[[:alnum:]_-]{64,}$ ]] || die 'archive key required'
[[ ${RECOVERY_ANCHOR_SHA256:-} =~ ^[a-f0-9]{64}$ ]] || die 'account continuity check required'
export RCLONE_CONFIG=/dev/null
export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare
export RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
export RCLONE_CONFIG_R2_ENDPOINT="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
export RCLONE_CONFIG_R2_REGION=auto RCLONE_CONFIG_R2_ACL=private
# Only the encrypted remote may read or write backups. A new namespace
# prevents an old unencrypted baseline from being mistaken for this one.
export RCLONE_CONFIG_VAULT_TYPE=crypt
export RCLONE_CONFIG_VAULT_REMOTE="r2:$R2_BUCKET/sealed-v1/$db"
export RCLONE_CONFIG_VAULT_PASSWORD="$R2_ARCHIVE_PASSWORD"
export RCLONE_CONFIG_VAULT_FILENAME_ENCRYPTION=standard
suffix=sql.gz
if [[ $db == mattermost ]]; then suffix=tar.gz; fi
latest="vault:latest.$suffix"
export PGPASSWORD="$PGPASS" PGCONNECT_TIMEOUT=8
# Cover the supervisor timer and shutdown hook with the same lock.
exec 9>"$base/.archive.lock"
flock -n 9 || die 'another operation is running'
work=$(mktemp -d "$base/.archive.XXXXXXXX")
dump="$work/snapshot.sql.gz"
archive=$dump
if [[ $db == mattermost ]]; then archive="$work/bundle.tar.gz"; fi
stage="$work/pg"
cleanup() {
  if [[ -s "$stage/postmaster.pid" ]]; then
    "${owner[@]}" pg_ctl -D "$stage" -m immediate -w stop >/dev/null 2>&1 || return 0
  fi
  # Only remove a scratch directory created by this invocation.
  rm -rf -- "${work:?}"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

# A gzip stream can be valid after pg_dumpall fails. Require complete
# cluster and database trailers as well as the application database.
validate() {
  gzip -dc "$dump" | awk -v db="$db" '
    in_copy && $0 == "\\." { in_copy=0; next }
    in_copy { next }
    $1 == "COPY" { in_copy=1; next }
    $0 == "-- PostgreSQL database cluster dump" { starts++ }
    $1 == "\\connect" && $2 == db { application++ }
    $0 == "-- PostgreSQL database dump complete" { databases++ }
    $0 == "-- PostgreSQL database cluster dump complete" { ends++ }
    NF && $0 != "--" { last=$0 }
    END { exit !(!in_copy && starts == 1 && ends == 1 && application >= 1 && databases >= 1 &&
                  last == "-- PostgreSQL database cluster dump complete") }
  ' || die 'invalid or incomplete dump'
}

check_schema() {
  local host=$1 target schema owner_table anchor_table anchor_field=id
  for target in "$db" "${other[@]}"; do
    psql -X -Atw -h "$host" -U postgres -d "$target" -v ON_ERROR_STOP=1 \
      -c 'SELECT 1' >/dev/null || die 'required application database unavailable'
  done
  # Do not accept a freshly initialized, empty application database.
  case "$db" in
    postiz) schema="'organization','integration'"; owner_table='"Organization"'; anchor_table=$owner_table ;;
    listmonk) schema="'lists','users'"; owner_table='users'; anchor_table=lists; anchor_field=uuid ;;
    mattermost) schema="'users','teams'"; owner_table=users; anchor_table=teams ;;
  esac
  [[ $(psql -X -Atw -h "$host" -U postgres -d "$db" -v ON_ERROR_STOP=1 \
    -c "SELECT count(DISTINCT lower(tablename)) FROM pg_tables
        WHERE schemaname = 'public' AND lower(tablename) IN ($schema)") == 2 ]] ||
    die 'required application tables unavailable'
  [[ $(psql -X -Atw -h "$host" -U postgres -d "$db" -v ON_ERROR_STOP=1 \
    -c "SELECT EXISTS (SELECT 1 FROM public.$owner_table)") == t ]] ||
    die 'no application owner records'
  # Row counts and numeric IDs can both survive an unintended reset. Compare
  # a stable organization, list UUID or team instead. Do not log the value.
  [[ $(psql -X -Atw -h "$host" -U postgres -d "$db" -v ON_ERROR_STOP=1 \
    -c "SELECT EXISTS (SELECT 1 FROM public.$anchor_table WHERE
        encode(sha256(convert_to($anchor_field::text, 'UTF8')), 'hex') = '$RECOVERY_ANCHOR_SHA256')" \
    2>"$work/anchor.log") == t ]] || die 'account continuity check failed'
}

check_pending() {
  local query
  case "$db" in
    postiz) query="SELECT EXISTS (SELECT 1 FROM public.\"Post\" WHERE \"deletedAt\" IS NULL AND lower(state::text) = 'queue')" ;;
    listmonk) query="SELECT EXISTS (SELECT 1 FROM public.campaigns WHERE lower(status::text) IN ('scheduled','running'))" ;;
    mattermost) return 0 ;;
  esac
  [[ $(psql -X -Atw -h "$work" -U postgres -d "$db" -v ON_ERROR_STOP=1 \
    -c "$query" 2>"$work/pending.log") == f ]] || die 'queued activity needs review'
}

if [[ $2 == backup ]]; then
  check_schema 127.0.0.1
  pg_dumpall -w -h 127.0.0.1 -U postgres | gzip -c >"$dump" || die 'export failed'
  validate
  if [[ $db == mattermost ]]; then
    # One encrypted object keeps the database and file set from different
    # runs from being activated together. Archive only regular files and dirs.
    [[ -d $base/files && ! -L $base/files ]] || die 'file store unavailable'
    find "$base/files" ! -type d ! -type f -print -quit >"$work/unsupported"
    [[ ! -s $work/unsupported ]] || die 'unsupported file store entry'
    # BusyBox tar applies only the final -C to all operands. Build the file
    # part separately so no attachment can replace the database member.
    tar -cf "$work/files.tar" -C "$base" files || die 'attachment archive failed'
    tar -czf "$archive" -C "$work" snapshot.sql.gz files.tar || die 'file archive failed'
  fi
  dated="vault:pg-$(date -u +%Y%m%dT%H%M%S).$suffix"
  rclone copyto --immutable --checksum "$archive" "$dated" || die 'dated upload failed'
  rclone cat "$dated" | cmp - "$archive" || die 'dated copy could not be verified'
  # Existing installations require a baseline. Preserve the dated candidate
  # for review on a missing baseline or a compressed size drop of 15% or more.
  prior=$(rclone ls "$latest") || die 'baseline lookup failed'
  [[ $prior =~ ^[[:blank:]]*([1-9][0-9]*)[[:blank:]]+([^[:blank:]]+)$ &&
    ${BASH_REMATCH[2]} == "latest.$suffix" ]] ||
    die 'baseline missing or ambiguous'
  old=${BASH_REMATCH[1]}
  bytes=$(wc -c <"$archive")
  (( bytes * 100 > old * 85 )) || die 'candidate needs size review'
  rclone copyto --ignore-times "$archive" "$latest" || die 'promotion failed'
  rclone cat "$latest" | cmp - "$archive" || die 'promoted copy could not be verified'
  exit 0
fi

# Never issue SQL against a live server. Stage in a sibling directory on the
# same filesystem and use an isolated Unix socket with TCP disabled.
[[ ! -e "$base/pg/PG_VERSION" && ! -L "$base/pg" ]] || die 'cluster already present'
[[ -d "$base/pg" && -z $(ls -A "$base/pg") ]] || die 'destination is not empty'
rclone copyto "$latest" "$archive" || die 'restore download failed'
if [[ $db == mattermost ]]; then
  [[ -d $base/files && ! -L $base/files && -z $(ls -A "$base/files") ]] ||
    die 'existing file store requires review'
  mkdir "$work/contents"
  chown postgres:postgres "$work" "$work/contents" "$archive"
  "${owner[@]}" tar -xzf "$archive" -C "$work/contents" snapshot.sql.gz files.tar ||
    die 'bundle restore failed'
  [[ -f $work/contents/files.tar && ! -L $work/contents/files.tar ]] || die 'invalid file store'
  "${owner[@]}" tar -xf "$work/contents/files.tar" -C "$work/contents" files ||
    die 'attachment restore failed'
  find "$work/contents" ! -type d ! -type f -print -quit >"$work/unsupported"
  [[ ! -s $work/unsupported && -d $work/contents/files && -f $work/contents/snapshot.sql.gz ]] ||
    die 'invalid attachment archive'
  dump="$work/contents/snapshot.sql.gz"
fi
validate
chown postgres:postgres "$work"
"${owner[@]}" initdb -D "$stage" -U postgres -A trust >/dev/null || die 'initdb failed'
"${owner[@]}" pg_ctl -D "$stage" -l "$work/pg.log" -w start \
  -o "-c listen_addresses='' -c unix_socket_directories=$work -c dynamic_shared_memory_type=mmap" \
  >/dev/null || die 'staging server did not start'
# initdb has already created postgres. Skip only its first CREATE ROLE in
# the global preamble. Keep every later line, including identical COPY data.
gzip -dc "$dump" | awk '
  $1 == "\\connect" { in_db = 1 }
  !in_db && !skipped && $0 == "CREATE ROLE postgres;" { skipped=1; next }
  { print }
' | "${owner[@]}" psql -X -w -h "$work" -U postgres -d postgres -v ON_ERROR_STOP=1 \
  >/dev/null 2>"$work/import.log" || die 'database import failed'
check_schema "$work"
check_pending
"${owner[@]}" pg_ctl -D "$stage" -m fast -w stop >/dev/null || die 'staging shutdown failed'
if [[ $db == mattermost ]]; then
  # Move attachments first. An interruption leaves a nonempty file store
  # that blocks another restore, never an active database missing its files.
  rmdir "$base/files" || die 'file destination changed'
  mv -T "$work/contents/files" "$base/files" || die 'attachment activation failed'
fi
rmdir "$base/pg" || die 'destination changed'
mv -T "$stage" "$base/pg" || die 'activation failed'
