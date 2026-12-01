#!/bin/bash
# Captable CI deploy - run on the VPS as the forced command of the GitHub Actions deploy key:
#   command="/opt/captable/ci-deploy.sh",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty ssh-ed25519 ... captable-gha-deploy
# The only input is the commit SHA, passed as the SSH command (SSH_ORIGINAL_COMMAND).
# The commit must be reachable from origin/main of https://github.com/smarthow/captable.
#
# Steps: lock -> fetch+checkout -> build images -> backup -> migrate -> recreate app -> health check.
# On a failure after the app was touched, rolls back to the previous image (captable-local:previous).
# Note: Prisma migrations are forward-only; a rollback restores the old image, not the old schema.
#       The pre-deploy backup in /opt/captable/backups is the way back for the data.
#
# Installed copy: /opt/captable/ci-deploy.sh (root, 700). It is NOT updated automatically from the
# repo (a push to main must not be able to change what root runs); reinstall manually after review.
set -euo pipefail
umask 077
D=/opt/captable
REPO=https://github.com/smarthow/captable.git
LOG=$D/deploy-logs; mkdir -p "$LOG"
SHA="${SSH_ORIGINAL_COMMAND:-${1:-}}"
SHA="${SHA#deploy }"
if ! [[ "$SHA" =~ ^[0-9a-f]{40}$ ]]; then echo "usage: ci-deploy.sh <40-char commit sha>" >&2; exit 2; fi
exec 9>"$D/.deploy.lock"
flock -w 1800 9 || { echo "another deploy is running" >&2; exit 3; }
exec > >(tee -a "$LOG/$(date +%Y%m%d-%H%M%S)-${SHA:0:12}.log") 2>&1
TAG=${SHA:0:12}
cd "$D"
echo "== $(date -Is) deploy $SHA"

# 1. source
git -C src remote set-url origin "$REPO"
git -C src fetch -q --prune origin +refs/heads/main:refs/remotes/origin/main
git -C src cat-file -e "$SHA^{commit}" || git -C src fetch -q origin "$SHA"
git -C src merge-base --is-ancestor "$SHA" origin/main || { echo "commit $SHA is not on main" >&2; exit 4; }
git -C src -c advice.detachedHead=false checkout -q -f --detach "$SHA"
git -C src clean -qfdx -e node_modules
DF=src/deploy/selfhost/Dockerfile.selfhost
[ -f "$DF" ] || DF=$D/Dockerfile.selfhost

# 2. build (app keeps serving the old image meanwhile)
BL="$LOG/build-$TAG.log"
build() { docker build --progress=plain -f "$DF" --build-arg COMMIT_SHA="$SHA" --target "$1" -t "$2" src >>"$BL" 2>&1 || { tail -n 60 "$BL"; echo "build failed ($1)"; exit 5; }; }
: >"$BL"; build deps captable-local:deps-$TAG; build runner captable-local:$TAG
echo "built captable-local:$TAG"

PREV_IMG=$(docker inspect --format '{{.Image}}' captable-app 2>/dev/null || true)
PREV_DEPS=$(docker image inspect --format '{{.Id}}' captable-local:deps-current 2>/dev/null || true)

health() {
  for i in $(seq 1 30); do
    # /api/health returns 200 only when the app is up AND the database answers (503 otherwise).
    code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' http://127.0.0.1:3020/api/health || true)
    # Images built before /api/health existed (e.g. a rollback target): fall back to the login page.
    if [ "$code" = 404 ]; then
      code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' http://127.0.0.1:3020/login || true)
    fi
    case "$code" in 2??|3??) echo "health ok ($code)"; return 0;; esac
    sleep 3
  done
  echo "health FAILED (last code ${code:-none})"; return 1
}
rollback() {
  echo "!! rolling back"
  if [ -n "$PREV_IMG" ]; then
    docker tag "$PREV_IMG" captable-local:current
    [ -n "$PREV_DEPS" ] && docker tag "$PREV_DEPS" captable-local:deps-current
    docker compose up -d --no-deps --force-recreate app
    health || echo "!! app unhealthy after rollback - manual action needed"
  fi
  exit 1
}

# 3. backup before touching the database
./backup.sh

# 4. migrate + switch
if [ -n "$PREV_IMG" ]; then docker tag "$PREV_IMG" captable-local:previous; fi
docker tag captable-local:deps-$TAG captable-local:deps-current
docker tag captable-local:$TAG captable-local:current
docker compose up --no-deps --force-recreate --abort-on-container-exit --exit-code-from migrate migrate || rollback
docker compose up -d --no-deps --force-recreate app || rollback
health || rollback

# keep the previous image from the daily `docker image prune -a` (images used by a container are kept)
docker rm -f captable-rollback-hold >/dev/null 2>&1 || true
docker create --name captable-rollback-hold --network none captable-local:previous true >/dev/null 2>&1 || true
echo "$SHA" > "$D/deployed.sha"
# drop older per-commit tags (keep this one); untagged layers go with the nightly prune
docker images --format '{{.Repository}}:{{.Tag}}' captable-local | grep -Ev ":(current|deps-current|previous|$TAG|deps-$TAG)$" | xargs -r docker rmi >/dev/null 2>&1 || true
find "$LOG" -type f -mtime +30 -delete
echo "== $(date -Is) deployed $SHA"
