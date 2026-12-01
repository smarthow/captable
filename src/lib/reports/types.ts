/**
 * Report framework contract.
 *
 * A report is a pure description of *what* to output (a `ReportDocument`):
 * metadata plus one or more typed tables. Rendering to PDF, CSV or XLSX is
 * handled generically by `src/lib/reports/renderers`, so core reports and
 * jurisdiction-pack reports (e.g. US-DE franchise tax, BR year-end position)
 * get every format for free and never deal with file formats themselves.
 *
 * Jurisdiction packs expose `reports: ReportDefinition[]`; the registry only
 * lists the core reports plus the reports of the company's own pack.
 */
import type { z } from "zod";
import type { ReportDataSource } from "./data-source";

export const REPORT_FORMATS = ["pdf", "csv", "xlsx"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export const REPORT_CATEGORIES = [
  "captable",
  "securities",
  "stakeholders",
  "vesting",
  "compliance",
  "tax",
] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

/**
 * Structural type satisfied by `Prisma.Decimal` and `decimal.js` instances,
 * so the framework does not depend on a specific decimal implementation.
 * Money and ratios must never be passed as JS `number`.
 */
export interface DecimalLike {
  toFixed(decimalPlaces?: number): string;
}

/** Shares are always `bigint`; money/ratios are `DecimalLike`. */
export type ReportCellValue =
  | string
  | bigint
  | DecimalLike
  | Date
  | boolean
  | null
  | undefined;

export type ReportColumnType =
  | "text"
  /** Share counts and other integers (bigint). */
  | "shares"
  /** Plain decimal number (e.g. a price per share with many decimals). */
  | "decimal"
  /** Monetary amount; `currency` (ISO 4217) is required for display. */
  | "money"
  /**
   * A ratio expressed as a percentage value, e.g. `12.5` for 12.5 %.
   * Renderers never multiply by 100.
   */
  | "percent"
  /** Calendar date; rendered as ISO `YYYY-MM-DD` (UTC) in CSV/XLSX. */
  | "date"
  | "boolean";

export interface ReportColumn {
  key: string;
  header: string;
  type: ReportColumnType;
  /** ISO 4217 code; required when `type` is "money". */
  currency?: string;
  /** Fixed decimal places for decimal/money/percent (defaults: 4 / 2 / 2). */
  decimals?: number;
}

export type ReportRow = Record<string, ReportCellValue>;

export interface ReportTable {
  /** Section title; also used as the XLSX sheet name. */
  title: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  /** Optional totals row rendered after `rows` (bold in PDF/XLSX). */
  totals?: ReportRow;
}

export interface ReportDocument {
  title: string;
  subtitle?: string;
  companyName: string;
  generatedAt: Date;
  /** Point in time the data reflects (cap table "as of"). */
  asOf?: Date;
  /** Key facts displayed above the tables (e.g. "Fully diluted shares"). */
  summary?: { label: string; value: string }[];
  tables: ReportTable[];
  /** Footnotes: assumptions, methodology, disclaimers. */
  notes?: string[];
}

/** Company facts every report may need; resolved once by the runner. */
export interface ReportCompany {
  id: string;
  publicId: string;
  name: string;
  /** Jurisdiction pack code, e.g. "US-DE", "BR", "GENERIC". */
  jurisdictionCode: string;
  /** ISO 4217 functional currency. */
  functionalCurrency: string;
  /** BCP 47 locale, e.g. "en-US", "pt-BR". */
  locale: string;
}

/**
 * Context handed to `ReportDefinition.build`. `TData` is the data-access
 * facade supplied by the server runner (DB-backed in production, fixtures in
 * tests). It is always scoped to `company.id`; report code must not query
 * other companies.
 */
export interface ReportContext<TData = ReportDataSource> {
  company: ReportCompany;
  /** Resolved "as of" date (defaults to now). */
  asOf: Date;
  generatedAt: Date;
  data: TData;
}

/** Declarative input for a report parameter (values travel as strings). */
export type ReportParamField =
  | {
      name: string;
      label: string;
      kind: "select";
      options: readonly { value: string; label: string }[];
      defaultValue?: string;
      help?: string;
    }
  | {
      name: string;
      label: string;
      /** "decimal" is an exact decimal string, e.g. gross assets. */
      kind: "decimal" | "date" | "text";
      required?: boolean;
      /** ISO 4217 code displayed next to decimal money inputs. */
      currency?: string;
      help?: string;
    };

export interface ReportDefinition<
  TParams = Record<string, never>,
  TData = ReportDataSource,
> {
  /**
   * Globally unique, URL-safe id. Core ids are unprefixed
   * ("captable-summary"); pack reports MUST be prefixed with the lower-cased
   * pack code ("us-de.franchise-tax", "br.year-end-position").
   */
  id: string;
  title: string;
  description: string;
  category: ReportCategory;
  formats: readonly ReportFormat[];
  /**
   * Optional zod schema for extra parameters (beyond `asOf`), validated from
   * the query string before `build` runs. Values arrive as strings.
   */
  params?: z.ZodType<TParams, z.ZodTypeDef, unknown>;
  /**
   * UI description of `params`, rendered generically by the reports page.
   * Each `name` must be a key accepted by `params`.
   */
  fields?: readonly ReportParamField[];
  /** Whether the report honours the `asOf` parameter. */
  supportsAsOf?: boolean;
  build(ctx: ReportContext<TData>, params: TParams): Promise<ReportDocument>;
}

/** Type-erased definition used by registries. */
// biome-ignore lint/suspicious/noExplicitAny: heterogeneous registry
export type AnyReportDefinition = ReportDefinition<any, any>;

export interface RenderedReport {
  body: Uint8Array | string;
  contentType: string;
  filename: string;
}
