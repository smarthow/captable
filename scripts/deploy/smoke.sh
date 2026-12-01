#!/usr/bin/env bash
# Post-deploy smoke tests against the public URL. Usage: smoke.sh <base-url>
#
# The app sits behind Cloudflare Access, so the checks come in two groups:
#  1. App (health + UI): sent WITH the Access service-token headers. Skipped,
#     with a notice, when CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET are unset.
#  2. MCP + OAuth: sent WITHOUT Access headers, the way a real MCP client would
#     call them. This proves the Access bypass for /api/mcp, /api/oauth/* and
#     /.well-known/* is in place (see deploy/selfhost/README.md).
#
# Env:
#   EXPECTED_VERSION  commit SHA that /api/health must report ("unknown" only warns)
#   CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET  Cloudflare Access service token
#   REQUIRE_MCP       "true" to fail when the MCP endpoint is missing or blocked
#                     (default: warn and skip)
#   SMOKE_ATTEMPTS    health polling attempts (default 10)
#   SMOKE_DELAY       seconds between attempts (default 6)
set -euo pipefail

BASE_URL="${1:?usage: smoke.sh <base-url>}"
BASE_URL="${BASE_URL%/}"
ATTEMPTS="${SMOKE_ATTEMPTS:-10}"
DELAY="${SMOKE_DELAY:-6}"
REQUIRE_MCP="${REQUIRE_MCP:-false}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

log() { printf '%s\n' "$*"; }
fail() { printf '::error::smoke: %s\n' "$*"; exit 1; }
warn() { printf '::warning::smoke: %s\n' "$*"; }
notice() { printf '::notice::smoke: %s\n' "$*"; }

ACCESS_HEADERS=()
if [[ -n "${CF_ACCESS_CLIENT_ID:-}" && -n "${CF_ACCESS_CLIENT_SECRET:-}" ]]; then
  ACCESS_HEADERS=(-H "CF-Access-Client-Id: ${CF_ACCESS_CLIENT_ID}" -H "CF-Access-Client-Secret: ${CF_ACCESS_CLIENT_SECRET}")
fi

# req <name> <curl args...>: one request without following redirects.
# Writes $TMP/<name>.body and $TMP/<name>.headers, prints the HTTP status
# (000 on network errors) or "access" when Cloudflare Access intercepted it.
req() {
  local name="$1"
  shift
  local code
  code="$(curl -sS --max-time 20 -o "$TMP/$name.body" -D "$TMP/$name.headers" -w '%{http_code}' "$@" 2>/dev/null)" || code=000
  if [[ "$code" == 3?? ]] && grep -qiE '^location: https?://[^/]*cloudflareaccess\.com' "$TMP/$name.headers"; then
    echo access
  else
    echo "$code"
  fi
}

header() { grep -i "^$2:" "$TMP/$1.headers" | head -n1 | cut -d: -f2- | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//'; }

# ---------------------------------------------------------------- 1. app
if [[ ${#ACCESS_HEADERS[@]} -eq 0 ]]; then
  notice "CF_ACCESS_CLIENT_ID/SECRET not set; skipping health and UI checks behind Cloudflare Access."
else
  log "→ GET $BASE_URL/api/health (expect version ${EXPECTED_VERSION:-any})"
  ok=false
  for i in $(seq 1 "$ATTEMPTS"); do
    code="$(req health "${ACCESS_HEADERS[@]}" -H 'Accept: application/json' "$BASE_URL/api/health")"
    [[ "$code" == access ]] && fail "Cloudflare Access rejected the service token (check the Service Auth policy and the token)"
    status="$(jq -r '.status // empty' "$TMP/health.body" 2>/dev/null || true)"
    version="$(jq -r '.version // empty' "$TMP/health.body" 2>/dev/null || true)"
    if [[ "$code" == 200 && "$status" == ok ]]; then
      if [[ -z "${EXPECTED_VERSION:-}" || "$version" == "$EXPECTED_VERSION" ]]; then
        ok=true
        break
      fi
      if [[ "$version" == unknown ]]; then
        warn "/api/health reports version 'unknown' (installed ci-deploy.sh does not pass COMMIT_SHA yet)"
        ok=true
        break
      fi
    fi
    log "  attempt $i/$ATTEMPTS: http=$code status=${status:-?} version=${version:-?}"
    sleep "$DELAY"
  done
  $ok || fail "/api/health did not report status=ok${EXPECTED_VERSION:+ with version $EXPECTED_VERSION}"
  log "  ok (version ${version:-?})"

  log "→ GET $BASE_URL/ (UI)"
  code="$(curl -sS -L --max-time 30 "${ACCESS_HEADERS[@]}" -o "$TMP/ui.body" -w '%{http_code} %{url_effective}' "$BASE_URL/" 2>/dev/null)" || code="000 -"
  final_url="${code#* }"
  code="${code%% *}"
  [[ "$final_url" == "$BASE_URL"* ]] || fail "UI redirected off-site to $final_url (Cloudflare Access login?)"
  [[ "$code" == 200 ]] || fail "UI returned HTTP $code"
  grep -qi '<html' "$TMP/ui.body" || fail "UI response is not an HTML document"
  log "  ok"
fi

# ---------------------------------------------------------------- 2. MCP + OAuth (public)
mcp_unavailable() {
  if [[ "$REQUIRE_MCP" == true ]]; then fail "$1"; fi
  warn "$1 (MCP checks skipped; set REQUIRE_MCP=true once the MCP server is deployed)"
  log "smoke: done (MCP skipped)"
  exit 0
}

log "→ POST $BASE_URL/api/mcp without credentials (expect 401 + WWW-Authenticate)"
code="$(req mcp -X POST -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"1"}}}' \
  "$BASE_URL/api/mcp")"
case "$code" in
  access) mcp_unavailable "Cloudflare Access intercepts /api/mcp; add the bypass application described in deploy/selfhost/README.md" ;;
  404) mcp_unavailable "/api/mcp not found (404)" ;;
  401) ;;
  *) fail "/api/mcp without credentials returned HTTP $code (expected 401)" ;;
esac
www_auth="$(header mcp WWW-Authenticate)"
[[ "$www_auth" =~ ^[Bb]earer ]] || fail "401 from /api/mcp lacks a Bearer WWW-Authenticate challenge"
prm_url="$(printf '%s' "$www_auth" | sed -nE 's/.*resource_metadata="([^"]+)".*/\1/p')"
[[ -n "$prm_url" ]] || fail "WWW-Authenticate has no resource_metadata parameter: $www_auth"
log "  ok"

log "→ GET $prm_url (RFC 9728 protected resource metadata)"
code="$(req prm -H 'Accept: application/json' "$prm_url")"
[[ "$code" == access ]] && fail "Cloudflare Access intercepts /.well-known/*; add the bypass (deploy/selfhost/README.md)"
[[ "$code" == 200 ]] || fail "protected resource metadata returned HTTP $code"
jq -e --arg res "$BASE_URL/api/mcp" \
  '.resource == $res and (.authorization_servers | type == "array" and length > 0)' "$TMP/prm.body" >/dev/null ||
  fail "protected resource metadata: resource must be $BASE_URL/api/mcp and authorization_servers non-empty"
log "  ok"

issuer="$(jq -r '.authorization_servers[0]' "$TMP/prm.body")"
issuer="${issuer%/}"
# RFC 8414 §3.1: the well-known segment goes between the host and the issuer path.
origin="$(printf '%s' "$issuer" | sed -E 's#^(https?://[^/]+).*#\1#')"
as_url="$origin/.well-known/oauth-authorization-server${issuer#"$origin"}"
log "→ GET $as_url (RFC 8414 authorization server metadata)"
code="$(req as -H 'Accept: application/json' "$as_url")"
[[ "$code" == access ]] && fail "Cloudflare Access intercepts /.well-known/*; add the bypass (deploy/selfhost/README.md)"
[[ "$code" == 200 ]] || fail "authorization server metadata returned HTTP $code"
jq -e --arg iss "$issuer" \
  '.issuer == $iss and (.authorization_endpoint | type == "string") and (.token_endpoint | type == "string")' \
  "$TMP/as.body" >/dev/null || fail "authorization server metadata: issuer must be $issuer, with authorization_endpoint and token_endpoint"
log "  ok"

token_endpoint="$(jq -r '.token_endpoint' "$TMP/as.body")"
log "→ POST $token_endpoint with an invalid grant (expect an OAuth error, not Cloudflare Access)"
code="$(req token -X POST -H 'Content-Type: application/x-www-form-urlencoded' --data 'grant_type=smoke_test' "$token_endpoint")"
[[ "$code" == access ]] && fail "Cloudflare Access intercepts the token endpoint; add the /api/oauth bypass (deploy/selfhost/README.md)"
[[ "$code" == 400 || "$code" == 401 ]] || fail "token endpoint returned HTTP $code (expected 400/401)"
jq -e '.error | type == "string"' "$TMP/token.body" >/dev/null || fail "token endpoint did not return an OAuth error JSON"
log "  ok"

log "smoke: all checks passed"
