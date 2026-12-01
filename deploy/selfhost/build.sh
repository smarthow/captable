#!/bin/bash
# Manual build of the images for a commit already checked out in /opt/captable/src.
# Pinned pnpm 9.1.2 (repo .tool-versions) because corepack in node 20.11 fails to fetch latest pnpm.
# Normal deploys use ci-deploy.sh, which also tags current/previous and runs migrations.
set -euo pipefail
cd /opt/captable
TAG=$(git -C src rev-parse --short=12 HEAD)
DF=src/deploy/selfhost/Dockerfile.selfhost
docker build --progress=plain -f $DF --target deps -t captable-local:deps-$TAG src
docker build --progress=plain -f $DF --target runner -t captable-local:$TAG src
echo BUILD_DONE $TAG
