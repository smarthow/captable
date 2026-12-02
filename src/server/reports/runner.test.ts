import { CORE_REPORTS } from "@/lib/reports/core";
import {
  FIXTURE_COMPANY,
  createFixtureDataSource,
} from "@/lib/reports/testing";
import type { AnyReportDefinition, ReportCompany } from "@/lib/reports/types";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  type ReportActor,
  type ReportRunnerDeps,
  listReports,
  runReport,
} from "./runner";

const actor: ReportActor = { type: "user", userId: "u1" };
const usCompany: ReportCompany = {
  ...FIXTURE_COMPANY,
  jurisdictionCode: "US-DE",
};

const packReport: AnyReportDefinition = {
  id: "us-de.franchise-tax",
  title: "Franchise tax",
  description: "",
  category: "tax",
  formats: ["pdf", "csv"],
  params: z.object({ method: z.enum(["authorized-shares", "apvc"]) }),
  build: async (ctx, params: { method: string }) => ({
    title: "Franchise tax",
    companyName: ctx.company.name,
    generatedAt: ctx.generatedAt,
    tables: [
      {
        title: "t",
        columns: [{ key: "m", header: "Method", type: "text" }],
        rows: [{ m: params.method }],
      },
    ],
  }),
};

const setup = (overrides: Partial<ReportRunnerDeps> = {}) => {
  const deps: ReportRunnerDeps = {
    resolveCompany: vi.fn(async (publicId: string) =>
      publicId === usCompany.publicId
        ? { company: usCompany, reportsEnabled: true }
        : null,
    ),
    authorizeReports: vi.fn(async () => "allowed" as const),
    getPack: (company) =>
      company.jurisdictionCode === "US-DE"
        ? { code: "US-DE", reports: [packReport] }
        : null,
    coreReports: CORE_REPORTS,
    createDataSource: vi.fn(() => createFixtureDataSource()),
    audit: vi.fn(async () => undefined),
    now: () => new Date("2026-03-01T10:00:00Z"),
    ...overrides,
  };
  return deps;
};

const run = (
  deps: ReportRunnerDeps,
  reportId: string,
  query = "",
  publicId = usCompany.publicId,
) =>
  runReport(deps, {
    publicId,
    reportId,
    query: new URLSearchParams(query),
    actor,
  });

describe("runReport", () => {
  it("generates a core report and audits it", async () => {
    const deps = setup();
    const result = await run(
      deps,
      "captable-summary",
      "format=csv&asOf=2025-12-31&view=outstanding",
    );
    expect(result).toMatchObject({
      ok: true,
      contentType: "text/csv; charset=utf-8",
      filename: "captable-summary-2025-12-31.csv",
    });
    expect(deps.createDataSource).toHaveBeenCalledWith(usCompany);
    expect(deps.audit).toHaveBeenCalledWith({
      company: usCompany,
      actor,
      reportId: "captable-summary",
      format: "csv",
      asOf: new Date("2025-12-31T23:59:59.999Z"),
      params: { view: "outstanding" },
    });
  });

  it("returns 404 for companies the actor is not a member of, without touching data", async () => {
    const deps = setup();
    expect(await run(deps, "captable-summary", "", "other-company")).toEqual({
      ok: false,
      status: 404,
      error: "company_not_found",
    });
    expect(deps.authorizeReports).not.toHaveBeenCalled();
    expect(deps.createDataSource).not.toHaveBeenCalled();
  });

  it("hides companies where the actor has no membership (404, not 403)", async () => {
    const deps = setup({
      authorizeReports: vi.fn(async () => "no-membership" as const),
    });
    expect(await run(deps, "captable-summary")).toEqual({
      ok: false,
      status: 404,
      error: "company_not_found",
    });
    expect(deps.createDataSource).not.toHaveBeenCalled();
  });

  it("returns 404 when the reports module is disabled for the company", async () => {
    const deps = setup({
      resolveCompany: vi.fn(async () => ({
        company: usCompany,
        reportsEnabled: false,
      })),
    });
    expect(await run(deps, "captable-summary")).toEqual({
      ok: false,
      status: 404,
      error: "reports_disabled",
    });
    expect(deps.createDataSource).not.toHaveBeenCalled();
  });

  it("returns 403 when RBAC denies reports:read", async () => {
    const deps = setup({
      authorizeReports: vi.fn(async () => "forbidden" as const),
    });
    expect(await run(deps, "captable-summary")).toEqual({
      ok: false,
      status: 403,
      error: "forbidden",
    });
    expect(deps.authorizeReports).toHaveBeenCalledWith(actor, usCompany.id);
    expect(deps.createDataSource).not.toHaveBeenCalled();
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("runs pack reports only for companies on that pack", async () => {
    const deps = setup();
    expect(
      await run(deps, "us-de.franchise-tax", "format=pdf&method=apvc"),
    ).toMatchObject({ ok: true, contentType: "application/pdf" });

    const brDeps = setup({
      resolveCompany: vi.fn(async () => ({
        company: { ...usCompany, jurisdictionCode: "BR" },
        reportsEnabled: true,
      })),
    });
    expect(await run(brDeps, "us-de.franchise-tax", "method=apvc")).toEqual({
      ok: false,
      status: 404,
      error: "report_not_found",
    });
  }, 30_000);

  it("rejects invalid formats and params with 400 and does not audit", async () => {
    const deps = setup();
    expect(await run(deps, "stakeholders", "format=docx")).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(
      await run(deps, "us-de.franchise-tax", "method=bogus"),
    ).toMatchObject({
      ok: false,
      status: 400,
      message: expect.stringMatching(/^method:/),
    });
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("returns 404 for unknown reports", async () => {
    expect(await run(setup(), "nope")).toEqual({
      ok: false,
      status: 404,
      error: "report_not_found",
    });
  });
});

describe("listReports", () => {
  it("lists core + pack reports for an authorized member", async () => {
    const result = await listReports(setup(), {
      publicId: usCompany.publicId,
      actor,
    });
    expect(result.ok && result.reports.map((r) => r.id)).toEqual([
      "captable-summary",
      "captable-detailed",
      "securities-ledger",
      "stakeholders",
      "vesting-schedule",
      "us-de.franchise-tax",
    ]);
  });

  it("enforces the same gate as runReport", async () => {
    const result = await listReports(
      setup({ authorizeReports: vi.fn(async () => "forbidden" as const) }),
      { publicId: usCompany.publicId, actor },
    );
    expect(result).toEqual({ ok: false, status: 403, error: "forbidden" });
  });
});
