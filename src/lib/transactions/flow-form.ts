import { z } from "zod";
import type { HoldingOptionDto } from "./dto";
import type { TransactionFlowInputSchema } from "./schemas";
import type { TransactionFlow } from "./types";

/**
 * Form model for the "Record transaction" dialog. All values are strings so
 * they bind directly to inputs; the server re-validates with the flow schemas.
 */
export const FlowFormSchema = z
  .object({
    flow: z.enum(["transfer", "cancellation", "repurchase", "exercise"]),
    securityId: z.string().min(1, "Select a security"),
    toStakeholderId: z.string(),
    shareClassId: z.string(),
    quantity: z
      .string()
      .trim()
      .regex(/^[1-9][0-9]*$/, "Enter a whole number greater than zero"),
    pricePerShare: z
      .string()
      .trim()
      .regex(/^$|^[0-9]+(\.[0-9]{1,10})?$/, "Enter a non-negative amount"),
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date"),
    approvalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date"),
    documentId: z.string(),
    notes: z.string().max(2000),
  })
  .superRefine((v, ctx) => {
    if (v.flow === "transfer" && !v.toStakeholderId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["toStakeholderId"],
        message: "Select the transferee",
      });
    }
    if (v.flow === "exercise" && !v.shareClassId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["shareClassId"],
        message: "Select the share class to issue",
      });
    }
    if (v.flow === "repurchase" && !v.pricePerShare) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["pricePerShare"],
        message: "Enter the repurchase price",
      });
    }
  });

export type FlowFormValues = z.infer<typeof FlowFormSchema>;

export type FlowApiInput = z.input<typeof TransactionFlowInputSchema>;

export function holdingsForFlow(
  flow: TransactionFlow,
  holdings: HoldingOptionDto[],
) {
  switch (flow) {
    case "transfer":
    case "repurchase":
      return holdings.filter((h) => h.kind === "SHARE");
    case "exercise":
      return holdings.filter((h) => h.kind === "OPTION");
    case "cancellation":
      return holdings;
  }
}

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

export function toFlowApiInput(
  values: FlowFormValues,
  holdings: HoldingOptionDto[],
): FlowApiInput {
  const common = {
    quantity: values.quantity,
    effectiveDate: day(values.effectiveDate),
    approvalDate: day(values.approvalDate),
    documentId: values.documentId || undefined,
    notes: values.notes.trim() || undefined,
  };

  switch (values.flow) {
    case "transfer":
      return {
        flow: "transfer",
        shareId: values.securityId,
        toStakeholderId: values.toStakeholderId,
        pricePerShare: values.pricePerShare || undefined,
        ...common,
      };
    case "repurchase":
      return {
        flow: "repurchase",
        shareId: values.securityId,
        pricePerShare: values.pricePerShare,
        ...common,
      };
    case "exercise":
      return {
        flow: "exercise",
        optionId: values.securityId,
        shareClassId: values.shareClassId,
        ...common,
      };
    case "cancellation": {
      const holding = holdings.find((h) => h.id === values.securityId);
      return holding?.kind === "OPTION"
        ? { flow: "cancellation", optionId: values.securityId, ...common }
        : { flow: "cancellation", shareId: values.securityId, ...common };
    }
  }
}

/** Availability hint for the selected holding (values are engine-computed). */
export function availableForFlow(
  flow: TransactionFlow,
  holding: HoldingOptionDto,
) {
  switch (flow) {
    case "transfer":
      return { quantity: holding.vestedOutstanding, label: "vested shares" };
    case "repurchase":
      return {
        quantity: holding.unvestedOutstanding,
        label: "unvested shares",
      };
    case "exercise":
      return { quantity: holding.vestedOutstanding, label: "vested options" };
    case "cancellation":
      return {
        quantity: holding.outstanding,
        label:
          holding.kind === "OPTION"
            ? "options outstanding"
            : "shares outstanding",
      };
  }
}
