import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  findAvailableReport,
  parseReportRequest,
  resolveAvailableReports,
  toReportSummary,
} from "./registry";
import { assertReportContract, createFixtureContext } from "./testing";
import type { AnyReportDefinition, ReportDefinition } from "./types";

const def = (
  id: string,
  extra: Partial<AnyReportDefinition> = {},
): AnyReportDefinition => ({
  id,
  title: id,
  description: "",
  category: "captable",
  formats: ["csv", "pdf"],
  build: async (ctx) => ({
    title: id,
    companyName: ctx.company.name,
    generatedAt: ctx.generatedAt,
    tables: [
      {
        title: "t",
        columns: [{ key: "a", header: "A", type: "text" }],
        rows: [{ a: "x" }],
      },
    ],
  }),
  ...extra,
});

describe("resolveAvailableReports", () => {
  const core = [def("captable-summary"), def("stakeholders")];

  it("returns core reports plus only the company's pack reports", () => {
    const usde = { code: "US-DE", reports: [def("us-de.franchise-tax")] };
    const ids = resolveAvailableReports(core, usde).map((r) => r.definition.id);
    expect(ids).toEqual([
      "captable-summary",
      "stakeholders",
      "us-de.franchise-tax",
    ]);

    const generic = resolveAvailableReports(core, { code: "GENERIC" });
    expect(generic.map((r) => r.definition.id)).toEqual([
      "captable-summary",
      "stakeholders",
    ]);
    expect(resolveAvailableReports(core, null)).toHaveLength(2);
  });

  it("does not expose another pack's report", () => {
    const br = resolveAvailableReports(core, {
      code: "BR",
      reports: [def("br.year-end-position")],
    });
    expect(findAvailableReport(br, "us-de.franchise-tax")).toBeNull();
    expect(findAvailableReport(br, "br.year-end-position")?.source).toEqual({
      pack: "BR",
    });
  });

  it("rejects pack reports without the pack prefix", () => {
    expect(() =>
      resolveAvailableReports(core, {
        code: "BR",
        reports: [def("us-de.franchise-tax")],
      }),
    ).toThrow(/prefixed with "br\."/);
    expect(() =>
      resolveAvailableReports(core, {
        code: "BR",
        reports: [def("captable-summary")],
      }),
    ).toThrow(/prefixed/);
  });

  it("rejects duplicate, malformed or format-less definitions", () => {
    expect(() => resolveAvailableReports([def("a"), def("a")], null)).toThrow(
      /Duplicate/,
    );
    expect(() => resolveAvailableReports([def("Bad Id")], null)).toThrow(
      /Invalid report id/,
    );
    expect(() => resolveAvailableReports([def("core.x")], null)).toThrow(
      /reserved/,
    );
    expect(() =>
      resolveAvailableReports([def("a", { formats: [] })], null),
    ).toThrow(/no formats/);
    const field = { name: "asOf", label: "x", kind: "date" } as const;
    expect(() =>
      resolveAvailableReports([def("a", { fields: [field] })], null),
    ).toThrow(/reserved or duplicate/);
    const dup = { name: "m", label: "x", kind: "text" } as const;
    expect(() =>
      resolveAvailableReports([def("a", { fields: [dup, dup] })], null),
    ).toThrow(/reserved or duplicate/);
  });

  it("summarises reports for the UI", () => {
    const [report] = resolveAvailableReports([], {
      code: "US-DE",
      reports: [def("us-de.x", { supportsAsOf: true })],
    });
    expect(report && toReportSummary(report)).toEqual({
      id: "us-de.x",
      title: "us-de.x",
      description: "",
      category: "captable",
      formats: ["csv", "pdf"],
      supportsAsOf: true,
      fields: [],
      source: "US-DE",
    });
  });
});

describe("parseReportRequest", () => {
  const now = new Date("2026-06-15T12:00:00Z");
  const q = (s: string) => new URLSearchParams(s);

  it("defaults to the first format and now", () => {
    expect(parseReportRequest(def("a"), q(""), now)).toEqual({
      ok: true,
      format: "csv",
      asOf: now,
      params: {},
    });
  });

  it("rejects formats the report does not declare", () => {
    const r = parseReportRequest(def("a"), q("format=xlsx"), now);
    expect(r).toEqual({
      ok: false,
      error: 'Unsupported format "xlsx". Supported: csv, pdf',
    });
    expect(parseReportRequest(def("a"), q("format=exe"), now).ok).toBe(false);
  });

  it("parses asOf as end of day UTC, clamps to now, and validates dates", () => {
    const report = def("a", { supportsAsOf: true });
    const r = parseReportRequest(report, q("asOf=2025-12-31"), now);
    expect(r.ok && r.asOf.toISOString()).toBe("2025-12-31T23:59:59.999Z");
    const future = parseReportRequest(report, q("asOf=2030-01-01"), now);
    expect(future.ok && future.asOf).toEqual(now);
    expect(parseReportRequest(report, q("asOf=2025-02-30"), now).ok).toBe(
      false,
    );
    expect(parseReportRequest(report, q("asOf=yesterday"), now).ok).toBe(false);
  });

  it("ignores asOf for reports that do not support it", () => {
    const r = parseReportRequest(def("a"), q("asOf=2020-01-01"), now);
    expect(r.ok && r.asOf).toEqual(now);
  });

  it("validates report-specific params with the report's zod schema", () => {
    const withParams: ReportDefinition<
      { method: "authorized-shares" | "apvc"; grossAssets?: string },
      unknown
    > = {
      ...def("us-de.franchise-tax"),
      params: z.object({
        method: z
          .enum(["authorized-shares", "apvc"])
          .default("authorized-shares"),
        grossAssets: z
          .string()
          .regex(/^\d+(\.\d+)?$/)
          .optional(),
      }),
      build: def("x").build,
    };
    const ok = parseReportRequest(
      withParams,
      q("format=pdf&method=apvc&grossAssets=1000000.50"),
      now,
    );
    expect(ok).toMatchObject({
      ok: true,
      format: "pdf",
      params: { method: "apvc", grossAssets: "1000000.50" },
    });
    const bad = parseReportRequest(withParams, q("method=other"), now);
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.error).toMatch(/^method:/);
  });
});

describe("assertReportContract", () => {
  it("passes for a well-formed definition in every declared format", async () => {
    await expect(
      assertReportContract(def("a", { formats: ["csv", "xlsx", "pdf"] })),
    ).resolves.toMatchObject({ title: "a" });
  }, 30_000);

  it("fails when companyName is not taken from the context", async () => {
    const bad = def("a", {
      build: async (ctx) => ({
        ...(await def("a").build(ctx, {})),
        companyName: "Other Co",
      }),
    });
    await expect(
      assertReportContract(bad, createFixtureContext()),
    ).rejects.toThrow(/companyName/);
  });
});
