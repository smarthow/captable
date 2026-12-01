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
| push/merge to `main`, or manual run | `.github/workflows/deploy.yml` | SSH to the VPS with the deploy key; the VPS runs `/opt/captable/ci-deploy.sh <sha>`. One deploy at a time (`deploy-production` concurrency group, no cancel). Then post-deploy smoke tests against the public URL (see below). |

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

## Post-deploy smoke tests

After the SSH deploy succeeds, `deploy.yml` runs `scripts/deploy/smoke.sh "$PUBLIC_URL"` from the runner
against the public URL (through the Cloudflare tunnel and Access). Checks:

| Check | Sent with Access service token? | Pass criteria |
|---|---|---|
| `GET /api/health` | yes | 200, `status: ok`, `version` = deployed SHA (`unknown` only warns until the VPS copy of `ci-deploy.sh` passes `COMMIT_SHA`) |
| `GET /` | yes | 200 HTML on the same host (no redirect to the Access login) |
| `POST /api/mcp` (initialize, no credentials) | **no** | 401 with `WWW-Authenticate: Bearer ... resource_metadata="..."` |
| `GET` the `resource_metadata` URL (RFC 9728) | **no** | 200, `resource` = `$PUBLIC_URL/api/mcp`, non-empty `authorization_servers` |
| `GET /.well-known/oauth-authorization-server` (RFC 8414) | **no** | 200, `issuer` matches, `authorization_endpoint` and `token_endpoint` present |
| `POST` token endpoint with a bogus grant | **no** | 400/401 OAuth error JSON (not an Access redirect) |

The MCP/OAuth checks deliberately skip the service token: an MCP client has no Access credentials, so passing
them proves the bypass below works. Until `REQUIRE_MCP=true`, a missing (404) or Access-blocked `/api/mcp` only
warns; an Access-blocked `/.well-known/*` or token endpoint after a working `/api/mcp` always fails.
The resource/issuer checks assume `NEXT_PUBLIC_BASE_URL` in `/opt/captable/.env` equals `PUBLIC_URL`.

A failing smoke test fails the workflow but does **not** roll back (the deploy key can only pass a SHA to
`ci-deploy.sh`); decide, then use "Manual deploy / rollback" below.

Configuration (GitHub environment `production`):

| Name | Kind | Value |
|---|---|---|
| `PUBLIC_URL` | variable | `https://captable.smarthow.com` — smoke tests are skipped while unset |
| `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET` | secrets | Access service token (below); without them health/UI checks are skipped |
| `REQUIRE_MCP` | variable | `true` once the MCP server is deployed |

Run locally: `CF_ACCESS_CLIENT_ID=... CF_ACCESS_CLIENT_SECRET=... scripts/deploy/smoke.sh https://captable.smarthow.com`

## Cloudflare Access: MCP / OAuth bypass and CI service token

Access protects the whole hostname with an interactive login. That is right for people, but OAuth discovery and
MCP clients (Claude, IDEs, agents) call the server **machine-to-machine without Access cookies**; behind Access
they receive a 302 to `*.cloudflareaccess.com` and fail discovery. These paths authenticate on their own (OAuth
2.1 bearer tokens + PKCE, enforced by the app), so they get a **Bypass** policy. Everything else stays behind Access.

1. **Bypass application** (Zero Trust → Access → Applications → Add → Self-hosted), e.g. "Captable MCP/OAuth",
   with these destinations on the app hostname:
   - `/api/mcp` — MCP endpoint (Streamable HTTP; returns 401 + `WWW-Authenticate` without a token)
   - `/api/oauth/*` — token, dynamic client registration, revocation
   - `/.well-known/oauth-protected-resource*` and `/.well-known/oauth-authorization-server*` — discovery

   Policy: action **Bypass**, include **Everyone**. Path-specific applications take precedence over the
   hostname-wide one. Bypass also skips Access logging for these paths; the app's audit log covers MCP actions.
2. **Keep `/oauth/authorize` behind Access.** It is a browser page: the user passes Access, signs in to Captable
   and approves the client, so only people allowed by Access can grant MCP tokens.
3. If WAF / Bot Fight Mode / Super Bot Fight Mode is enabled, skip challenges for the same paths (clients can't
   solve a JS challenge), and don't cache them (responses send `no-store`; check no Cache Rule overrides it).
4. **CI service token**: Access → Service credentials → Service Tokens → create `captable-ci-smoke`. On the
   main (hostname-wide) application add a policy with action **Service Auth**, include → Service Token →
   `captable-ci-smoke`. Save its Client ID / Secret as `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET` in the
   `production` environment. Rotate it like the deploy key (new token, update secrets, delete the old one).
5. Verify from outside: `curl -si -X POST https://captable.smarthow.com/api/mcp` must return the app's 401 with
   `WWW-Authenticate`, not a 302 to `cloudflareaccess.com`.

REST API clients (`/api/v1/*`, bearer access tokens) are in the same situation; add `/api/v1/*` to the bypass
application only if external API clients need access.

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
