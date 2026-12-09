#!/bin/sh
# Live site vs GitHub, and deploying to Railway.
#   npm run live      -> which commit is live, and is it the latest?
#   npm run deploy    -> push to GitHub (Railway auto-deploys), then wait until it's live
#   npm run redeploy  -> rebuild the current deploy on Railway (needs the Railway CLI)
URL="${MUNIM_URL:-https://munim-production-a40457a9.up.railway.app}"
cd "$(dirname "$0")/.." || exit 1

live_commit() { curl -s -m 15 "$URL/api/health" | sed -n 's/.*"commit":"\([0-9a-f]*\)".*/\1/p'; }

status() {
  git fetch -q origin 2>/dev/null
  local_head=$(git rev-parse --short=7 HEAD)
  remote=$(git rev-parse --short=7 origin/main)
  live=$(live_commit)
  echo "This Mac : $local_head  $(git log -1 --format=%s HEAD | cut -c1-60)"
  echo "GitHub   : $remote"
  echo "Live     : ${live:-unknown (old build, or site down)}  $URL"
  if [ -n "$(git status --porcelain)" ]; then echo "! Uncommitted changes on this Mac."; fi
  if [ "$local_head" != "$remote" ]; then echo "! This Mac and GitHub differ: run npm run deploy to push."; fi
  if [ -n "$live" ] && [ "$live" = "$remote" ]; then echo "OK: live site is on the latest GitHub commit."
  else echo "Live site is NOT on the latest commit yet (Railway may still be building: wait 2-4 min, or npm run redeploy)."; fi
}

deploy() {
  if [ -n "$(git status --porcelain)" ]; then echo "Commit your changes first (uncommitted files):"; git status --short; exit 1; fi
  git push origin HEAD:main || exit 1
  want=$(git rev-parse --short=7 HEAD)
  echo "Pushed $want. Waiting for Railway to build and switch over (usually 2-4 min)..."
  i=0
  while [ $i -lt 40 ]; do
    live=$(live_commit)
    if [ "$live" = "$want" ]; then echo "Live: $want  $URL"; exit 0; fi
    printf "."; sleep 15; i=$((i+1))
  done
  echo; echo "Not live after 10 min. Check Railway > Deployments for a failed build, or run npm run redeploy."; exit 1
}

redeploy() {
  if ! command -v railway >/dev/null 2>&1; then
    echo "Railway CLI not installed. One-time setup:"
    echo "  npm i -g @railway/cli && railway login && railway link"
    exit 1
  fi
  railway redeploy --yes
}

case "${1:-status}" in
  status) status ;;
  deploy) deploy ;;
  redeploy) redeploy ;;
  *) echo "usage: scripts/deploy.sh [status|deploy|redeploy]"; exit 1 ;;
esac
