import { describe, expect, test } from "vitest";
import { LedgerIntegrityError, effectiveEntries } from "./ledger";
import { date, entry } from "./test-utils";

describe("effectiveEntries", () => {
  test("filters non-posted and future entries, orders by date then sequence", () => {
    const a = entry({
      type: "ISSUANCE",
      kind: "SHARE",
      effectiveDate: date("2025-02-01"),
    });
    const b = entry({
      type: "ISSUANCE",
      kind: "SHARE",
      effectiveDate: date("2025-01-01"),
    });
    const draft = entry({ type: "ISSUANCE", kind: "SHARE", status: "DRAFT" });
    const pending = entry({
      type: "ISSUANCE",
      kind: "SHARE",
      status: "PENDING_APPROVAL",
    });
    const future = entry({
      type: "ISSUANCE",
      kind: "SHARE",
      effectiveDate: date("2030-01-01"),
    });
    expect(
      effectiveEntries([a, b, draft, pending, future], date("2025-12-31")).map(
        (e) => e.id,
      ),
    ).toEqual([b.id, a.id]);
  });

  test("same date ordered by sequence", () => {
    const later = entry({ type: "ISSUANCE", kind: "SHARE" });
    const earlier = {
      ...entry({ type: "ISSUANCE", kind: "SHARE" }),
      sequence: 0n,
    };
    const same = {
      ...entry({ type: "ISSUANCE", kind: "SHARE" }),
      sequence: later.sequence,
    };
    expect(
      effectiveEntries([later, earlier, same], date("2025-12-31")).map(
        (e) => e.id,
      ),
    ).toEqual([earlier.id, later.id, same.id]);
  });

  test("reversal cancels its target only once both are effective", () => {
    const issue = entry({
      type: "ISSUANCE",
      kind: "SHARE",
      effectiveDate: date("2025-01-01"),
    });
    const reversal = entry({
      type: "CANCELLATION",
      kind: "SHARE",
      reversalOfId: issue.id,
      effectiveDate: date("2025-06-01"),
    });
    expect(
      effectiveEntries([issue, reversal], date("2025-03-01")).map((e) => e.id),
    ).toEqual([issue.id]);
    expect(effectiveEntries([issue, reversal], date("2025-07-01"))).toEqual([]);
  });

  test("reversal of an entry that is not effective is ignored", () => {
    expect(
      effectiveEntries(
        [
          entry({
            type: "CANCELLATION",
            kind: "SHARE",
            reversalOfId: "missing",
          }),
        ],
        date("2025-12-31"),
      ),
    ).toEqual([]);
  });
});

test("LedgerIntegrityError carries the entry id", () => {
  const e = new LedgerIntegrityError("overdraft", "tx_9");
  expect(e).toBeInstanceOf(Error);
  expect(e.name).toBe("LedgerIntegrityError");
  expect(e.entryId).toBe("tx_9");
  expect(e.message).toBe("overdraft (ledger entry tx_9)");
});
