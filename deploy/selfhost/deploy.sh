#!/bin/bash
set -euo pipefail
umask 077
D=/opt/captable
# First-time install only. Later deploys are done by ci-deploy.sh (GitHub Actions).
SHA=${1:-origin/main}
mkdir -p $D
cd $D
if [ ! -d src ]; then
  git clone -q https://github.com/smarthow/captable.git src
fi
git -C src fetch -q origin && git -C src checkout -q $SHA
if [ ! -f .env ]; then
  PGPW=$(openssl rand -hex 24); MINIOPW=$(openssl rand -hex 24); NAS=$(openssl rand -base64 32)
  cat > .env <<ENV
# Captable secrets - generated $(date -Is). Mode 600. Do not commit.
POSTGRES_PASSWORD=$PGPW
MINIO_ROOT_USER=captable-admin
MINIO_ROOT_PASSWORD=$MINIOPW
NODE_ENV=production
NEXT_PUBLIC_NODE_ENV=production
NEXT_TELEMETRY_DISABLED=1
DATABASE_URL=postgres://captable:$PGPW@127.0.0.1:15434/captable
NEXTAUTH_SECRET=$NAS
NEXTAUTH_URL=http://localhost:3020
NEXT_PUBLIC_BASE_URL=http://localhost:3020
EMAIL_FROM=captable@workspace.smarthow.com
EMAIL_SERVER=smtp://127.0.0.1:1026
UPLOAD_ENDPOINT=http://127.0.0.1:3021
NEXT_PUBLIC_UPLOAD_DOMAIN=http://127.0.0.1:3021
UPLOAD_REGION=us-east-1
UPLOAD_ACCESS_KEY_ID=captable-admin
UPLOAD_SECRET_ACCESS_KEY=$MINIOPW
UPLOAD_BUCKET_PUBLIC=captable-public-bucket
UPLOAD_BUCKET_PRIVATE=captable-private-bucket
ENV
fi
chmod 600 .env
chmod 700 $D
echo "env ok"
