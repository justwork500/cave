#!/usr/bin/env bash
# Backs up CAVE: data, config, secrets and .env into one private archive. Run it from the repository root:
#   deploy/backup.sh [--to DIR] [--no-stop]
# CAVE stops for a few seconds so the database is copied whole, then starts again (even if the copy fails).
# --no-stop skips that; use it only if you accept a database that may need recovery on restore.
# The archive holds passwords and the host key: keep it as private as the machine itself.
# Test hook: CAVE_INSTALL_ROOT (the folder to back up, default the repository root).
set -euo pipefail

DEST="."
STOP=1
say() { printf '%s\n' "$*"; }
die() { printf 'backup.sh: %s\n' "$*" >&2; exit 1; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --to) DEST="${2:?--to needs a folder}"; shift 2 ;;
    --no-stop) STOP=0; shift ;;
    -h|--help) sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $1 (try --help)" ;;
  esac
done

ROOT="${CAVE_INSTALL_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
cd "$ROOT"
for p in data config secrets .env; do [[ -e $p ]] || die "$p is missing in $ROOT: is this a CAVE folder?"; done
mkdir -p "$DEST"
OUT="$(cd "$DEST" && pwd)/cave-backup-$(date +%Y%m%d-%H%M%S).tgz"

as_root() { if [[ $(id -u) -eq 0 ]]; then "$@"; else sudo "$@"; fi; }
restart() { [[ $STOP -eq 1 ]] && docker compose up -d >/dev/null; return 0; }
if [[ $STOP -eq 1 ]]; then
  trap restart EXIT
  docker compose stop cave >/dev/null
fi

umask 077
# The archive is created by this shell (umask 077, noclobber), never by tar running as root, so a pre-made
# file or symlink at that path cannot be followed; it is owned by you from the start.
[[ -e $OUT || -L $OUT ]] && die "$OUT already exists; not overwriting it"
set -o noclobber
as_root tar czf - data config secrets .env > "$OUT"
set +o noclobber
tar tzf "$OUT" | grep -q '^data/cave.db$' || die "the archive has no data/cave.db: it was not saved"
say "Backup saved: $OUT ($(du -h "$OUT" | cut -f1))"