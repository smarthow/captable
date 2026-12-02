import { CorporateStructureError } from "@/lib/corporate-structure/schema";
import { describe, expect, test, vi } from "vitest";
import { runSerializable } from "./retry";

const conflict = Object.assign(new Error("write conflict"), { code: "P2034" });

describe("runSerializable", () => {
  test("retries serialization failures and returns the result", async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce("ok");
    expect(await runSerializable(run)).toBe("ok");
    expect(run).toHaveBeenCalledTimes(2);
  });

  test("gives up after 3 attempts with a typed conflict error", async () => {
    const run = vi.fn().mockRejectedValue(conflict);
    const error = await runSerializable(run).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CorporateStructureError);
    expect((error as CorporateStructureError).code).toBe(
      "corporateStructure.error.conflict",
    );
    expect(run).toHaveBeenCalledTimes(3);
  });

  test("other errors are not retried", async () => {
    const run = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(runSerializable(run)).rejects.toThrow("boom");
    expect(run).toHaveBeenCalledTimes(1);
  });
});
