#!/usr/bin/env bash
# Deploys the committed state (HEAD) to prod, and only forwards.
#
#   scripts/deploy.sh [--dry-run] [--first]
#
# Prod keeps the commit it runs in REVISION. If HEAD does not contain that commit, somebody else's
# work would be rolled back, so this refuses with exit 3. --first is for a prod without REVISION.
set -euo pipefail
cd "$(dirname "$0")/.."

HOST=${DEPLOY_HOST-root@192.168.2.22}
DIR=${DEPLOY_DIR:-/opt/zombiesim}
SSH=${DEPLOY_SSH:-ssh}
URL=${DEPLOY_URL:-https://kreppen.skripnik.de/zombiesim/}

dry=0 first=0
for arg in "$@"; do
  case $arg in
    --dry-run) dry=1 ;;
    --first) first=1 ;;
    *) echo "usage: scripts/deploy.sh [--dry-run] [--first]" >&2; exit 2 ;;
  esac
done

fail() { echo "deploy: $1" >&2; exit "${2:-1}"; }

head=$(git rev-parse HEAD)
lock=0 tmp=
cleanup() {
  [[ -z $tmp ]] || rm -rf "$tmp"
  (( ! lock )) || "$SSH" "$HOST" "rmdir '$DIR/.deploying'" || true
}
trap cleanup EXIT
if (( ! dry )); then
  # Two at once would both find that they may go ahead. A lock older than half an hour is forgotten.
  "$SSH" "$HOST" "cd '$DIR' && { find .deploying -maxdepth 0 -mmin +30 -exec rmdir {} + 2>/dev/null; mkdir .deploying; }" \
    || fail "cannot reach prod, or another deploy is running (.deploying)"
  lock=1
fi

live=$("$SSH" "$HOST" "if [ -e '$DIR/REVISION' ]; then cat '$DIR/REVISION'; else echo none; fi") \
  || fail "cannot reach prod"

if [[ $live == none ]]; then
  (( first )) || fail "prod has no REVISION, so nobody knows what it runs. When everything on it is committed here: --first" 3
elif ! git merge-base --is-ancestor "$live" "$head" 2>/dev/null; then
  fail "prod runs ${live:0:12}, which ${head:0:12} does not contain. Pull first, or have the session that deployed it push." 3
fi

[[ -z $(git status --porcelain) ]] || echo "deploy: uncommitted changes stay here, only ${head:0:12} goes out" >&2

tmp=$(mktemp -d)
chmod 755 "$tmp"      # rsync hands its mode on to the folder on prod
git archive "$head" | tar -x -C "$tmp"
echo "$head" > "$tmp/COMMIT"   # goes into the image: server/version.js

# Compared by content: every file of an archive carries the time of the commit.
options=(-rlpzc --delete)
for keep in data dist node_modules source .claude .env REVISION .deploying; do options+=(--exclude "/$keep"); done
(( dry )) && options+=(-n --itemize-changes)
rsync "${options[@]}" "$tmp/" "${HOST:+$HOST:}$DIR/" || fail "copying failed"
if (( dry )); then echo "dry run: ${live:0:12} -> ${head:0:12}, nothing changed"; exit 0; fi

"$SSH" "$HOST" "cd '$DIR' && docker compose up -d --build" || fail "the build failed, prod keeps running the old one"
# Before asking whether it answers: this is what prod runs now, working or not.
"$SSH" "$HOST" "echo $head > '$DIR/REVISION'" || fail "deployed, but REVISION could not be written"

for (( i = 0; i < 20; i++ )); do
  if curl -fsS -o /dev/null --max-time 10 "$URL" 2>/dev/null; then
    echo "deployed ${head:0:12}, $URL answers"
    exit 0
  fi
  sleep "${DEPLOY_WAIT:-3}"
done
fail "deployed ${head:0:12}, but $URL does not answer"
