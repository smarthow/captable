import { PrismaClient } from "@prisma/client";

import { env } from "@/env";
import type {
  InstrumentTemplate,
  VestingTemplate,
} from "@/lib/captable/types";
import type { TTemplateFieldMetaType } from "@/trpc/routers/template-field-router/schema";
import { pagination } from "prisma-extension-pagination";

declare global {
  namespace PrismaJson {
    type TemplateFieldMeta = TTemplateFieldMetaType;
    type VestingTemplates = VestingTemplate[];
    type InstrumentTemplates = InstrumentTemplate[];
    /**
     * Pro-forma modeler snapshot. Shape owned by W5 (fundraise); decimals and
     * bigints must be stored as strings.
     */
    type FundingRoundScenario = Record<string, unknown>;
    type SecurityTransactionMetadata = Record<string, unknown>;
  }
}

function getExtendedClient() {
  return new PrismaClient({
    log: env.LOGS ? ["query", "error", "warn"] : ["error"],
  }).$extends(pagination());
}

const globalForPrisma = globalThis as unknown as {
  prisma: ExtendedPrismaClient | undefined;
};

export const db = globalForPrisma.prisma ?? getExtendedClient();

if (env.NODE_ENV !== "production") globalForPrisma.prisma = db;

export type PrismaTransactionalClient = Parameters<
  Parameters<TPrisma["$transaction"]>[0]
>[0];

export type TPrisma = typeof db;

export type TPrismaOrTransaction = TPrisma | PrismaTransactionalClient;
export type ExtendedPrismaClient = ReturnType<typeof getExtendedClient>;
