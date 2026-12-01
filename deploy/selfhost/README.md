# Captable self-hosted (SmartHow) — deploy & CI/CD

Production runs on the Hostinger VPS (`/opt/captable`, compose project `captable`) and is published at
https://captable.smarthow.com through the Cloudflare tunnel, behind Cloudflare Access.
Secrets live only in `/opt/captable/.env` (mode 600) on the VPS — never in this repo.

**The VPS is the only deploy target.** Upstream's Fly.io setup (`fly.toml`, Fly staging/release workflows) and
Docker Hub release were removed from this fork. `docker/Dockerfile` + root `compose.yml` remain only for local dev.

## Flow

| When | Workflow | What happens |
|---|---|---|
| PR to `main` | `.github/workflows/ci.yml` | `Lint & typecheck` (biome check on the files the PR changes — upstream main has ~100 old lint errors — plus `tsc --noEmit` on everything) and `Docker build` (this `Dockerfile.selfhost`, target `runner`). Both are required checks. |
| push/merge to `main`, or manual run | `.github/workflows/deploy.yml` | SSH to the VPS with the deploy key; the VPS runs `/opt/captable/ci-deploy.sh <sha>`. One deploy at a time (`deploy-production` concurrency group, no cancel). |

`main` is protected: changes go through a PR and both CI checks must pass (admins can bypass).

## ci-deploy.sh (on the VPS)

1. `flock` so deploys never overlap; validates the input is a 40-char SHA that is on `origin/main`.
2. Fetches `https://github.com/smarthow/captable` into `/opt/captable/src` and checks out the SHA.
3. Builds `captable-local:deps-<sha12>` and `captable-local:<sha12>` while the old app keeps serving.
4. Runs `backup.sh` (pg_dump + MinIO/R2 copy into `/opt/captable/backups`).
5. Retags `current` → `previous`, new image → `current` / `deps-current`, runs `migrate`
   (`prisma migrate deploy`), recreates `app`.
6. Health check `http://127.0.0.1:3020/api/health` (200 only when the app is up and Postgres answers; falls
   back to `/login` for images that predate that route; ~90 s). On failure: retags `previous` → `current`,
   recreates `app` and the job fails.
   Prisma migrations are forward-only: a rollback restores the old image, not the old schema. Use the
   pre-deploy backup if a migration has to be undone.
7. Keeps `previous` alive with a stopped `captable-rollback-hold` container (the host's nightly
   `docker image prune -a` only removes images no container uses). Logs: `/opt/captable/deploy-logs/`.

The installed `/opt/captable/ci-deploy.sh` is **not** auto-updated from the repo (a push to `main` must not
change what root runs). After changing `deploy/selfhost/ci-deploy.sh`, review and copy it by hand:

    scp deploy/selfhost/ci-deploy.sh root@VPS:/opt/captable/ci-deploy.sh && ssh root@VPS chmod 700 /opt/captable/ci-deploy.sh

`compose.yaml`, `apply-public.sh`, `backup.sh` are copies of what is installed in `/opt/captable`; same rule.

## Health endpoint

`GET /api/health` → `{ status, version, timestamp, checks: { database: { status, latencyMs } } }`, HTTP 200 when
healthy and 503 when Postgres is unreachable or slower than 2 s (no error details are exposed). `version` is the
commit SHA the image was built from (`COMMIT_SHA` build arg → `APP_VERSION`). It is excluded from the request
logging middleware so probes don't flood the logs.

    ssh root@VPS 'curl -s http://127.0.0.1:3020/api/health'

## Deploy key & secrets

- Dedicated ed25519 key `captable-gha-deploy`, in root's `authorized_keys` restricted to
  `command="/opt/captable/ci-deploy.sh",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty`.
  The SSH command string is only used as the SHA argument; anything else is rejected.
- GitHub environment `production` (deployments only from `main`) holds the secrets
  `VPS_SSH_KEY`, `VPS_HOST`, `VPS_KNOWN_HOSTS`.
- Rotate: generate a new key, replace the `captable-gha-deploy` line in `/root/.ssh/authorized_keys`,
  `gh secret set VPS_SSH_KEY -R smarthow/captable --env production < newkey`.

## Other scripts

- `deploy.sh` — first-time install only (clone + generate `.env`).
- `build.sh` — manual image build of what is checked out in `src`.
- `apply-public.sh url|r2|smtp` — switch to public URL / Cloudflare R2 / Cloudflare Email (sender
  `captable@workspace.smarthow.com`). Recreates `app` with the `current` image.
- `backup.sh` + `captable-backup.cron` — daily backup 03:30 UTC (00:30 BRT), 14-day retention.

## Manual deploy / rollback

    gh workflow run deploy.yml -R smarthow/captable            # redeploy main
    ssh root@VPS 'cd /opt/captable && docker tag captable-local:previous captable-local:current && docker compose up -d --no-deps --force-recreate app'
