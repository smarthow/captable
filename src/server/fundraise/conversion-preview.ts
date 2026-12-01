/**
 * Builds engine inputs for converting a SAFE or convertible note and runs the
 * conversion. Shared by the SAFEs and Convertible notes pages. Pure: callers
 * load the rows; nothing here touches the database.
 */
import {
  type ConversionResult,
  type ConvertibleInstrument,
  type InstrumentKind,
  type InstrumentTemplate,
  convertInstrument,
} from "@/lib/captable";
import { type DecimalLike, toDecimal, toDecimalOrNull } from "@/lib/captable/decimal";
import {
  type InterestAccrual,
  type InterestMethod,
  accruedInterest,
} from "@/lib/captable/interest";

export type TemplateRef = Pick<InstrumentTemplate, "key" | "kind">;

export interface SafeRowForConversion {
  id: string;
  stakeholderId: string;
  type: "PRE_MONEY" | "POST_MONEY";
  instrumentTemplateKey: string | null;
  capital: DecimalLike;
  currency: string;
  valuationCap: DecimalLike | null;
  discountRate: DecimalLike | null;
  issueDate: Date;
}

export interface NoteRowForConversion {
  id: string;
  stakeholderId: string;
  instrumentTemplateKey: string | null;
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

function kindFromTemplate(
  templates: readonly TemplateRef[],
  key: string | null,
): InstrumentKind | null {
  return (key && templates.find((t) => t.key === key)?.kind) || null;
}

export function safeToInstrument(
  safe: SafeRowForConversion,
  templates: readonly TemplateRef[],
): ConvertibleInstrument {
  const kind =
    kindFromTemplate(templates, safe.instrumentTemplateKey) ??
    (safe.type === "PRE_MONEY" ? "SAFE_PRE_MONEY" : "SAFE_POST_MONEY");
  return {
    id: safe.id,
    stakeholderId: safe.stakeholderId,
    kind,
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
    kind:
      kindFromTemplate(templates, note.instrumentTemplateKey) ??
      "CONVERTIBLE_NOTE",
    principal: toDecimal(note.capital),
    currency: note.currency,
    issueDate: note.issueDate,
    maturityDate: note.maturityDate,
    valuationCap: toDecimalOrNull(note.conversionCap),
    discountRate: toDecimalOrNull(note.discountRate),
    accruedInterest: toDecimal(interest.interest.toString()),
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
    assumptions: result.assumptions,
  };
}
