#!/bin/bash
# Prepare local development. Never populate the environment with live settings.
set -euo pipefail
cd "$(dirname "$0")/.."
printf '%s\n' 'Preparing Lazynext signup reviews and the private workspace.'
for tool in uv node npm; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        printf 'Install %s first. See README.md.\n' "$tool" >&2
        exit 1
    fi
done
if [[ ! -x .venv/bin/python ]]; then
    uv venv --python 3.12 .venv
fi
uv pip install -e . --python .venv/bin/python
npm ci --prefix worker
npm ci --prefix dashboard
if [[ -z "${BROWSER_EXE:-}" ]]; then
    .venv/bin/python -m playwright install chromium
fi
if [[ -e .env ]]; then
    printf '%s\n' 'Existing settings preserved. Run the isolated tests in a clean checkout without .env.'
else
    printf '%s\n' 'Run make local-test and make site-test. No cloud credentials are required.'
fi
