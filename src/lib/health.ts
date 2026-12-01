/**
 * Health check used by the Fly.io HTTP check, deploy smoke tests and uptime
 * monitors. Kept free of framework/db imports so it can be unit tested with a
 * fake database probe.
 */

export type HealthStatus = "ok" | "error";

export type HealthReport = {
  status: HealthStatus;
  /** Git commit SHA baked into the image at build time (`APP_VERSION`). */
  version: string;
  timestamp: string;
  checks: {
    database: { status: HealthStatus; latencyMs: number; error?: string };
  };
};

export type HealthDeps = {
  /** Resolves when the database answers a trivial query. */
  pingDatabase: () => Promise<unknown>;
  version?: string;
  timeoutMs?: number;
  now?: () => number;
};

export const DEFAULT_HEALTH_TIMEOUT_MS = 2_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function checkHealth({
  pingDatabase,
  version = "unknown",
  timeoutMs = DEFAULT_HEALTH_TIMEOUT_MS,
  now = Date.now,
}: HealthDeps): Promise<HealthReport> {
  const started = now();
  let database: HealthReport["checks"]["database"];

  try {
    await withTimeout(Promise.resolve().then(pingDatabase), timeoutMs);
    database = { status: "ok", latencyMs: now() - started };
  } catch (error) {
    database = {
      status: "error",
      latencyMs: now() - started,
      // Never leak connection strings or stack traces on a public endpoint.
      error:
        error instanceof Error && /timed out/.test(error.message)
          ? "timeout"
          : "unavailable",
    };
  }

  return {
    status: database.status,
    version,
    timestamp: new Date(now()).toISOString(),
    checks: { database },
  };
}

export function healthHttpStatus(report: HealthReport): 200 | 503 {
  return report.status === "ok" ? 200 : 503;
}
