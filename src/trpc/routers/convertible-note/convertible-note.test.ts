import type { InstrumentTemplate, SecurityKind } from "@/lib/captable";
import { describe, expect, it } from "vitest";
import { convertibleNoteTemplates, findNoteTemplate } from "./instrument-types";
import { fractionToPercent, percentToFraction } from "./rates";
import { ZodConvertibleNoteFieldsSchema } from "./schema";
import {
  type ConvertibleNoteRow,
  serializeConvertibleNote,
  summarizeConvertibleNotes,
} from "./serialize";

const validNote = {
  instrumentTemplateCode: "CONVERTIBLE_NOTE",
  stakeholderId: "sh_1",
  capital: "250000.50",
  currency: "usd",
  conversionCap: "5000000",
  discountRate: "20",
  mfn: false,
  interestRate: "6",
  interestMethod: "SIMPLE",
  interestAccrual: "ANNUALLY",
  interestPaymentSchedule: "PAY_AT_MATURITY",
  issueDate: "2025-01-01",
  boardApprovalDate: "2024-12-20",
  maturityDate: "2027-01-01",
};

describe("ZodConvertibleNoteFieldsSchema", () => {
  it("keeps money as strings and normalises currency", () => {
    const parsed = ZodConvertibleNoteFieldsSchema.parse(validNote);
    expect(parsed.capital).toBe("250000.50");
    expect(parsed.currency).toBe("USD");
    expect(parsed.conversionCap).toBe("5000000");
  });

  it("treats empty optional fields as null", () => {
    const parsed = ZodConvertibleNoteFieldsSchema.parse({
      ...validNote,
      conversionCap: "",
      discountRate: "",
      interestRate: "",
      maturityDate: "",
    });
    expect(parsed.conversionCap).toBeNull();
    expect(parsed.discountRate).toBeNull();
    expect(parsed.interestRate).toBeNull();
    expect(parsed.maturityDate).toBeNull();
  });

  it.each([
    [{ capital: "0" }, "capital"],
    [{ capital: "-10" }, "capital"],
    [{ capital: "1e5" }, "capital"],
    [{ discountRate: "120" }, "discountRate"],
    [{ currency: "US" }, "currency"],
    [{ interestMethod: null }, "interestMethod"],
    [{ maturityDate: "2024-06-01" }, "maturityDate"],
  ])("rejects %o", (patch, path) => {
    const res = ZodConvertibleNoteFieldsSchema.safeParse({
      ...validNote,
      ...patch,
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues.map((i) => i.path[0])).toContain(path);
    }
  });
});

describe("convertibleNoteTemplates", () => {
  const tpl = (
    code: string,
    kind: SecurityKind,
    enabled = true,
    name = code,
  ): InstrumentTemplate => ({
    code,
    name,
    kind,
    method: kind === "SAFE" ? "POST_MONEY_SAFE" : "CONVERTIBLE_NOTE",
    enabled,
  });

  it("returns only enabled CONVERTIBLE_NOTE-kind templates", () => {
    const options = convertibleNoteTemplates([
      tpl("POST_MONEY_SAFE", "SAFE"),
      tpl(
        "BR_MUTUO_CONVERSIVEL",
        "CONVERTIBLE_NOTE",
        true,
        "Mútuo conversível",
      ),
      tpl("KISS", "CONVERTIBLE_NOTE", false),
      tpl("CONVERTIBLE_NOTE", "CONVERTIBLE_NOTE"),
    ]);
    expect(options.map((o) => [o.code, o.name, o.method])).toEqual([
      ["BR_MUTUO_CONVERSIVEL", "Mútuo conversível", "CONVERTIBLE_NOTE"],
      ["CONVERTIBLE_NOTE", "CONVERTIBLE_NOTE", "CONVERTIBLE_NOTE"],
    ]);
  });

  it("offers nothing when no note template is enabled", () => {
    expect(convertibleNoteTemplates([tpl("POST_MONEY_SAFE", "SAFE")])).toEqual(
      [],
    );
  });

  it("finds templates by code", () => {
    const options = convertibleNoteTemplates([
      tpl("BR_MUTUO_CONVERSIVEL", "CONVERTIBLE_NOTE"),
    ]);
    expect(findNoteTemplate(options, "BR_MUTUO_CONVERSIVEL")?.code).toBe(
      "BR_MUTUO_CONVERSIVEL",
    );
    expect(findNoteTemplate(options, "missing")).toBeNull();
  });
});

describe("rates", () => {
  it("converts percent input to stored fractions and back exactly", () => {
    expect(percentToFraction("8").toString()).toBe("0.08");
    expect(percentToFraction("12.345").toString()).toBe("0.12345");
    expect(fractionToPercent("0.0725")).toBe("7.25");
    expect(fractionToPercent(null)).toBeNull();
  });
});

describe("serializeConvertibleNote", () => {
  const row: ConvertibleNoteRow = {
    id: "cn_1",
    publicId: "CN-01",
    status: "ACTIVE",
    type: "NOTE",
    instrumentTemplateCode: "CONVERTIBLE_NOTE",
    capital: "100000",
    currency: "EUR",
    conversionCap: "4000000",
    discountRate: "0.15",
    mfn: true,
    additionalTerms: null,
    interestRate: "0.08",
    interestMethod: "SIMPLE",
    interestAccrual: null,
    interestPaymentSchedule: "DEFERRED",
    issueDate: new Date("2025-01-01T00:00:00Z"),
    boardApprovalDate: new Date("2024-12-15T00:00:00Z"),
    maturityDate: new Date("2026-02-15T00:00:00Z"),
    settledAt: null,
    stakeholder: { id: "sh_1", name: "Investor A" },
  };

  it("attaches engine-computed interest, alert and lifecycle", () => {
    const dto = serializeConvertibleNote(row, new Date("2026-01-01T12:00:00Z"));
    expect(dto.capital).toBe("100000");
    expect(dto.interestRatePct).toBe("8");
    expect(dto.discountRatePct).toBe("15");
    expect(dto.accruedInterest).toBe("8000.00");
    expect(dto.outstandingAmount).toBe("108000.00");
    expect(dto.maturityAlert).toEqual({ level: "DUE_60", daysToMaturity: 45 });
    expect(dto.allowedTransitions).toContain("REPAID");
    expect(dto.editable).toBe(true);
  });

  it("freezes interest at settlement and locks terminal notes", () => {
    const dto = serializeConvertibleNote(
      {
        ...row,
        status: "REPAID",
        settledAt: new Date("2025-07-02T00:00:00Z"),
      },
      new Date("2026-06-01T00:00:00Z"),
    );
    // 182 days (2025-01-01 → 2025-07-02) × 8% ÷ 365
    expect(dto.accruedInterest).toBe("3989.04");
    expect(dto.maturityAlert).toBeNull();
    expect(dto.allowedTransitions).toEqual([]);
    expect(dto.editable).toBe(false);
  });
});

describe("summarizeConvertibleNotes", () => {
  const asOf = new Date("2026-01-01T00:00:00Z");
  const mk = (patch: Partial<ConvertibleNoteRow>): ConvertibleNoteRow => ({
    id: "x",
    publicId: "CN-XX",
    status: "ACTIVE",
    type: "NOTE",
    instrumentTemplateCode: null,
    capital: "1000",
    currency: "USD",
    conversionCap: null,
    discountRate: null,
    mfn: null,
    additionalTerms: null,
    interestRate: null,
    interestMethod: null,
    interestAccrual: null,
    interestPaymentSchedule: null,
    issueDate: new Date("2025-01-01T00:00:00Z"),
    boardApprovalDate: new Date("2025-01-01T00:00:00Z"),
    maturityDate: null,
    settledAt: null,
    stakeholder: { id: "s", name: "S" },
    ...patch,
  });

  it("totals outstanding notes per currency without mixing currencies", () => {
    const notes = [
      mk({ capital: "0.10", interestRate: "0.1", interestMethod: "SIMPLE" }),
      mk({ capital: "0.20" }),
      mk({ capital: "500", currency: "BRL" }),
      mk({ capital: "999", status: "CONVERTED" }),
      mk({ capital: "999", status: "DRAFT" }),
    ].map((r) => serializeConvertibleNote(r, asOf));

    const { totals } = summarizeConvertibleNotes(notes);
    expect(totals).toEqual([
      {
        currency: "BRL",
        count: 1,
        principal: "500.00",
        accruedInterest: "0.00",
        outstandingAmount: "500.00",
      },
      {
        currency: "USD",
        count: 2,
        principal: "0.30",
        accruedInterest: "0.01",
        outstandingAmount: "0.31",
      },
    ]);
  });

  it("counts maturity alerts by level", () => {
    const notes = [
      mk({ maturityDate: new Date("2025-12-01T00:00:00Z") }),
      mk({ maturityDate: new Date("2026-01-20T00:00:00Z") }),
      mk({ maturityDate: new Date("2026-02-15T00:00:00Z") }),
      mk({ maturityDate: new Date("2026-06-01T00:00:00Z") }),
    ].map((r) => serializeConvertibleNote(r, asOf));
    expect(summarizeConvertibleNotes(notes).alerts).toEqual({
      overdue: 1,
      due30: 1,
      due60: 1,
    });
  });
});
