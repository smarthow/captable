/**
 * Jurisdiction packs plug country/state-specific rules into the agnostic core.
 *
 * Packs are versioned code registered by `code` (e.g. "GENERIC", "US-DE",
 * "BR"), never runtime-loaded plugins. Every pack must pass the shared contract
 * suite in `contract.test-suite.ts`.
 *
 * Packs never mutate anything: they validate, describe and suggest.
 */
import type { Decimal } from "decimal.js";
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
  message: string;
  /** Optional pointer to the offending field/class. */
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
  /** Instrument template code, e.g. "POST_MONEY_SAFE", "CONVERTIBLE_NOTE", "BR_MUTUO_CONVERSIVEL". */
  code: string;
  label: string;
  kind: SecurityKind;
}

export interface ReportDef {
  /** Stable id, e.g. "core.captable-summary", "us-de.franchise-tax". */
  id: string;
  label: string;
  description?: string;
  formats: ReadonlyArray<"pdf" | "csv" | "xlsx">;
}

export interface ComplianceEvent {
  id: string;
  title: string;
  dueDate: Date;
  severity: ValidationSeverity;
  description?: string;
  /** Related entity, e.g. a share id for an 83(b) deadline. */
  relatedId?: string;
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
  classType: "COMMON" | "PREFERRED";
  authorized: bigint;
  /** Outstanding issued shares (net of cancellations/repurchases). */
  issued: bigint;
  /** Reserved for equity plans (granted + available pool). */
  reserved: bigint;
  parValue: Decimal;
}

/** Snapshot passed to pack hooks. Built by the server from the DB + engine. */
export interface PackCompanyContext {
  companyId: string;
  jurisdictionCode: JurisdictionCode;
  entityType: string;
  functionalCurrency: string;
  incorporationDate?: Date;
  asOf: Date;
  shareClasses: readonly ShareClassState[];
  /** Latest valid FMV per share, if any (409A or equivalent). */
  latestValuation?: {
    type: string;
    effectiveDate: Date;
    expiresAt?: Date | null;
    fmvPerShare: Decimal;
  } | null;
}

/** Proposed additional shares per class, for the authorized-shares hook. */
export interface AuthorizedSharesCheckInput {
  shareClasses: readonly ShareClassState[];
  proposed: ReadonlyArray<{ shareClassId: string; quantity: bigint }>;
}

/** A ledger entry being proposed (not yet posted). */
export type ProposedTransaction = Omit<LedgerEntry, "id" | "sequence"> & {
  id?: string;
};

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
  /** Pack version, bumped when rules change. */
  version: string;
  entityTypes: readonly EntityTypeDef[];
  instrumentTypes: readonly InstrumentTypeDef[];
  /** Valuation types accepted by this pack, e.g. ["409A"]. */
  valuationTypes: readonly string[];
  /** Onboarding defaults when a company picks this pack. */
  defaults: PackDefaults;

  /** Validate a proposed ledger transaction. Return [] when valid. */
  validate(tx: ProposedTransaction, ctx: PackCompanyContext): ValidationIssue[];

  /**
   * Authorized-shares hook used by the engine's `checkAuthorizedShares`.
   * Receives the core's computed overage issues and may adjust severity/codes
   * or add pack-specific issues. Omit to keep the core result.
   */
  checkAuthorizedShares?(
    input: AuthorizedSharesCheckInput,
    coreIssues: readonly ValidationIssue[],
  ): ValidationIssue[];

  reports: readonly ReportDef[];
  complianceEvents(ctx: PackCompanyContext): ComplianceEvent[];
  documentTemplates: readonly DocumentTemplateDef[];
}
