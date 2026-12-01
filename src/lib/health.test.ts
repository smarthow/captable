import { describe, expect, test, vi } from "vitest";
import { checkHealth, healthHttpStatus } from "./health";

describe("checkHealth", () => {
  test("reports ok with version and latency when the database answers", async () => {
    const ticks = [1_000, 1_042, 1_042];
    const report = await checkHealth({
      pingDatabase: () => Promise.resolve(1),
      version: "abc123",
      now: () => ticks.shift() ?? 1_042,
    });

    expect(report).toEqual({
      status: "ok",
      version: "abc123",
      timestamp: new Date(1_042).toISOString(),
      checks: { database: { status: "ok", latencyMs: 42 } },
    });
    expect(healthHttpStatus(report)).toBe(200);
  });

  test("defaults version to 'unknown'", async () => {
    const report = await checkHealth({
      pingDatabase: () => Promise.resolve(1),
    });
    expect(report.version).toBe("unknown");
  });

  test("reports error without leaking driver details when the ping rejects", async () => {
    const report = await checkHealth({
      pingDatabase: () =>
        Promise.reject(
          new Error("connect ECONNREFUSED postgres://user:secret@db:5432"),
        ),
    });

    expect(report.status).toBe("error");
    expect(report.checks.database.error).toBe("unavailable");
    expect(JSON.stringify(report)).not.toContain("secret");
    expect(healthHttpStatus(report)).toBe(503);
  });

  test("reports error when the ping throws synchronously", async () => {
    const report = await checkHealth({
      pingDatabase: () => {
        throw new Error("boom");
      },
    });
    expect(report.status).toBe("error");
  });

  test("times out a hanging database", async () => {
    vi.useFakeTimers();
    try {
      const pending = checkHealth({
        pingDatabase: () => new Promise(() => {}),
        timeoutMs: 50,
      });
      await vi.advanceTimersByTimeAsync(50);
      const report = await pending;
      expect(report.status).toBe("error");
      expect(report.checks.database.error).toBe("timeout");
    } finally {
      vi.useRealTimers();
    }
  });
});
