/** Prisma mocks for pack-facts / compliance tests (fictional data only). */
import { Prisma } from "@prisma/client";
import { vi } from "vitest";

const D = (v: string) => new Prisma.Decimal(v);
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** Minimal Prisma mock: each model method resolves to the given value. */
export function fakeDb(overrides: Record<string, unknown> = {}) {
  const value = (key: string, fallback: unknown) =>
    vi.fn().mockResolvedValue(key in overrides ? overrides[key] : fallback);
  return {
    company: {
      findUnique: value("company", { incorporationDate: day("2020-01-15") }),
    },
    companySettings: {
      findUnique: value("settings", {
        jurisdictionCode: "GENERIC",
        entityType: "CORPORATION",
        functionalCurrency: "USD",
        charterAmendedAndRestated: true,
        charterEffectiveDate: day("2024-03-01"),
      }),
    },
    shareClass: {
      findMany: value("shareClasses", [{ id: "common" }, { id: "seriesA" }]),
    },
    valuation: {
      findMany: value("valuations", [
        {
          id: "v2",
          type: "409A",
          effectiveDate: day("2025-06-01"),
          expiresAt: day("2026-06-01"),
          fmvPerShare: D("1.25"),
        },
        {
          id: "v1",
          type: "409A",
          effectiveDate: day("2024-06-01"),
          expiresAt: day("2025-06-01"),
          fmvPerShare: D("0.80"),
        },
      ]),
    },
    share: {
      findMany: value("shares", [
        {
          id: "s1",
          stakeholderId: "f1",
          issueDate: day("2024-01-10"),
          quantity: 4_000_000n,
          vestingMonths: 48,
          stakeholder: { name: "Founder One" },
        },
        {
          id: "s2",
          stakeholderId: "i1",
          issueDate: day("2025-02-01"),
          quantity: 1_000n,
          vestingMonths: 0,
          stakeholder: { name: "Investor One" },
        },
      ]),
    },
    fundingRound: {
      findMany: value("rounds", [
        { id: "seed", name: "Seed", roundType: "SEED", currency: "USD" },
        { id: "a", name: "Series A", roundType: null, currency: "USD" },
      ]),
    },
    safe: {
      findMany: value("safes", [
        {
          id: "safe1",
          stakeholderId: "i2",
          instrumentTemplateCode: "POST_MONEY_SAFE",
          capital: D("250000"),
          currency: "USD",
          issueDate: day("2024-05-01"),
        },
      ]),
    },
    convertibleNote: {
      findMany: value("notes", [
        {
          id: "n1",
          status: "ACTIVE",
          stakeholderId: "i3",
          instrumentTemplateCode: "BR_MUTUO_CONVERSIVEL",
          capital: D("100000"),
          currency: "BRL",
          issueDate: day("2024-08-01"),
          maturityDate: day("2026-08-01"),
          settledAt: null,
        },
        {
          id: "n2",
          status: "CONVERTED",
          stakeholderId: "i4",
          instrumentTemplateCode: null,
          capital: D("50000"),
          currency: "USD",
          issueDate: day("2023-01-01"),
          maturityDate: null,
          settledAt: day("2025-03-01"),
        },
        {
          id: "n3",
          status: "REPAID",
          stakeholderId: "i5",
          instrumentTemplateCode: null,
          capital: D("10000"),
          currency: "USD",
          issueDate: day("2023-01-01"),
          maturityDate: null,
          settledAt: null,
        },
      ]),
    },
  };
}
