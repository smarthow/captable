#!/bin/bash
# Daily Captable backup: Postgres dump + object storage copy. Retention 14 days.
set -euo pipefail
umask 077
B=/opt/captable/backups; TS=$(date +%Y%m%d-%H%M%S); D=$B/$TS
mkdir -p "$D"
docker exec captable-postgres pg_dump -U captable -d captable -Fc > "$D/captable.pgdump"
test -s "$D/captable.pgdump"
# Local MinIO volume (kept while MinIO exists)
if docker volume inspect captable_miniodata >/dev/null 2>&1; then
  docker run --rm --entrypoint sh -v captable_miniodata:/data:ro -v "$D":/out postgres:15-alpine -c 'cd /data && tar czf /out/minio-data.tgz .'
fi
# R2 copy, enabled by R2_BACKUP=1 in .env
if grep -q '^R2_BACKUP=1' /opt/captable/.env; then
  set -a; . /opt/captable/.env; set +a
  mkdir -p "$D/r2"
  docker run --rm --entrypoint sh -e MC_HOST_r2="https://${UPLOAD_ACCESS_KEY_ID}:${UPLOAD_SECRET_ACCESS_KEY}@${UPLOAD_ENDPOINT#https://}" -v "$D/r2":/out \
    minio/mc@sha256:a7fe349ef4bd8521fb8497f55c6042871b2ae640607cf99d9bede5e9bdf11727 \
    -c "mc mirror --quiet r2/$UPLOAD_BUCKET_PRIVATE /out/$UPLOAD_BUCKET_PRIVATE && mc mirror --quiet r2/$UPLOAD_BUCKET_PUBLIC /out/$UPLOAD_BUCKET_PUBLIC"
fi
find "$B" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +14 -exec rm -rf {} +
echo "$(date -Is) backup ok $D $(du -sh "$D" | cut -f1)"
