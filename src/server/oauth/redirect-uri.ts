/**
 * Redirect URI policy (OAuth 2.1 §2.3.1, RFC 8252 for native apps).
 *
 * - https:// URIs on any host.
 * - http:// only on loopback hosts (localhost, 127.0.0.1, [::1]).
 * - Private-use custom schemes (e.g. `cursor://…`) for native apps, except a
 *   denylist of schemes that can execute code or read local data.
 * - Never a fragment.
 *
 * Matching is exact string comparison, except that for loopback http
 * redirect URIs the port is ignored (RFC 8252 §7.3).
 */

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const BLOCKED_SCHEMES = new Set([
  "javascript:",
  "data:",
  "file:",
  "vbscript:",
  "about:",
  "blob:",
  "ftp:",
  "ws:",
  "wss:",
]);

export function isLoopbackHttp(url: URL): boolean {
  return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
}

export function validateRedirectUri(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "redirect_uri must be an absolute URI";
  }
  if (url.hash || value.includes("#")) {
    return "redirect_uri must not contain a fragment";
  }
  if (BLOCKED_SCHEMES.has(url.protocol)) {
    return `redirect_uri scheme ${url.protocol} is not allowed`;
  }
  if (url.protocol === "http:" && !isLoopbackHttp(url)) {
    return "http redirect_uri is only allowed for loopback hosts";
  }
  if (url.username || url.password) {
    return "redirect_uri must not contain credentials";
  }
  return null;
}

export function redirectUriMatches(
  registered: readonly string[],
  requested: string,
): boolean {
  if (registered.includes(requested)) return true;
  let req: URL;
  try {
    req = new URL(requested);
  } catch {
    return false;
  }
  if (!isLoopbackHttp(req)) return false;
  return registered.some((r) => {
    try {
      const reg = new URL(r);
      if (!isLoopbackHttp(reg)) return false;
      return (
        reg.hostname === req.hostname &&
        reg.pathname === req.pathname &&
        reg.search === req.search
      );
    } catch {
      return false;
    }
  });
}
