import { REPORT_FORMATS, type ReportParamField } from "@/lib/reports/types";
import type { ReportActor, ReportRunError } from "@/server/reports/runner";
import { z } from "zod";
import {
  type McpContext,
  READ_ONLY,
  ToolError,
  defineTool,
  withAttachments,
} from "../types";

/** Larger files are not inlined into the model's context. */
const MAX_INLINE_BYTES = 5 * 1024 * 1024;

const ReportField = z.object({
  name: z.string(),
  label: z.string(),
  kind: z.enum(["select", "decimal", "date", "text"]),
  required: z.boolean(),
  options: z
    .array(z.object({ value: z.string(), label: z.string() }))
    .describe("Allowed values for kind=select; empty otherwise."),
  defaultValue: z.string().nullable(),
  currency: z.string().nullable().describe("ISO 4217 for decimal money."),
  help: z.string().nullable(),
});

const ReportSummary = z.object({
  id: z.string().describe("Pass as reportId to get_report."),
  title: z.string(),
  description: z.string(),
  category: z.string(),
  formats: z.array(z.enum(REPORT_FORMATS)),
  supportsAsOf: z.boolean(),
  source: z
    .string()
    .describe('"core", or the jurisdiction pack code that provides it.'),
  fields: z.array(ReportField).describe("Extra parameters the report takes."),
});

function toField(f: ReportParamField): z.infer<typeof ReportField> {
  return {
    name: f.name,
    label: f.label,
    kind: f.kind,
    required: f.kind === "select" ? false : f.required ?? false,
    options: f.kind === "select" ? f.options.map((o) => ({ ...o })) : [],
    defaultValue: f.kind === "select" ? f.defaultValue ?? null : null,
    currency: f.kind === "select" ? null : f.currency ?? null,
    help: f.help ?? null,
  };
}

function actorFor(ctx: McpContext): ReportActor {
  return {
    type: "delegated",
    userId: ctx.auth.userId,
    clientId: ctx.auth.clientId,
    scopes: ctx.auth.scopes,
    ip: null,
    userAgent: `mcp:${ctx.auth.clientName}`,
  };
}

async function companyPublicId(ctx: McpContext): Promise<string> {
  const company = await ctx.db.company.findUnique({
    where: { id: ctx.auth.companyId },
    select: { publicId: true },
  });
  if (!company) throw new ToolError("not_found", "Company not found");
  return company.publicId;
}

function toToolError(err: ReportRunError): ToolError {
  switch (err.error) {
    case "forbidden":
      return new ToolError(
        "forbidden",
        "Your role in this company does not allow reading reports.",
      );
    case "reports_disabled":
      return new ToolError(
        "forbidden",
        "The reports module is disabled for this company.",
      );
    case "invalid_request":
      return new ToolError("invalid_argument", err.message);
    case "report_not_found":
      return new ToolError("not_found", "Unknown report for this company.");
    default:
      return new ToolError("not_found", "Company not found");
  }
}

export const listReports = defineTool({
  name: "list_reports",
  title: "List reports",
  description:
    "List the reports available to the connected company: core reports (cap table summary/detail, ledger, stakeholder list, vesting schedule) plus those contributed by the company's jurisdiction pack, with their formats and parameters.",
  scope: "reports:read",
  permission: { subject: "reports", action: "read" },
  annotations: READ_ONLY,
  sideEffects: "None.",
  input: z.object({}),
  output: z.object({ reports: z.array(ReportSummary) }),
  examples: [{ title: "What reports can I generate?", input: {}, output: {} }],
  async handler(ctx) {
    const { listReports: listReportsService } = await import(
      "@/server/reports/runner"
    );
    const { getReportRunnerDeps } = await import("@/server/reports/deps");
    const result = await listReportsService(getReportRunnerDeps(), {
      publicId: await companyPublicId(ctx),
      actor: actorFor(ctx),
    });
    if (!result.ok) throw toToolError(result);
    return {
      reports: result.reports.map((r) => ({
        ...r,
        formats: [...r.formats],
        fields: r.fields.map(toField),
      })),
    };
  },
});

export const getReport = defineTool({
  name: "get_report",
  title: "Generate report",
  description:
    "Generate one report (from list_reports) for the connected company and return the file as an embedded resource: text for CSV, base64 for PDF and XLSX. The structured result describes the file. Generation is recorded in the company audit log.",
  scope: "reports:read",
  permission: { subject: "reports", action: "read" },
  annotations: { ...READ_ONLY, idempotentHint: true },
  sideEffects: "Writes a `report.generated` audit entry. No data changes.",
  input: z.object({
    reportId: z
      .string()
      .min(1)
      .max(100)
      .describe("Report id from list_reports."),
    format: z
      .enum(REPORT_FORMATS)
      .optional()
      .describe("Output format; defaults to the report's first format."),
    asOf: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
      .optional()
      .describe("As-of date, for reports with supportsAsOf."),
    params: z
      .record(z.string().max(500))
      .optional()
      .describe("Report-specific parameters (see fields in list_reports)."),
  }),
  output: z.object({
    reportId: z.string(),
    filename: z.string(),
    contentType: z.string(),
    byteLength: z.number().int(),
    encoding: z
      .enum(["text", "base64"])
      .describe("How the attached resource carries the file."),
    resourceUri: z.string().describe("URI of the embedded resource content."),
  }),
  examples: [
    {
      title: "Cap table summary as CSV",
      input: { reportId: "captable-summary", format: "csv" },
      output: {},
    },
  ],
  async handler(ctx, input) {
    const query = new URLSearchParams(input.params ?? {});
    query.delete("format");
    query.delete("asOf");
    if (input.format) query.set("format", input.format);
    if (input.asOf) query.set("asOf", input.asOf);

    const { runReport } = await import("@/server/reports/runner");
    const { getReportRunnerDeps } = await import("@/server/reports/deps");
    const result = await runReport(getReportRunnerDeps(), {
      publicId: await companyPublicId(ctx),
      reportId: input.reportId,
      query,
      actor: actorFor(ctx),
    });
    if (!result.ok) throw toToolError(result);

    const isText = typeof result.body === "string";
    const bytes = isText
      ? Buffer.from(result.body as string, "utf8")
      : Buffer.from(result.body as Uint8Array);
    if (bytes.byteLength > MAX_INLINE_BYTES) {
      throw new ToolError(
        "invalid_argument",
        `The report is ${bytes.byteLength} bytes, too large to return inline; download it from the Reports page in the app.`,
      );
    }
    const resourceUri = `report://${ctx.auth.companyId}/${encodeURIComponent(
      input.reportId,
    )}/${encodeURIComponent(result.filename)}`;
    return withAttachments(
      {
        reportId: input.reportId,
        filename: result.filename,
        contentType: result.contentType,
        byteLength: bytes.byteLength,
        encoding: isText ? ("text" as const) : ("base64" as const),
        resourceUri,
      },
      [
        isText
          ? {
              type: "resource",
              resource: {
                uri: resourceUri,
                mimeType: result.contentType,
                text: result.body as string,
              },
            }
          : {
              type: "resource",
              resource: {
                uri: resourceUri,
                mimeType: result.contentType,
                blob: bytes.toString("base64"),
              },
            },
      ],
    );
  },
});
