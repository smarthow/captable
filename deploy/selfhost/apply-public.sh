#!/bin/bash
# Finish Captable public setup after the Cloudflare dashboard steps.
# Usage:
#   ./apply-public.sh url    -> NEXTAUTH_URL/NEXT_PUBLIC_BASE_URL = https://captable.smarthow.com, recreate app
#   ./apply-public.sh r2     -> needs /opt/captable/.env.r2 (mode 600) with R2_ENDPOINT, R2_ACCESS_KEY_ID,
#                               R2_SECRET_ACCESS_KEY, R2_BUCKET_PRIVATE, R2_BUCKET_PUBLIC, R2_PUBLIC_URL;
#                               copies MinIO objects to R2, switches UPLOAD_* to R2, recreates app
#   ./apply-public.sh smtp   -> needs /opt/captable/.env.smtp (mode 600) with CF_EMAIL_TOKEN (Email Sending: Edit);
#                               switches EMAIL_SERVER to Cloudflare SMTP (smtps://smtp.mx.cloudflare.net:465), recreates app
set -euo pipefail
umask 077
cd /opt/captable
MC=minio/mc@sha256:a7fe349ef4bd8521fb8497f55c6042871b2ae640607cf99d9bede5e9bdf11727
setkv(){ k=$1; v=$2; if grep -q "^$k=" .env; then python3 - "$k" "$v" <<'PY'
import sys
k,v=sys.argv[1],sys.argv[2]
L=open('.env').read().splitlines()
L=[f"{k}={v}" if l.startswith(k+"=") else l for l in L]
open('.env','w').write("\n".join(L)+"\n")
PY
else echo "$k=$v" >> .env; fi; }
cp -p .env ".env.bak-$(date +%Y%m%d-%H%M%S)"
case "${1:-}" in
  url)
    setkv NEXTAUTH_URL https://captable.smarthow.com
    setkv NEXT_PUBLIC_BASE_URL https://captable.smarthow.com ;;
  r2)
    set -a; . ./.env; . ./.env.r2; set +a
    docker run --rm --network captable_default --entrypoint sh \
      -e MC_HOST_local="http://${MINIO_ROOT_USER}:${MINIO_ROOT_PASSWORD}@minio:9000" \
      -e MC_HOST_r2="https://${R2_ACCESS_KEY_ID}:${R2_SECRET_ACCESS_KEY}@${R2_ENDPOINT#https://}" $MC \
      -c "mc mirror --overwrite local/captable-private-bucket r2/$R2_BUCKET_PRIVATE && mc mirror --overwrite local/captable-public-bucket r2/$R2_BUCKET_PUBLIC && mc ls -r r2/$R2_BUCKET_PRIVATE | wc -l"
    setkv UPLOAD_ENDPOINT "$R2_ENDPOINT"
    setkv UPLOAD_REGION auto
    setkv UPLOAD_ACCESS_KEY_ID "$R2_ACCESS_KEY_ID"
    setkv UPLOAD_SECRET_ACCESS_KEY "$R2_SECRET_ACCESS_KEY"
    setkv UPLOAD_BUCKET_PRIVATE "$R2_BUCKET_PRIVATE"
    setkv UPLOAD_BUCKET_PUBLIC "$R2_BUCKET_PUBLIC"
    setkv NEXT_PUBLIC_UPLOAD_DOMAIN "$R2_PUBLIC_URL"
    setkv R2_BACKUP 1 ;;
  smtp)
    set -a; . ./.env.smtp; set +a
    setkv EMAIL_SERVER "smtps://api_token:${CF_EMAIL_TOKEN}@smtp.mx.cloudflare.net:465"
    setkv EMAIL_FROM captable@workspace.smarthow.com ;;
  *) echo "usage: $0 url|r2|smtp"; exit 2 ;;
esac
chmod 600 .env
docker compose up -d --no-deps --force-recreate app
sleep 15
curl -s -o /dev/null -w "app local: %{http_code}\n" http://127.0.0.1:3020/login
