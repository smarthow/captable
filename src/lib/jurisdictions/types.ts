/**
 * Jurisdiction packs plug country/state-specific rules into the agnostic core.
 *
 * Packs are versioned code registered by `code` (e.g. "GENERIC", "US-DE",
 * "BR"), never runtime-loaded plugins. Every pack must pass the shared
 * contract suite (`runPackContract` in `pack-contract.ts`).
 *
 * Packs never mutate anything: they validate, describe and suggest. The UI
 * renders whatever issues come back; it never re-implements pack rules.
 */
import type { AnyReportDefinition } from "@/lib/reports/types";
import type { Decimal } from "../captable/decimal";
import type {
  InstrumentTemplate,
  LedgerEntry,
  SecurityKind,
  VestingTemplate,
} from "../captable/types";

export type JurisdictionCode = string;

export type ValidationSeverity = "error" | "warning" | "info";

export interface ValidationIssue {
  /** Stable machine code, namespaced by pack, e.g. "core.authorized_exceeded", "us-de.preferred_requires_charter". */
  code: string;
  severity: ValidationSeverity;
  /** English fallback message; UIs may localize from `code` + `params`. */
  message: string;
  params?: Record<string, string>;
  /** Legal/regulatory reference, e.g. "DGCL §242", "LC 155/2016 art. 61-A". */
  reference?: string;
  /** Optional pointer to the offending field. */
  field?: string;
  shareClassId?: string;
}

export interface EntityTypeDef {
  /** Stored in CompanySettings.entityType, e.g. "C_CORP", "LLC", "LTDA", "SA". */
  code: string;
  label: string;
  /** "SHARE" for corporations, "QUOTA" for e.g. Brazilian Ltda, "UNIT" for LLCs. */
  equityUnit: "SHARE" | "QUOTA" | "UNIT";
}

export interface InstrumentTypeDef {
  /** Instrument template code, e.g. "POST_MONEY_SAFE", "BR_MUTUO_CONVERSIVEL". */
  code: string;
  label: string;
  kind: SecurityKind;
}

export interface ComplianceEvent {
  /** Stable code, e.g. "core.valuation_expiry", "us-de.83b_deadline". */
  code: string;
  title: string;
  dueDate: Date;
  severity: ValidationSeverity;
  description?: string;
  /** Pack-defined category, e.g. "tax", "filing", "valuation". */
  kind?: string;
  params?: Record<string, string>;
  /** Legal/regulatory reference. */
  reference?: string;
  /** Related entity ids (share, option, valuation…). */
  refs?: string[];
}

export interface DocumentTemplateDef {
  id: string;
  label: string;
  /** e.g. "board-consent", "stock-certificate", "alteracao-contratual". */
  kind: string;
}

export interface ShareClassState {
  id: string;
  name: string;
  kind: "COMMON" | "PREFERRED";
  authorizedShares: bigint;
  /** Outstanding issued shares (net of cancellations/repurchases). */
  issued: bigint;
  /** Reserved for equity plans in this class (granted + available pool). */
  reserved: bigint;
  parValue: Decimal;
}

/** Company snapshot passed to pack hooks. Built by the server from the DB + engine. */
export interface PackCompanyContext {
  asOf: Date;
  companyId: string;
  jurisdictionCode: JurisdictionCode;
  entityType: string;
  functionalCurrency: string;
  incorporationDate?: Date | null;
  shareClasses: readonly ShareClassState[];
  /** Total shares reserved across equity plans. */
  poolReserved?: bigint;
  /** Convertibles as-converted (FD), when known. */
  asConvertedOutstanding?: bigint;
  /** As-converted shares per share class id. */
  asConvertedByClass?: Readonly<Record<string, bigint>>;
  /** Latest FMV appraisal (409A or equivalent), if any. */
  latestValuation?: PackValuation | null;
  /** Valuation history, newest first. */
  valuations?: readonly PackValuation[];
  /** Charter / articles facts. */
  charter?: {
    amendedAndRestated?: boolean;
    effectiveDate?: Date | null;
    /** Share classes authorized in the charter. */
    authorizedClassIds?: readonly string[];
  } | null;
  /** Restricted stock grants (e.g. for 83(b) deadlines). */
  restrictedGrants?: ReadonlyArray<{
    id: string;
    stakeholderId: string;
    grantDate: Date;
    quantity: bigint;
    hasVesting: boolean;
    /** Display name of the holder, when known. */
    stakeholderName?: string;
  }>;
  /** Securities offerings (e.g. for Form D). */
  offerings?: ReadonlyArray<{
    id: string;
    firstSaleDate: Date;
    amount: Decimal;
    currency: string;
    kind?: string;
    /** Display name of the offering (e.g. the funding round name). */
    name?: string;
  }>;
  /** Outstanding convertibles. */
  convertibles?: ReadonlyArray<{
    id: string;
    stakeholderId: string;
    kind: SecurityKind;
    templateCode?: string | null;
    principal: Decimal;
    currency: string;
    issueDate: Date;
    maturityDate?: Date | null;
  }>;
  /** Corporate acts (board/shareholder approvals, contract amendments). */
  corporateActs?: ReadonlyArray<{
    id: string;
    kind: string;
    date: Date;
    registeredAt?: Date | null;
  }>;
  /** Capital figures (e.g. BR capital social). */
  capital?: {
    declared: Decimal;
    paidIn: Decimal;
    authorized?: Decimal | null;
    currency?: string;
  } | null;
}

export interface PackValuation {
  id?: string;
  type: string;
  effectiveDate: Date;
  expiresAt?: Date | null;
  fmvPerShare: Decimal;
}

/** A ledger entry being proposed (not yet posted). */
export type ProposedTransaction = Omit<LedgerEntry, "id" | "sequence"> & {
  id?: string;
};

/** A funding round being prepared (W5) — what the pack needs to validate it. */
export interface RoundDraft {
  /** Existing class used by the round, or null when a new class is proposed. */
  shareClassId?: string | null;
  newShareClass?: { name: string; kind: "COMMON" | "PREFERRED" } | null;
  pricePerShare?: Decimal | null;
  /** Shares to be issued per class (new money + conversions). */
  issuances: ReadonlyArray<{ shareClassId: string; quantity: bigint }>;
  poolIncrease?: bigint;
}

export type ValidationSubject =
  | { type: "transaction"; transaction: ProposedTransaction }
  | { type: "round"; round: RoundDraft };

export interface PackValidationContext extends PackCompanyContext {
  subject: ValidationSubject;
}

/** Proposed additional shares per class, for the authorized-shares hook. */
export interface AuthorizedSharesCheckInput {
  shareClasses: readonly ShareClassState[];
  proposed: ReadonlyArray<{ shareClassId: string; quantity: bigint }>;
}

export interface PackDefaults {
  functionalCurrency: string;
  locale: string;
  entityType: string;
  vestingTemplates: readonly VestingTemplate[];
  instrumentTemplates: readonly InstrumentTemplate[];
}

export interface JurisdictionPack {
  code: JurisdictionCode;
  label: string;
  /** Pack version (semver), bumped when rules change. */
  version: string;
  entityTypes: readonly EntityTypeDef[];
  instrumentTypes: readonly InstrumentTypeDef[];
  /** Valuation types accepted by this pack, e.g. ["409A"]. */
  valuationTypes: readonly string[];
  /** Onboarding defaults when a company picks this pack. */
  defaults: PackDefaults;

  /** Validate a proposed transaction or round. Return [] when valid. */
  validate(ctx: PackValidationContext): ValidationIssue[];

  /**
   * Authorized-shares hook used by the engine's `checkAuthorizedShares`.
   * Receives the core's computed issues and may adjust severity/codes or add
   * pack-specific issues. Omit to keep the core result.
   */
  checkAuthorizedShares?(
    input: AuthorizedSharesCheckInput,
    coreIssues: readonly ValidationIssue[],
  ): ValidationIssue[];

  /** Pack reports (W8's ReportDefinition; ids prefixed "<pack-code-lowercase>."). */
  reports: readonly AnyReportDefinition[];
  complianceEvents(ctx: PackCompanyContext): ComplianceEvent[];
  documentTemplates: readonly DocumentTemplateDef[];
}
