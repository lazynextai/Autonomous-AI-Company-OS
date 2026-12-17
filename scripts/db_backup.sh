#!/usr/bin/env bash
# Use the same reviewed recipient and encryption path as the weekly job.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
python=python3
if [[ -x .venv/bin/python ]]; then python=.venv/bin/python; fi
exec "$python" -I -B scripts/local_d1_backup.py "$@"
