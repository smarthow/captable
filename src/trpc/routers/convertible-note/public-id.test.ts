import { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import {
  isPublicIdConflict,
  nextNotePublicIdFrom,
  withPublicIdRetry,
} from "./public-id";

const conflict = (target: unknown = ["publicId", "companyId"]) =>
  new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: "test",
    meta: { target },
  });

describe("nextNotePublicIdFrom", () => {
  it("starts at CN-01", () => {
    expect(nextNotePublicIdFrom([])).toBe("CN-01");
  });

  it("does not reuse an id after create → delete → create", () => {
    // CN-01 and CN-02 created, then CN-01 deleted: only CN-02 remains.
    expect(nextNotePublicIdFrom(["CN-02"])).toBe("CN-03");
  });

  it("follows the highest id, ignoring gaps, order and foreign formats", () => {
    expect(nextNotePublicIdFrom(["CN-07", "CN-03", "legacy-x", "CN-1a"])).toBe(
      "CN-08",
    );
    expect(nextNotePublicIdFrom(["CN-99"])).toBe("CN-100");
  });
});

describe("withPublicIdRetry", () => {
  it("retries a public-id conflict with a fresh attempt", async () => {
    const create = vi
      .fn()
      .mockRejectedValueOnce(conflict())
      .mockResolvedValueOnce("ok");
    await expect(withPublicIdRetry(create)).resolves.toBe("ok");
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("gives up after the last attempt", async () => {
    const create = vi.fn().mockRejectedValue(conflict());
    await expect(withPublicIdRetry(create, 3)).rejects.toBeInstanceOf(
      Prisma.PrismaClientKnownRequestError,
    );
    expect(create).toHaveBeenCalledTimes(3);
  });

  it("does not retry other errors", async () => {
    const create = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(withPublicIdRetry(create)).rejects.toThrow("boom");
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("only treats publicId unique violations as conflicts", () => {
    expect(isPublicIdConflict(conflict())).toBe(true);
    expect(
      isPublicIdConflict(conflict("ConvertibleNote_publicId_companyId_key")),
    ).toBe(true);
    expect(isPublicIdConflict(conflict(["email"]))).toBe(false);
    expect(isPublicIdConflict(new Error("x"))).toBe(false);
  });
});
