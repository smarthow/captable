import { SecuritiesStatusEnum, ShareLegendsEnum } from "@/prisma/enums";
import { z } from "@hono/zod-openapi";
import type { Share } from "@prisma/client";

/**
 * Money is exchanged as exact decimal strings (e.g. "1.25"). Numbers are still
 * accepted on input for backwards compatibility and normalized to strings.
 */
const DecimalValue = z
  .union([
    z.string().regex(/^\d+(\.\d+)?$/, "Must be a non-negative decimal"),
    z.number().nonnegative(),
  ])
  .transform((v) => String(v));

const ShareLegendsArr = Object.values(ShareLegendsEnum) as [
  ShareLegendsEnum,
  ...ShareLegendsEnum[],
];
const SecuritiesStatusArr = Object.values(SecuritiesStatusEnum) as [
  SecuritiesStatusEnum,
  ...SecuritiesStatusEnum[],
];

export const ShareSchema = z
  .object({
    id: z.string().cuid().nullish().openapi({
      description: "Share ID",
      example: "clyvb2s8d0000f1ngd72y2cxw",
    }),

    status: z.enum(SecuritiesStatusArr).openapi({
      description: "Security Status",
      example: "DRAFT",
    }),

    certificateId: z.string().openapi({
      description: "Certificate ID",
      example: "123",
    }),

    quantity: z.number().int().nonnegative().openapi({
      description: "Quantity of Shares",
      example: 5000,
    }),

    pricePerShare: DecimalValue.nullish().openapi({
      description: "Price Per Share",
      example: "1.25",
    }),

    capitalContribution: DecimalValue.nullish().openapi({
      description: "Total amount of money contributed",
      example: "250000",
    }),

    ipContribution: DecimalValue.nullish().openapi({
      description: "Value of the intellectual property contributed",
      example: "0",
    }),

    debtCancelled: DecimalValue.nullish().openapi({
      description: "Amount of debt cancelled",
      example: "0",
    }),

    otherContributions: DecimalValue.nullish().openapi({
      description: "Other contributions",
      example: "0",
    }),

    cliffMonths: z.number().int().min(0).openapi({
      description: "Vesting cliff in months",
      example: 12,
    }),
    vestingMonths: z.number().int().min(0).openapi({
      description: "Total vesting period in months",
      example: 48,
    }),

    companyLegends: z
      .enum(ShareLegendsArr)
      .array()
      .openapi({
        description: "Company Legends",
        example: ["US_SECURITIES_ACT", "SALE_AND_ROFR"],
      }),

    issueDate: z.string().datetime().openapi({
      description: "Issued Date",
      example: "2024-01-01T00:00:00.000Z",
    }),

    rule144Date: z.string().datetime().nullish().openapi({
      description: "Rule 144 Date",
      example: "2024-01-01T00:00:00.000Z",
    }),

    vestingStartDate: z.string().datetime().nullish().openapi({
      description: "Vesting Start Date",
      example: "2024-01-01T00:00:00.000Z",
    }),

    boardApprovalDate: z.string().datetime().openapi({
      description: "Board Approval Date",
      example: "2024-01-01T00:00:00.000Z",
    }),

    stakeholderId: z.string().cuid().openapi({
      description: "StakeHolder ID",
      example: "cly13ipa40000i7ng42mv4x7b",
    }),

    companyId: z.string().cuid().optional().openapi({
      description: "Company ID",
      example: "clyvb28ak0000f1ngcn2i0p2m",
    }),

    shareClassId: z.string().cuid().openapi({
      description: "ShareClass ID",
      example: "clyvb2d8v0000f1ng1stpa38s",
    }),

    createdAt: z.string().datetime().nullish().openapi({
      description: "Share Created at",
      example: "2024-01-01T00:00:00.000Z",
    }),

    updatedAt: z.string().datetime().nullish().openapi({
      description: "Share Updated at",
      example: "2024-01-01T00:00:00.000Z",
    }),
  })
  .openapi("Shares");

export const CreateShareSchema = ShareSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  companyId: true,
}).openapi({
  description: "Issue shares to a stakeholder in a company.",
});

export const UpdateShareSchema = ShareSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
})
  .partial()
  .refine(
    (data) => {
      return Object.values(data).some((value) => value !== undefined);
    },
    {
      message: "At least one field must be provided to update.",
    },
  )
  .openapi({
    description: "Update a share by ID",
  });

export type ShareSchemaType = z.infer<typeof ShareSchema>;
export type CreateShareSchemaType = z.infer<typeof CreateShareSchema>;
export type UpdateShareSchemaType = z.infer<typeof UpdateShareSchema>;

/** Serialize a Prisma `Share` into the public API shape (exact decimal strings). */
export function toShareResponse(share: Share): ShareSchemaType {
  if (share.quantity > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError(
      `Share ${share.id} quantity exceeds the API's safe integer range`,
    );
  }
  return {
    ...share,
    quantity: Number(share.quantity),
    pricePerShare: share.pricePerShare?.toString() ?? null,
    capitalContribution: share.capitalContribution?.toString() ?? null,
    ipContribution: share.ipContribution?.toString() ?? null,
    debtCancelled: share.debtCancelled?.toString() ?? null,
    otherContributions: share.otherContributions?.toString() ?? null,
    createdAt: share.createdAt.toISOString(),
    updatedAt: share.updatedAt.toISOString(),
    issueDate: share.issueDate.toISOString(),
    rule144Date: share.rule144Date?.toISOString(),
    vestingStartDate: share.vestingStartDate?.toISOString(),
    boardApprovalDate: share.boardApprovalDate.toISOString(),
  };
}
