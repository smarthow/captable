/**
 * Fixed-window in-memory rate limiter.
 *
 * Per-process only: with several app instances the effective limit is
 * multiplied by the instance count. Good enough to blunt abuse of the
 * unauthenticated registration endpoint and to cap per-token MCP traffic;
 * swap for a shared store if the deployment scales horizontally.
 */
export class RateLimiter {
  private readonly windows = new Map<
    string,
    { start: number; count: number }
  >();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns `{ ok: false, retryAfter }` (seconds) when the key is over its limit. */
  hit(key: string): { ok: true } | { ok: false; retryAfter: number } {
    const t = this.now();
    let w = this.windows.get(key);
    if (!w || t - w.start >= this.windowMs) {
      w = { start: t, count: 0 };
      this.windows.set(key, w);
      if (this.windows.size > 10_000) this.sweep(t);
    }
    w.count += 1;
    if (w.count > this.limit) {
      return {
        ok: false,
        retryAfter: Math.ceil((w.start + this.windowMs - t) / 1000),
      };
    }
    return { ok: true };
  }

  private sweep(t: number) {
    for (const [k, w] of this.windows) {
      if (t - w.start >= this.windowMs) this.windows.delete(k);
    }
  }
}

/**
 * Client IP for rate-limit keys: the LAST `X-Forwarded-For` hop, i.e. the
 * address the nearest reverse proxy saw and appended. Earlier hops, and
 * headers like `X-Real-IP`, can be supplied by the client and are not trusted
 * (a client could otherwise rotate them to escape per-IP limits). Assumes the
 * app runs behind a proxy that appends to `X-Forwarded-For` (see the
 * self-hosting guide); without one every request shares the "unknown" key,
 * which fails closed rather than open.
 */
export function clientIp(headers: Headers): string {
  const hops = headers
    .get("x-forwarded-for")
    ?.split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  return hops?.[hops.length - 1] ?? "unknown";
}
