/**
 * Builds engine inputs for converting a SAFE or convertible note and runs the
 * conversion. Shared by the SAFEs and Convertible notes pages. Pure: callers
 * load the rows; nothing here touches the database.
 */
import {
  type ConversionMethod,
  type ConversionResult,
  type ConvertibleInstrument,
  type InstrumentTemplate,
  convertInstrument,
} from "@/lib/captable";
import {
  type DecimalLike,
  toDecimal,
  toDecimalOrNull,
} from "@/lib/captable/decimal";
import {
  type InterestAccrual,
  type InterestMethod,
  accruedInterest,
} from "@/lib/captable/interest";

export type TemplateRef = Pick<InstrumentTemplate, "code" | "method">;

export interface SafeRowForConversion {
  id: string;
  stakeholderId: string;
  type: "PRE_MONEY" | "POST_MONEY";
  instrumentTemplateCode: string | null;
  capital: DecimalLike;
  currency: string;
  valuationCap: DecimalLike | null;
  discountRate: DecimalLike | null;
  issueDate: Date;
}

export interface NoteRowForConversion {
  id: string;
  stakeholderId: string;
  instrumentTemplateCode: string | null;
  capital: DecimalLike;
  currency: string;
  conversionCap: DecimalLike | null;
  discountRate: DecimalLike | null;
  interestRate: DecimalLike | null;
  interestMethod: InterestMethod | null;
  interestAccrual: InterestAccrual | null;
  issueDate: Date;
  maturityDate: Date | null;
  settledAt: Date | null;
}

/** Conversion method of the instrument's template, if it is still known. */
function methodFromTemplate(
  templates: readonly TemplateRef[],
  code: string | null,
): ConversionMethod | null {
  return (code && templates.find((t) => t.code === code)?.method) || null;
}

export function safeToInstrument(
  safe: SafeRowForConversion,
  templates: readonly TemplateRef[],
): ConvertibleInstrument {
  const method =
    methodFromTemplate(templates, safe.instrumentTemplateCode) ??
    (safe.type === "PRE_MONEY" ? "PRE_MONEY_SAFE" : "POST_MONEY_SAFE");
  return {
    id: safe.id,
    stakeholderId: safe.stakeholderId,
    method,
    principal: toDecimal(safe.capital),
    currency: safe.currency,
    issueDate: safe.issueDate,
    valuationCap: toDecimalOrNull(safe.valuationCap),
    discountRate: toDecimalOrNull(safe.discountRate),
    accruedInterest: null,
  };
}

/** Accrued interest runs until the conversion date (or settlement, if earlier). */
export function noteToInstrument(
  note: NoteRowForConversion,
  templates: readonly TemplateRef[],
  conversionDate: Date,
): ConvertibleInstrument {
  const interest = accruedInterest({
    principal: note.capital.toString(),
    annualRate: note.interestRate?.toString() ?? null,
    method: note.interestMethod,
    accrual: note.interestAccrual,
    startDate: note.issueDate,
    asOf: conversionDate,
    endDate: note.settledAt,
  });
  return {
    id: note.id,
    stakeholderId: note.stakeholderId,
    method:
      methodFromTemplate(templates, note.instrumentTemplateCode) ??
      "CONVERTIBLE_NOTE",
    principal: toDecimal(note.capital),
    currency: note.currency,
    issueDate: note.issueDate,
    maturityDate: note.maturityDate,
    valuationCap: toDecimalOrNull(note.conversionCap),
    discountRate: toDecimalOrNull(note.discountRate),
    // Interest converts in currency cents (half-up), like the amounts shown.
    accruedInterest: toDecimal(interest.interest.toFixed(2)),
  };
}

export interface ConversionPreviewDTO {
  currency: string;
  principal: string;
  accruedInterest: string;
  conversionAmount: string;
  conversionPrice: string;
  priceBasis: ConversionResult["priceBasis"];
  /** Whole shares, as a string (bigint). */
  shares: string;
  assumptions: string[];
}

export function previewConversion(
  instrument: ConvertibleInstrument,
  context: {
    conversionDate: Date;
    roundPricePerShare: DecimalLike;
    companyCapitalization: bigint;
    /** Human label (e.g. "CN-01") used instead of the internal id in assumptions. */
    label?: string;
  },
): ConversionPreviewDTO {
  const result = convertInstrument(instrument, {
    conversionDate: context.conversionDate,
    roundPricePerShare: toDecimal(context.roundPricePerShare),
    companyCapitalization: context.companyCapitalization,
  });
  return {
    currency: instrument.currency,
    principal: toDecimal(instrument.principal).toFixed(2),
    accruedInterest: toDecimal(instrument.accruedInterest ?? 0).toFixed(2),
    conversionAmount: result.conversionAmount.toFixed(2),
    conversionPrice: result.conversionPrice.toString(),
    priceBasis: result.priceBasis,
    shares: result.shares.toString(),
    assumptions: context.label
      ? result.assumptions.map((a) =>
          a.split(instrument.id).join(context.label ?? instrument.id),
        )
      : result.assumptions,
  };
}
