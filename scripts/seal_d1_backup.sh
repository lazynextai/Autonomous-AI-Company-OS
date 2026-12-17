#!/usr/bin/env bash
# Used only by the recovery workflow. Never put the raw export in the checkout.
set -euo pipefail
umask 077

die() { printf '%s\n' "$1" >&2; exit 1; }
[[ ${RUNNER_TEMP:-} == /* && -d "$RUNNER_TEMP" ]] || die "Missing runner temporary directory"
out="$RUNNER_TEMP/company.sql.age"
[[ ! -e "$out" && ! -L "$out" ]] || die "Output already exists"
[[ $# == 1 && ( $1 == sample || $1 == live ) ]] || die "Choose sample or live"
work="$(mktemp -d "$RUNNER_TEMP/d1-private.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
trap 'exit 1' HUP INT TERM

# Check the recipient before requesting any data. A variable change alone
# cannot redirect a backup. Rotation also requires a reviewed fingerprint.
recipient="$(printf '%s' "${D1_BACKUP_RECIPIENT:-}" | tr -d '\r\n')"
[[ -n "$recipient" && "$recipient" == age1* ]] || die "Missing public recipient"
fingerprint="$(printf '%s' "$recipient" | sha256sum | cut -d' ' -f1)"
[[ "$fingerprint" == "${D1_RECIPIENT_SHA256:-}" ]] || die "Wrong public recipient"
age -r "$recipient" -o "$work/check" < /dev/null || die "Cannot encrypt with this recipient"

export_file="$work/export.sql"
if [[ $1 == live ]]; then
  [[ -n ${CLOUDFLARE_API_TOKEN:-} && -n ${CLOUDFLARE_ACCOUNT_ID:-} ]] || die "Missing export credentials"
  cd "$(dirname "$0")/../worker"
  # Provider diagnostics may contain sensitive URLs. Keep them in the private
  # directory and fail the job without copying them to the build log.
  ./node_modules/.bin/wrangler d1 export ai-company-db --remote --output "$export_file" \
    > "$work/export.log" 2>&1 || die "D1 export failed"
else
  printf '%s\n' '-- Lazynext recovery rehearsal' > "$export_file"
fi
[[ -f "$export_file" && ! -L "$export_file" && -s "$export_file" ]] || die "Missing or empty export"
age -r "$recipient" -o "$work/sealed" "$export_file"
[[ -f "$work/sealed" && ! -L "$work/sealed" && $(head -c 21 "$work/sealed") == age-encryption.org/v1 ]] || die "Invalid encrypted output"
mv "$work/sealed" "$out"
