/**
 * Read-only, company-scoped data facade available to report definitions as
 * `ctx.data`. The production implementation (server side) adapts the cap
 * table engine (`src/lib/captable`) and Prisma; tests use in-memory fixtures.
 *
 * Every method is already scoped to the company the report runs for, so
 * report code (including jurisdiction-pack reports) never receives a raw
 * database handle and cannot read another tenant's data.
 */
import type { DecimalLike } from "./types";

export type ReportCapTableView = "outstanding" | "fully-diluted";

export interface ReportShareClass {
  id: string;
  name: string;
  prefix: string;
  /** e.g. "COMMON" | "PREFERRED" (pack-specific kinds allowed, e.g. quotas). */
  classType: string;
  authorizedShares: bigint;
  issuedShares: bigint;
  /** Par value per share in `currency`; null when the class has no par. */
  parValue: DecimalLike | null;
  currency: string;
}

export interface ReportStakeholder {
  id: string;
  name: string;
  email: string | null;
  institutionName: string | null;
  type: string;
  relationship: string;
  country: string | null;
  taxId?: string | null;
  createdAt: Date;
}

export interface ReportCapTableHolding {
  stakeholderId: string;
  stakeholderName: string;
  /** Shares per share class id (outstanding or as-converted, per view). */
  sharesByClassId: Record<string, bigint>;
  /** Outstanding options/warrants (fully-diluted view only, else 0n). */
  options: bigint;
  /** Convertibles as-converted (fully-diluted view only, else 0n). */
  asConverted: bigint;
  total: bigint;
  /** Ownership percentage, e.g. 12.5 for 12.5 %. */
  percent: DecimalLike;
  /** Capital invested in the company's functional currency. */
  capitalInvested: DecimalLike;
}

export interface ReportCapTable {
  asOf: Date;
  view: ReportCapTableView;
  currency: string;
  /** Share classes existing at `asOf`, with `issuedShares` as of `asOf`. */
  shareClasses: ReportShareClass[];
  holdings: ReportCapTableHolding[];
  /** Unallocated pool shares (fully-diluted view only, else 0n). */
  poolAvailable: bigint;
  poolPercent: DecimalLike;
  totalShares: bigint;
  totalCapitalInvested: DecimalLike;
  /** Human-readable conversion/dilution assumptions, shown as notes. */
  assumptions: string[];
}

export interface ReportLedgerEntry {
  id: string;
  /** ISSUANCE | TRANSFER | CANCELLATION | REPURCHASE | EXERCISE | ... */
  type: string;
  effectiveDate: Date;
  securityKind: string;
  securityRef: string | null;
  shareClassName: string | null;
  fromStakeholderName: string | null;
  toStakeholderName: string | null;
  quantity: bigint;
  pricePerShare: DecimalLike | null;
  amount: DecimalLike | null;
  currency: string | null;
  reversalOfId: string | null;
  createdAt: Date;
}

export interface ReportVestingGrant {
  securityId: string;
  securityRef: string | null;
  securityKind: string;
  stakeholderName: string;
  quantity: bigint;
  vestingStartDate: Date | null;
  cliffMonths: number;
  vestingMonths: number;
  vested: bigint;
  unvested: bigint;
  /** Next date on which shares vest, null when fully vested. */
  nextVestingDate: Date | null;
  issueDate: Date | null;
}

export interface ReportFxRate {
  rate: DecimalLike;
  /** e.g. "PTAX" (BCB), "ECB" */
  source: string;
  /** Date of the quote actually used (may precede the requested date). */
  date: Date;
}

export interface ReportDataSource {
  shareClasses(): Promise<ReportShareClass[]>;
  stakeholders(): Promise<ReportStakeholder[]>;
  capTable(opts: {
    asOf: Date;
    view: ReportCapTableView;
  }): Promise<ReportCapTable>;
  ledger(opts: { asOf: Date }): Promise<ReportLedgerEntry[]>;
  vesting(opts: { asOf: Date }): Promise<ReportVestingGrant[]>;
  /**
   * FX lookup; null when no rate provider is configured or no quote exists.
   * Packs that need FX (e.g. BR PTAX) must handle null explicitly.
   */
  fxRate(opts: {
    from: string;
    to: string;
    date: Date;
    source?: string;
  }): Promise<ReportFxRate | null>;
}
