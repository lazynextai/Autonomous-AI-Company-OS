#!/bin/zsh -f
# Start the signed-in owner's local release menu. No daemon or standing grant.
emulate -L zsh
setopt ERR_EXIT PIPE_FAIL NO_UNSET
umask 077
unset NODE_OPTIONS NODE_PATH PYTHONPATH PYTHONHOME CDPATH
root=${0:A:h:h}
cd "$root"
path=(/opt/homebrew/bin /usr/local/bin /usr/bin /bin /usr/sbin /sbin)
node_dirs=("$HOME"/.local/share/fnm/node-versions/v24.*/installation/bin(Nn))
if (( ${#node_dirs} )); then
  path=("$node_dirs[-1]" $path)
fi
if [[ ! -x .venv/bin/python || ! -f .env || -L .env || ! -f verification/publish/__main__.py ]] ||
   ! command -v gh > /dev/null || ! command -v git > /dev/null || [[ $(node -v) != v24.* ]]; then
  print -u2 "The company installation is incomplete. No release was started."
  exit 1
fi
export PYTHONNOUSERSITE=1 PYTHONDONTWRITEBYTECODE=1
if [[ "$#" == 1 && "$1" == --check-install ]]; then
  .venv/bin/python -c 'from verification.publish.__main__ import HISTORY,TOP,execute
from verification.publish.source import GIT_URL,tool
import os
cfg=TOP/".env"
if cfg.stat().st_mode & 0o077 or cfg.stat().st_uid!=os.getuid() or tool(["git","remote","get-url","origin"],TOP)!=GIT_URL:
    raise SystemExit("Review project settings. No release started.")
print("Lazynext publisher installed. No changes made.")'
  exit 0
fi
if (( $# )); then
  print -u2 "Open this file without arguments to review a release."
  exit 1
fi
print "Lazynext releases"
print "Keep this window open until the checks finish."
exec /usr/bin/caffeinate -i .venv/bin/python -m verification.publish menu
