import type { Actor } from "@/lib/rbac/authorize";
import type { ReportDataSource } from "@/lib/reports/data-source";
import {
  type ReportPackSource,
  type ReportSummary,
  findAvailableReport,
  parseReportRequest,
  resolveAvailableReports,
  toReportSummary,
} from "@/lib/reports/registry";
import { renderReport } from "@/lib/reports/render";
import type {
  AnyReportDefinition,
  RenderedReport,
  ReportCompany,
  ReportFormat,
} from "@/lib/reports/types";

/**
 * Orchestrates report generation: resolve company → authorize → resolve the
 * reports available for the company's jurisdiction pack → validate request →
 * build → render → audit. Every collaborator is injected so the flow is unit
 * tested without a database; `src/server/reports/deps.ts` wires production.
 */

/** The authorized principal (W3 `Actor`) plus request context for audit. */
export type ReportActor = Actor & {
  ip?: string | null;
  userAgent?: string | null;
};

export type ReportAccess = "allowed" | "no-membership" | "forbidden";

export interface ReportRunnerDeps {
  /** Resolves a company by public id (null when it does not exist). */
  resolveCompany(
    publicId: string,
  ): Promise<{ company: ReportCompany; reportsEnabled: boolean } | null>;
  /** RBAC: `authorize(actor, "reports", "read", companyId)`. */
  authorizeReports(
    actor: ReportActor,
    companyId: string,
  ): Promise<ReportAccess>;
  /** The company's jurisdiction pack (code + reports), if any. */
  getPack(company: ReportCompany): ReportPackSource | null;
  coreReports: readonly AnyReportDefinition[];
  createDataSource(company: ReportCompany): ReportDataSource;
  audit(event: {
    company: ReportCompany;
    actor: ReportActor;
    reportId: string;
    format: ReportFormat;
    asOf: Date;
    params: unknown;
  }): Promise<void>;
  now?: () => Date;
}

export type ReportRunError =
  | {
      status: 404;
      error: "company_not_found" | "report_not_found" | "reports_disabled";
    }
  | { status: 403; error: "forbidden" }
  | { status: 400; error: "invalid_request"; message: string };

export type ReportRunResult =
  | ({ ok: true } & RenderedReport)
  | ({ ok: false } & ReportRunError);

type CompanyAccess =
  | { ok: true; company: ReportCompany }
  | ({ ok: false } & ReportRunError);

/**
 * Membership, RBAC and module gate. Unknown companies and companies the actor
 * is not a member of both yield 404, so other tenants are not disclosed.
 */
const accessCompany = async (
  deps: ReportRunnerDeps,
  publicId: string,
  actor: ReportActor,
): Promise<CompanyAccess> => {
  const resolved = await deps.resolveCompany(publicId);
  if (!resolved) return { ok: false, status: 404, error: "company_not_found" };
  const access = await deps.authorizeReports(actor, resolved.company.id);
  if (access === "no-membership") {
    return { ok: false, status: 404, error: "company_not_found" };
  }
  if (access === "forbidden") {
    return { ok: false, status: 403, error: "forbidden" };
  }
  if (!resolved.reportsEnabled) {
    return { ok: false, status: 404, error: "reports_disabled" };
  }
  return { ok: true, company: resolved.company };
};

export const listReports = async (
  deps: ReportRunnerDeps,
  input: { publicId: string; actor: ReportActor },
): Promise<
  { ok: true; reports: ReportSummary[] } | ({ ok: false } & ReportRunError)
> => {
  const access = await accessCompany(deps, input.publicId, input.actor);
  if (!access.ok) return access;
  const available = resolveAvailableReports(
    deps.coreReports,
    deps.getPack(access.company),
  );
  return { ok: true, reports: available.map(toReportSummary) };
};

export const runReport = async (
  deps: ReportRunnerDeps,
  input: {
    publicId: string;
    reportId: string;
    query: URLSearchParams;
    actor: ReportActor;
  },
): Promise<ReportRunResult> => {
  const access = await accessCompany(deps, input.publicId, input.actor);
  if (!access.ok) return access;
  const { company } = access;

  const available = resolveAvailableReports(
    deps.coreReports,
    deps.getPack(company),
  );
  const report = findAvailableReport(available, input.reportId);
  if (!report) return { ok: false, status: 404, error: "report_not_found" };

  const now = deps.now?.() ?? new Date();
  const request = parseReportRequest(report.definition, input.query, now);
  if (!request.ok) {
    return {
      ok: false,
      status: 400,
      error: "invalid_request",
      message: request.error,
    };
  }

  const doc = await report.definition.build(
    {
      company,
      asOf: request.asOf,
      generatedAt: now,
      data: deps.createDataSource(company),
    },
    request.params,
  );
  const rendered = await renderReport(
    report.definition.id,
    doc,
    request.format,
    company.locale,
  );

  await deps.audit({
    company,
    actor: input.actor,
    reportId: report.definition.id,
    format: request.format,
    asOf: request.asOf,
    params: request.params,
  });

  return { ok: true, ...rendered };
};
