/**
 * The REST API's OpenAPI document, committed at docs/api/openapi.json so the
 * docs site renders the reference at build time (no running server needed)
 * and a route change without a docs refresh fails CI.
 *
 *   UPDATE_OPENAPI=1 pnpm vitest run src/server/api/openapi.test.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it, vi } from "vitest";

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T>(fn: T) => fn,
}));

const FILE = join(__dirname, "../../../docs/api/openapi.json");

describe("REST OpenAPI document", () => {
  it("matches docs/api/openapi.json", async () => {
    const { default: api } = await import("./index");
    const { openApiDocument } = await import("./openapi");
    const doc = JSON.parse(JSON.stringify(openApiDocument(api))) as unknown;
    if (process.env.UPDATE_OPENAPI === "1") {
      writeFileSync(FILE, `${JSON.stringify(doc, null, 2)}\n`);
      return;
    }
    const committed = JSON.parse(readFileSync(FILE, "utf8")) as unknown;
    expect(
      isDeepStrictEqual(committed, doc),
      "The REST API changed. Run `UPDATE_OPENAPI=1 pnpm vitest run src/server/api/openapi.test.ts` and commit docs/api/openapi.json.",
    ).toBe(true);
  }, 60_000);
});
