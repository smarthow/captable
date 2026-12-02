import { Decimal } from "@/lib/captable/decimal";
import { describe, expect, it } from "vitest";
import {
  TX_ISSUE,
  negativePositionIssue,
  planCancellation,
  planExercise,
  planFlow,
  planRepurchase,
  planReversal,
  planTransfer,
} from "./plan";
import {
  CancellationInputSchema,
  ExerciseInputSchema,
  RepurchaseInputSchema,
  ReversalInputSchema,
  TransferInputSchema,
} from "./schemas";
import type { LedgerEntryRecord, SourceHolding } from "./types";

const ctx = { now: new Date("2026-06-30T12:00:00.000Z") };

const shareHolding = (over: Partial<SourceHolding> = {}): SourceHolding => ({
  kind: "SHARE",
  securityId: "share_1",
  stakeholderId: "sh_founder",
  shareClassId: "class_common",
  equityPlanId: null,
  certificateNumber: "CS-1",
  outstanding: 1_000_000n,
  unvestedOutstanding: 250_000n,
  currency: "USD",
  ...over,
});

const optionHolding = (over: Partial<SourceHolding> = {}): SourceHolding => ({
  kind: "OPTION",
  securityId: "opt_1",
  stakeholderId: "sh_employee",
  shareClassId: null,
  equityPlanId: "plan_2026",
  certificateNumber: "ES-1",
  outstanding: 48_000n,
  unvestedOutstanding: 36_000n,
  expirationDate: new Date("2036-01-01T00:00:00.000Z"),
  exercisePrice: new Decimal("0.0125"),
  currency: "USD",
  ...over,
});

const dates = { effectiveDate: "2026-06-01", approvalDate: "2026-05-28" };

const codes = (result: ReturnType<typeof planTransfer>) =>
  result.ok ? [] : result.issues.map((i) => i.code);

describe("planTransfer", () => {
  const input = (quantity: string, to = "sh_angel") =>
    TransferInputSchema.parse({
      flow: "transfer",
      shareId: "share_1",
      toStakeholderId: to,
      quantity,
      pricePerShare: "1.50",
      ...dates,
    });

  it("transfers vested shares and requests a new certificate", () => {
    const result = planTransfer(input("750000"), shareHolding(), ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [entry] = result.entries;
    expect(result.entries).toHaveLength(1);
    expect(entry).toMatchObject({
      type: "TRANSFER",
      quantity: 750_000n,
      fromStakeholderId: "sh_founder",
      toStakeholderId: "sh_angel",
      shareId: "share_1",
      kind: "SHARE",
      approvalDate: new Date("2026-05-28T00:00:00.000Z"),
      shareClassId: "class_common",
      needsCertificate: true,
      cancelledCertificateNumber: "CS-1",
      reversalOfId: null,
      currency: "USD",
    });
    expect(entry?.pricePerShare?.toString()).toBe("1.5");
    expect(entry?.amount?.toString()).toBe("1125000");
  });

  it("references ledger-created lots by share class only", () => {
    const result = planTransfer(
      input("10"),
      shareHolding({ securityId: "tx:abc", unvestedOutstanding: 0n }),
      ctx,
    );
    expect(result.ok && result.entries[0]).toMatchObject({
      shareId: null,
      shareClassId: "class_common",
    });
  });

  it("rejects transferring unvested shares", () => {
    expect(codes(planTransfer(input("750001"), shareHolding(), ctx))).toEqual([
      TX_ISSUE.quantityExceedsVested,
    ]);
  });

  it("rejects quantities above the outstanding position (no negatives)", () => {
    expect(codes(planTransfer(input("1000001"), shareHolding(), ctx))).toEqual([
      TX_ISSUE.quantityExceedsOutstanding,
    ]);
  });

  it("rejects transfers to the same stakeholder", () => {
    expect(
      codes(planTransfer(input("1", "sh_founder"), shareHolding(), ctx)),
    ).toContain(TX_ISSUE.sameParty);
  });

  it("rejects options as the source", () => {
    expect(codes(planTransfer(input("1"), optionHolding(), ctx))).toContain(
      TX_ISSUE.wrongSecurityKind,
    );
  });

  it("rejects future effective dates", () => {
    const future = TransferInputSchema.parse({
      flow: "transfer",
      shareId: "share_1",
      toStakeholderId: "sh_angel",
      quantity: "1",
      effectiveDate: "2026-07-01",
      approvalDate: "2026-06-01",
    });
    expect(codes(planTransfer(future, shareHolding(), ctx))).toEqual([
      TX_ISSUE.futureEffectiveDate,
    ]);
  });

  it("warns (but allows) approval after the effective date", () => {
    const ratified = TransferInputSchema.parse({
      flow: "transfer",
      shareId: "share_1",
      toStakeholderId: "sh_angel",
      quantity: "1",
      effectiveDate: "2026-05-01",
      approvalDate: "2026-06-01",
    });
    const result = planTransfer(ratified, shareHolding(), ctx);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.warnings).toHaveLength(1);
  });
});

describe("planRepurchase", () => {
  const input = (quantity: string) =>
    RepurchaseInputSchema.parse({
      flow: "repurchase",
      shareId: "share_1",
      quantity,
      pricePerShare: "0.00001",
      ...dates,
    });

  it("repurchases unvested shares at the given price", () => {
    const result = planRepurchase(input("250000"), shareHolding(), ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries[0]).toMatchObject({
      type: "REPURCHASE",
      quantity: 250_000n,
      needsCertificate: false,
      cancelledCertificateNumber: "CS-1",
    });
    expect(result.entries[0]?.pricePerShare?.toString()).toBe("0.00001");
    expect(result.entries[0]?.amount?.toString()).toBe("2.5");
  });

  it("rejects repurchasing vested shares", () => {
    expect(codes(planRepurchase(input("250001"), shareHolding(), ctx))).toEqual(
      [TX_ISSUE.quantityExceedsUnvested],
    );
  });

  it("requires a price", () => {
    expect(
      RepurchaseInputSchema.safeParse({
        flow: "repurchase",
        shareId: "share_1",
        quantity: "1",
        ...dates,
      }).success,
    ).toBe(false);
  });
});

describe("planCancellation", () => {
  it("cancels options up to the outstanding amount, vested or not", () => {
    const input = CancellationInputSchema.parse({
      flow: "cancellation",
      optionId: "opt_1",
      quantity: "48000",
      ...dates,
    });
    const result = planCancellation(input, optionHolding(), ctx);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.entries[0]).toMatchObject({
        type: "CANCELLATION",
        optionId: "opt_1",
        shareId: null,
        cancelledCertificateNumber: null,
      });
    }
  });

  it("rejects a mismatched security kind", () => {
    const input = CancellationInputSchema.parse({
      flow: "cancellation",
      shareId: "share_1",
      quantity: "1",
      ...dates,
    });
    expect(codes(planCancellation(input, optionHolding(), ctx))).toContain(
      TX_ISSUE.wrongSecurityKind,
    );
  });

  it("requires exactly one of share or option", () => {
    expect(
      CancellationInputSchema.safeParse({
        flow: "cancellation",
        quantity: "1",
        ...dates,
      }).success,
    ).toBe(false);
    expect(
      CancellationInputSchema.safeParse({
        flow: "cancellation",
        shareId: "a",
        optionId: "b",
        quantity: "1",
        ...dates,
      }).success,
    ).toBe(false);
  });
});

describe("planExercise", () => {
  const input = (quantity: string, effectiveDate = dates.effectiveDate) =>
    ExerciseInputSchema.parse({
      flow: "exercise",
      optionId: "opt_1",
      shareClassId: "class_common",
      quantity,
      effectiveDate,
      approvalDate: dates.approvalDate,
    });

  it("debits vested options and issues shares under a new certificate", () => {
    const result = planExercise(input("12000"), optionHolding(), ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [exercise, issuance] = result.entries;
    expect(result.entries).toHaveLength(2);
    expect(exercise).toMatchObject({
      key: "main",
      type: "EXERCISE",
      kind: "OPTION",
      optionId: "opt_1",
      equityPlanId: "plan_2026",
      fromStakeholderId: "sh_employee",
      toStakeholderId: null,
      needsCertificate: false,
    });
    expect(exercise?.amount?.toString()).toBe("150");
    expect(issuance).toMatchObject({
      type: "ISSUANCE",
      kind: "SHARE",
      parentKey: "main",
      shareClassId: "class_common",
      optionId: null,
      shareId: null,
      fromStakeholderId: null,
      toStakeholderId: "sh_employee",
      quantity: 12_000n,
      needsCertificate: true,
    });
    expect(issuance?.pricePerShare?.toString()).toBe("0.0125");
  });

  it("rejects exercising unvested options", () => {
    expect(codes(planExercise(input("12001"), optionHolding(), ctx))).toEqual([
      TX_ISSUE.quantityExceedsVested,
    ]);
  });

  it("rejects exercising expired options", () => {
    const expired = optionHolding({
      expirationDate: new Date("2026-01-01T00:00:00.000Z"),
    });
    expect(codes(planExercise(input("1"), expired, ctx))).toEqual([
      TX_ISSUE.optionExpired,
    ]);
  });
});

describe("planFlow", () => {
  it("dispatches by flow", () => {
    const result = planFlow(
      CancellationInputSchema.parse({
        flow: "cancellation",
        shareId: "share_1",
        quantity: "10",
        ...dates,
      }),
      shareHolding(),
      ctx,
    );
    expect(result.ok && result.entries[0]?.type).toBe("CANCELLATION");
  });
});

describe("planReversal", () => {
  const original: LedgerEntryRecord = {
    id: "tx_1",
    type: "TRANSFER",
    effectiveDate: new Date("2026-05-01T00:00:00.000Z"),
    shareClassId: "class_common",
    equityPlanId: null,
    shareId: "share_1",
    optionId: null,
    kind: "SHARE",
    fromStakeholderId: "sh_founder",
    toStakeholderId: "sh_angel",
    quantity: 1000n,
    pricePerShare: new Decimal("1.5"),
    amount: new Decimal("1500"),
    currency: "USD",
    certificateNumber: "CS-2",
    reversalOfId: null,
    parentTransactionId: null,
    reversedById: null,
  };
  const input = ReversalInputSchema.parse({
    transactionId: "tx_1",
    reason: "Recorded against the wrong stakeholder",
    ...dates,
  });

  it("creates a mirrored entry linked by reversalOfId and voids the issued certificate", () => {
    const result = planReversal(input, original, [], ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries[0]).toMatchObject({
      type: "TRANSFER",
      reversalOfId: "tx_1",
      quantity: 1000n,
      fromStakeholderId: "sh_founder",
      toStakeholderId: "sh_angel",
      needsCertificate: false,
      cancelledCertificateNumber: "CS-2",
      notes: "Recorded against the wrong stakeholder",
      documentId: null,
    });
  });

  it("also reverses derived child entries that are not yet reversed", () => {
    const exercise = {
      ...original,
      id: "tx_ex",
      type: "EXERCISE" as const,
      kind: "OPTION" as const,
      optionId: "opt_1",
      shareId: null,
      certificateNumber: null,
    };
    const issuance = {
      ...original,
      id: "tx_iss",
      type: "ISSUANCE" as const,
      fromStakeholderId: null,
      toStakeholderId: "sh_founder",
      certificateNumber: "CS-9",
      parentTransactionId: "tx_ex",
    };
    const alreadyReversed = { ...issuance, id: "tx_old", reversedById: "tx_r" };
    const result = planReversal(
      input,
      exercise,
      [issuance, alreadyReversed],
      ctx,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.entries.map((e) => [
        e.type,
        e.kind,
        e.reversalOfId,
        e.cancelledCertificateNumber,
      ]),
    ).toEqual([
      ["EXERCISE", "OPTION", "tx_ex", null],
      ["ISSUANCE", "SHARE", "tx_iss", "CS-9"],
    ]);
  });

  it("rejects reversing twice or reversing a reversal", () => {
    expect(
      codes(
        planReversal(input, { ...original, reversedById: "tx_2" }, [], ctx),
      ),
    ).toContain(TX_ISSUE.alreadyReversed);
    expect(
      codes(
        planReversal(input, { ...original, reversalOfId: "tx_0" }, [], ctx),
      ),
    ).toContain(TX_ISSUE.cannotReverseReversal);
    expect(
      codes(
        planReversal(
          input,
          { ...original, parentTransactionId: "tx_ex" },
          [],
          ctx,
        ),
      ),
    ).toContain(TX_ISSUE.reverseParentInstead);
  });

  it("rejects a reversal dated before the original", () => {
    const early = ReversalInputSchema.parse({
      ...input,
      effectiveDate: "2026-04-01",
    });
    expect(codes(planReversal(early, original, [], ctx))).toContain(
      TX_ISSUE.reversalBeforeOriginal,
    );
  });
});

describe("negativePositionIssue", () => {
  it("is a blocking error", () => {
    expect(negativePositionIssue("x")).toMatchObject({
      code: TX_ISSUE.negativePosition,
      severity: "error",
    });
  });
});

describe("QuantitySchema via flows", () => {
  it("rejects zero, negatives and fractions", () => {
    for (const quantity of ["0", "-1", "1.5", "abc"]) {
      expect(
        TransferInputSchema.safeParse({
          flow: "transfer",
          shareId: "s",
          toStakeholderId: "t",
          quantity,
          ...dates,
        }).success,
      ).toBe(false);
    }
  });
});
