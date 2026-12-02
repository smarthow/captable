import { EventEmitter } from "node:events";
import type { LookupFunction } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * A server that trickles bytes forever never trips the socket *idle* timeout;
 * httpsGet must still give up at its total deadline.
 */
const intervals: NodeJS.Timeout[] = [];

vi.mock("node:https", () => ({
  request: (
    _url: URL,
    _opts: unknown,
    onResponse: (res: EventEmitter & { statusCode: number }) => void,
  ) => {
    const req = new EventEmitter() as EventEmitter & {
      end: () => void;
      destroy: (err?: Error) => void;
    };
    const res = Object.assign(new EventEmitter(), { statusCode: 200 });
    req.end = () => {
      onResponse(res);
      // One byte every 50 ms: always "active", never ends.
      intervals.push(setInterval(() => res.emit("data", Buffer.from("x")), 50));
    };
    req.destroy = (err?: Error) => {
      for (const i of intervals.splice(0)) clearInterval(i);
      if (err) req.emit("error", err);
    };
    return req;
  },
}));

afterEach(() => {
  for (const i of intervals.splice(0)) clearInterval(i);
});

describe("httpsGet total deadline", () => {
  it("aborts a trickling response at the deadline", async () => {
    const { httpsGet } = await import("../cimd");
    const started = Date.now();
    await expect(
      httpsGet(new URL("https://slow.example/client.json"), {
        lookup: (() => undefined) as unknown as LookupFunction,
        timeoutMs: 300,
        maxBytes: 10 * 1024,
      }),
    ).rejects.toThrow(/deadline/);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
