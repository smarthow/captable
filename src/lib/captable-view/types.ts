/**
 * Serializable view model for the cap table page, CSV export and any other
 * read-only consumer (REST, MCP).
 *
 * Every number is already computed by the cap table engine
 * (`src/lib/captable`) and the company's jurisdiction pack. This module only
 * describes the shape; it performs no arithmetic. Values are transported as
 * strings so that BigInt share counts and Decimal amounts survive any
 * transport (tRPC, JSON, CSV) without precision loss.
 */
import { z } from "zod";

export const CAPTABLE_VIEW_MODES = ["outstanding", "fully-diluted"] as const;
export type CapTableViewMode = (typeof CAPTABLE_VIEW_MODES)[number];

/** Base-10 integer string produced from a BigInt (e.g. "10000000"). */
export type ShareCount = string;

/** Base-10 decimal string produced from a Decimal, no exponent (e.g. "12.5"). */
export type DecimalString = string;

/**
 * Fraction of a whole as a decimal string, as produced by the engine
 * ("0.125" means 12.5 %). Rates (discount, interest) use the same convention.
 */
export type FractionString = DecimalString;

/** Monetary amount with its ISO 4217 currency code. */
export type Money = {
  amount: DecimalString;
  currency: string;
};

export type CapTableWarningSeverity = "info" | "warning" | "error";

/** A message raised by the jurisdiction pack or the engine, never by the UI. */
export type CapTableWarning = {
  code: string;
  severity: CapTableWarningSeverity;
  message: string;
  shareClassId?: string;
};

/** Authorized-share usage status reported by the jurisdiction pack hook. */
export type ShareClassUsage = "ok" | "near-limit" | "over-limit";

export type CapTableShareClassView = {
  id: string;
  name: string;
  classType: string;
  authorized: ShareCount;
  issued: ShareCount;
  /** Reserved for equity plans, warrants and convertibles of this class. */
  reserved: ShareCount;
  /** Authorized but unused (engine `availableAuthorized`, never negative). */
  available: ShareCount;
  usage: ShareClassUsage;
};

export type CapTableHolderRow = {
  stakeholderId: string;
  name: string;
  relationship: string;
  sharesByClass: Record<string, ShareCount>;
  /** Outstanding options/RSUs. Always "0" in the outstanding view. */
  options: ShareCount;
  /** Outstanding warrants. Always "0" in the outstanding view. */
  warrants: ShareCount;
  /** Convertibles as-converted (pro forma). Always "0" in the outstanding view. */
  convertibles: ShareCount;
  total: ShareCount;
  ownership: FractionString;
  /** Cash paid for shares, when the engine provides it. */
  invested: Money | null;
};

export type ConvertibleAssumptionValue =
  | { type: "money"; value: Money }
  | { type: "percent"; value: FractionString }
  | { type: "shares"; value: ShareCount }
  | { type: "date"; value: string }
  | { type: "text"; value: string };

export type ConvertibleAssumption = {
  key: string;
  label: string;
} & ConvertibleAssumptionValue;

export type ConvertibleProFormaRow = {
  id: string;
  publicId: string;
  /** Instrument template key (e.g. "SAFE_POST_MONEY", "CONVERTIBLE_NOTE"). */
  instrument: string;
  instrumentLabel: string;
  holderName: string;
  principal: Money;
  accruedInterest: Money | null;
  conversionAmount: Money;
  conversionPrice: Money | null;
  /** Which term produced the conversion price (e.g. "Valuation cap"). */
  conversionMethod: string;
  targetShareClassName: string | null;
  /** Null when the instrument cannot be converted under the assumptions. */
  asConvertedShares: ShareCount | null;
  /** Post-money fully-diluted ownership, when the engine provides it. */
  ownership: FractionString | null;
  assumptions: ConvertibleAssumption[];
};

export type ConvertiblesProForma = {
  rows: ConvertibleProFormaRow[];
  /** Assumptions shared by every instrument (pricing scenario, dates…). */
  assumptions: ConvertibleAssumption[];
  /** Whether the as-converted shares are part of the fully-diluted total. */
  includedInFullyDiluted: boolean;
  totals: {
    /**
     * Principal of instruments denominated in the company's functional
     * currency only. Amounts in other currencies are never mixed in; see
     * `principalByCurrency`.
     */
    principal: Money;
    /**
     * Raw principal per ISO-4217 currency, in its own currency (functional
     * currency included). Same convention as the engine's `*ByCurrency`.
     */
    principalByCurrency: Record<string, DecimalString>;
    /**
     * True when some principal is in a non-functional currency and is not
     * part of `principal`; the UI must then show `principalByCurrency`.
     */
    principalInOtherCurrencies: boolean;
    asConvertedShares: ShareCount;
  };
};

export type CapTableViewModel = {
  companyId: string;
  /** ISO calendar date (YYYY-MM-DD) the positions were computed for. */
  asOf: string;
  mode: CapTableViewMode;
  /** Company functional currency (ISO 4217). */
  currency: string;
  /** BCP 47 locale from the company settings. */
  locale: string;
  shareClasses: CapTableShareClassView[];
  rows: CapTableHolderRow[];
  /** Unallocated equity-plan pool; null in the outstanding view. */
  pool: { available: ShareCount; ownership: FractionString } | null;
  totals: {
    sharesByClass: Record<string, ShareCount>;
    options: ShareCount;
    warrants: ShareCount;
    convertibles: ShareCount;
    total: ShareCount;
    /** Engine-computed sum of ownership: "1" whenever total > 0, else "0". */
    ownership: FractionString;
    /**
     * All cash paid for share issuances as of the date, including holders
     * who have fully exited (engine `CapTable.totalInvested`). Not the sum of
     * the rows shown.
     */
    invested: Money | null;
  };
  convertibles: ConvertiblesProForma;
  warnings: CapTableWarning[];
  isEmpty: boolean;
};

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected an ISO date (YYYY-MM-DD)")
  .refine(
    (value) => {
      const parsed = new Date(`${value}T00:00:00Z`);
      // Round-trip so that impossible dates such as 2026-02-30 are rejected.
      return (
        !Number.isNaN(parsed.getTime()) &&
        parsed.toISOString().slice(0, 10) === value
      );
    },
    { message: "Invalid date" },
  );

export const CapTableQuerySchema = z.object({
  /** Defaults to today (UTC) on the server when omitted. */
  asOf: isoDate.optional(),
  mode: z.enum(CAPTABLE_VIEW_MODES).default("fully-diluted"),
});

export type CapTableQuery = z.infer<typeof CapTableQuerySchema>;
