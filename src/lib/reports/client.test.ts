import { describe, expect, it } from "vitest";
import {
  filenameFromDisposition,
  initialFormState,
  missingRequired,
  reportDownloadUrl,
} from "./client";
import type { ReportSummary } from "./registry";

const report: ReportSummary = {
  id: "us-de.franchise-tax",
  title: "Franchise tax",
  description: "",
  category: "tax",
  formats: ["pdf", "xlsx"],
  supportsAsOf: true,
  source: "US-DE",
  fields: [
    {
      name: "method",
      label: "Method",
      kind: "select",
      options: [
        { value: "authorized-shares", label: "A" },
        { value: "apvc", label: "B" },
      ],
    },
    {
      name: "grossAssets",
      label: "Gross assets",
      kind: "decimal",
      required: true,
      currency: "USD",
    },
  ],
};

describe("report client helpers", () => {
  it("defaults to the first format and select defaults", () => {
    expect(initialFormState(report)).toEqual({
      format: "pdf",
      asOf: "",
      values: { method: "authorized-shares" },
    });
  });

  it("flags missing required inputs", () => {
    const state = initialFormState(report);
    expect(missingRequired(report, state)).toEqual(["Gross assets"]);
    expect(
      missingRequired(report, {
        ...state,
        values: { ...state.values, grossAssets: " 10 " },
      }),
    ).toEqual([]);
  });

  it("builds an encoded, company-scoped URL", () => {
    const url = reportDownloadUrl("acme co", report, {
      format: "xlsx",
      asOf: "2025-12-31",
      values: { method: "apvc", grossAssets: "1000.50", ignored: "x" },
    });
    expect(url).toBe(
      "/api/reports/acme%20co/us-de.franchise-tax?format=xlsx&asOf=2025-12-31&method=apvc&grossAssets=1000.50",
    );
    expect(
      reportDownloadUrl(
        "acme",
        { ...report, supportsAsOf: false, fields: [] },
        { format: "pdf", asOf: "2025-12-31", values: {} },
      ),
    ).toBe("/api/reports/acme/us-de.franchise-tax?format=pdf");
  });

  it("reads the filename from Content-Disposition", () => {
    expect(
      filenameFromDisposition('attachment; filename="a-2025.pdf"', "x"),
    ).toBe("a-2025.pdf");
    expect(filenameFromDisposition(null, "x.pdf")).toBe("x.pdf");
  });
});
