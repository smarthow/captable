import { beforeEach, describe, expect, test, vi } from "vitest";

const { authorize } = vi.hoisted(() => ({ authorize: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/db", () => ({ db: {} }));
// Full mock (the real module pulls in next-auth); issuance-sync and this test
// both resolve ForbiddenError to the stand-in below.
vi.mock("@/lib/rbac/authorize", () => ({
  authorize,
  assertAuthorized: vi.fn(),
  ForbiddenError: class ForbiddenError extends Error {},
}));

import { ForbiddenError } from "@/lib/rbac/authorize";
import { LedgerImmutableError } from "@/server/transactions/issuance-sync";
import { LedgerWriteError } from "@/server/transactions/ledger-writer";
import { ApiError } from "./error";
import { assertApiSecuritiesAccess, withLedgerApiErrors } from "./securities";

const membership = { userId: "u_1", companyId: "co_1" };

beforeEach(() => authorize.mockReset());

describe("assertApiSecuritiesAccess", () => {
  test("checks securities:<action> for the API token's user", async () => {
    authorize.mockResolvedValue({ allowed: true });
    await assertApiSecuritiesAccess(membership, "create", {} as never);
    expect(authorize).toHaveBeenCalledWith(
      { type: "api-token", userId: "u_1" },
      "securities",
      "create",
      "co_1",
      { tx: {} },
    );
  });

  test("denied → 403 FORBIDDEN", async () => {
    authorize.mockResolvedValue({ allowed: false, reason: "role" });
    const err = await assertApiSecuritiesAccess(
      membership,
      "delete",
      {} as never,
    ).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: "FORBIDDEN", status: 403 });
  });
});

describe("withLedgerApiErrors", () => {
  const codeOf = async (error: unknown) =>
    withLedgerApiErrors(() => Promise.reject(error)).catch((e) => e);

  test("passes results through", async () => {
    expect(await withLedgerApiErrors(() => Promise.resolve(42))).toBe(42);
  });

  test("posted history → 409", async () => {
    expect(
      await codeOf(new LedgerImmutableError("already issued")),
    ).toMatchObject({
      code: "NOT_UNIQUE",
      status: 409,
      message: "already issued",
    });
  });

  test("ledger validation → 400", async () => {
    const err = new LedgerWriteError([
      {
        code: "core.authorized_exceeded",
        severity: "error",
        message: "exceeds authorized",
      },
    ]);
    expect(await codeOf(err)).toMatchObject({
      code: "BAD_REQUEST",
      status: 400,
    });
  });

  test("permission → 403", async () => {
    const err = new (ForbiddenError as unknown as new (m: string) => Error)(
      "nope",
    );
    expect(await codeOf(err)).toMatchObject({ code: "FORBIDDEN", status: 403 });
  });

  test("anything else is rethrown unchanged", async () => {
    const boom = new Error("db down");
    expect(await codeOf(boom)).toBe(boom);
  });
});
