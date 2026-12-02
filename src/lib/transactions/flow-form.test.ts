import { describe, expect, it } from "vitest";
import type { HoldingOptionDto } from "./dto";
import {
  FlowFormSchema,
  type FlowFormValues,
  availableForFlow,
  holdingsForFlow,
  toFlowApiInput,
} from "./flow-form";
import { TransactionFlowInputSchema } from "./schemas";

const holding = (kind: "SHARE" | "OPTION", id: string): HoldingOptionDto => ({
  kind,
  id,
  label: kind === "SHARE" ? "CS-1" : "ES-1",
  stakeholder: { id: "sh_1", name: "Founder A" },
  shareClass: kind === "SHARE" ? { id: "cls_1", name: "Common" } : null,
  equityPlan: kind === "OPTION" ? { id: "pl_1", name: "2026 Plan" } : null,
  outstanding: "100",
  vestedOutstanding: "75",
  unvestedOutstanding: "25",
  currency: "USD",
  expirationDate: null,
});

const holdings = [holding("SHARE", "share_1"), holding("OPTION", "opt_1")];

const base: FlowFormValues = {
  flow: "transfer",
  securityId: "share_1",
  toStakeholderId: "sh_2",
  shareClassId: "",
  quantity: "10",
  pricePerShare: "",
  effectiveDate: "2026-05-01",
  approvalDate: "2026-04-30",
  documentId: "",
  notes: "  ",
};

describe("flow form", () => {
  it("filters holdings by flow", () => {
    expect(holdingsForFlow("transfer", holdings).map((h) => h.id)).toEqual([
      "share_1",
    ]);
    expect(holdingsForFlow("exercise", holdings).map((h) => h.id)).toEqual([
      "opt_1",
    ]);
    expect(holdingsForFlow("cancellation", holdings)).toHaveLength(2);
  });

  it("requires flow-specific fields", () => {
    const errors = (values: FlowFormValues) => {
      const result = FlowFormSchema.safeParse(values);
      return result.success ? [] : result.error.issues.map((i) => i.path[0]);
    };
    expect(errors({ ...base, toStakeholderId: "" })).toEqual([
      "toStakeholderId",
    ]);
    expect(errors({ ...base, flow: "exercise" })).toEqual(["shareClassId"]);
    expect(errors({ ...base, flow: "repurchase" })).toEqual(["pricePerShare"]);
    expect(errors({ ...base, quantity: "0" })).toEqual(["quantity"]);
  });

  it("maps every flow to an input the server schema accepts", () => {
    const cases: FlowFormValues[] = [
      base,
      { ...base, flow: "repurchase", pricePerShare: "0.0001" },
      { ...base, flow: "exercise", securityId: "opt_1", shareClassId: "cls_1" },
      { ...base, flow: "cancellation", securityId: "opt_1" },
      { ...base, flow: "cancellation", securityId: "share_1" },
    ];
    for (const values of cases) {
      const parsed = TransactionFlowInputSchema.safeParse(
        toFlowApiInput(values, holdings),
      );
      expect(parsed.success, values.flow).toBe(true);
    }
    expect(
      toFlowApiInput(
        { ...base, flow: "cancellation", securityId: "opt_1" },
        holdings,
      ),
    ).toMatchObject({ optionId: "opt_1" });
    expect(toFlowApiInput(base, holdings)).toMatchObject({
      notes: undefined,
      documentId: undefined,
      pricePerShare: undefined,
    });
  });

  it("describes availability per flow", () => {
    const share = holdings[0] as HoldingOptionDto;
    expect(availableForFlow("transfer", share).quantity).toBe("75");
    expect(availableForFlow("repurchase", share).quantity).toBe("25");
    expect(availableForFlow("cancellation", share).quantity).toBe("100");
  });
});
