import "server-only";

import { isModuleEnabled } from "@/lib/company-settings";
import { getPack } from "@/lib/jurisdictions";
import { authorize } from "@/lib/rbac/authorize";
import { CORE_REPORTS } from "@/lib/reports/core";
import { Audit } from "@/server/audit";
import { db } from "@/server/db";
import { createReportDataSource } from "./data-source";
import type { ReportRunnerDeps } from "./runner";

const DEFAULT_SETTINGS = {
  jurisdictionCode: "GENERIC",
  functionalCurrency: "USD",
  locale: "en-US",
  enabledModules: ["reports"],
};

/** Production wiring of the report runner (DB, RBAC, packs, audit). */
export const getReportRunnerDeps = (): ReportRunnerDeps => ({
  coreReports: CORE_REPORTS,

  async resolveCompany(publicId) {
    const company = await db.company.findUnique({
      where: { publicId },
      select: {
        id: true,
        publicId: true,
        name: true,
        settings: {
          select: {
            jurisdictionCode: true,
            functionalCurrency: true,
            locale: true,
            enabledModules: true,
          },
        },
      },
    });
    if (!company) return null;
    const settings = company.settings ?? DEFAULT_SETTINGS;
    return {
      company: {
        id: company.id,
        publicId: company.publicId,
        name: company.name,
        jurisdictionCode: settings.jurisdictionCode,
        functionalCurrency: settings.functionalCurrency,
        locale: settings.locale,
      },
      reportsEnabled: isModuleEnabled(settings.enabledModules, "reports"),
    };
  },

  async authorizeReports(actor, companyId) {
    const result = await authorize(actor, "reports", "read", companyId);
    if (result.allowed) return "allowed";
    return result.reason === "no-membership" ? "no-membership" : "forbidden";
  },

  getPack: (company) => getPack(company.jurisdictionCode),

  createDataSource: (company) => createReportDataSource(company, db),

  async audit({ company, actor, reportId, format, asOf, params }) {
    const hasParams = Object.keys(params ?? {}).length > 0;
    const via =
      actor.type === "delegated" ? ` via OAuth client ${actor.clientId}` : "";
    const summary = [
      `Generated report "${reportId}" (${format.toUpperCase()})`,
      `as of ${asOf.toISOString().slice(0, 10)}`,
      hasParams ? `with ${JSON.stringify(params)}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    await Audit.create(
      {
        action: "report.generated",
        companyId: company.id,
        actor: { type: "user", id: actor.userId },
        context: {
          requestIp: actor.ip ?? "",
          userAgent: actor.userAgent ?? "",
        },
        target: [{ type: "report", id: reportId }],
        summary: `${summary}${via}`,
      },
      db,
    );
  },
});
