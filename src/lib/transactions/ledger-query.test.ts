import { describe, expect, it } from "vitest";
import {
  buildLedgerWhere,
  decodeLedgerCursor,
  encodeLedgerCursor,
  toLedgerPage,
} from "./ledger-query";
import { LedgerFilterSchema, LedgerListInputSchema } from "./schemas";

const d = (iso: string) => new Date(iso);

describe("ledger cursor", () => {
  it("round-trips", () => {
    const cursor = {
      effectiveDate: d("2026-03-01T00:00:00.000Z"),
      sequence: 9007199254740993n,
    };
    expect(decodeLedgerCursor(encodeLedgerCursor(cursor))).toEqual(cursor);
  });

  it("rejects tampered cursors", () => {
    expect(decodeLedgerCursor("not-base64-json")).toBeNull();
    expect(
      decodeLedgerCursor(Buffer.from('["bad-date","1"]').toString("base64url")),
    ).toBeNull();
    expect(
      decodeLedgerCursor(
        Buffer.from('["2026-01-01T00:00:00.000Z","-1"]').toString("base64url"),
      ),
    ).toBeNull();
    expect(
      decodeLedgerCursor(Buffer.from('{"a":1}').toString("base64url")),
    ).toBeNull();
  });
});

describe("buildLedgerWhere", () => {
  it("always scopes to the company", () => {
    expect(buildLedgerWhere("co_1", undefined, null)).toEqual({
      AND: [{ companyId: "co_1" }],
    });
  });

  it("matches stakeholder on either side and applies date range inclusively", () => {
    const where = buildLedgerWhere(
      "co_1",
      {
        types: ["TRANSFER"],
        stakeholderId: "sh_1",
        from: d("2026-01-01T00:00:00.000Z"),
        to: d("2026-01-31T00:00:00.000Z"),
      },
      null,
    );
    expect(where.AND).toContainEqual({ type: { in: ["TRANSFER"] } });
    expect(where.AND).toContainEqual({
      OR: [{ fromStakeholderId: "sh_1" }, { toStakeholderId: "sh_1" }],
    });
    expect(where.AND).toContainEqual({
      effectiveDate: { lte: d("2026-01-31T23:59:59.999Z") },
    });
  });

  it("adds a keyset condition for the cursor", () => {
    const cursor = {
      effectiveDate: d("2026-02-01T00:00:00.000Z"),
      sequence: 9n,
    };
    const where = buildLedgerWhere("co_1", undefined, cursor);
    expect(where.AND).toContainEqual({
      OR: [
        { effectiveDate: { lt: cursor.effectiveDate } },
        { effectiveDate: cursor.effectiveDate, sequence: { lt: 9n } },
      ],
    });
  });
});

describe("toLedgerPage", () => {
  const rows = [3, 2, 1].map((n) => ({
    id: `tx_${n}`,
    sequence: BigInt(n),
    effectiveDate: d(`2026-01-0${n}T00:00:00.000Z`),
  }));

  it("returns a cursor pointing at the last item when more rows exist", () => {
    const page = toLedgerPage(rows, 2);
    expect(page.items.map((r) => r.id)).toEqual(["tx_3", "tx_2"]);
    expect(decodeLedgerCursor(page.nextCursor ?? "")).toEqual({
      sequence: 2n,
      effectiveDate: rows[1]?.effectiveDate,
    });
  });

  it("returns no cursor on the last page", () => {
    expect(toLedgerPage(rows, 3).nextCursor).toBeNull();
  });
});

describe("filter schemas", () => {
  it("rejects inverted date ranges", () => {
    expect(
      LedgerFilterSchema.safeParse({ from: "2026-02-01", to: "2026-01-01" })
        .success,
    ).toBe(false);
  });

  it("caps page size", () => {
    expect(LedgerListInputSchema.safeParse({ limit: 500 }).success).toBe(false);
    expect(LedgerListInputSchema.parse({}).limit).toBe(25);
  });
});
