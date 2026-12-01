import { z } from "zod";
import {
  type AnyReportDefinition,
  REPORT_FORMATS,
  type ReportDefinition,
  type ReportFormat,
  type ReportParamField,
} from "./types";

/** Minimal view of a jurisdiction pack needed to resolve its reports. */
export interface ReportPackSource {
  code: string;
  reports?: readonly AnyReportDefinition[];
}

const RESERVED_PARAMS = new Set(["format", "asOf"]);
const ID_PATTERN = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;

export const packReportPrefix = (packCode: string) =>
  `${packCode.toLowerCase()}.`;

export class ReportRegistryError extends Error {
  override name = "ReportRegistryError";
}

const assertDefinition = (
  definition: AnyReportDefinition,
  packCode: string | null,
) => {
  if (!ID_PATTERN.test(definition.id)) {
    throw new ReportRegistryError(
      `Invalid report id "${definition.id}" (lowercase, digits, "-" and "." only)`,
    );
  }
  if (definition.formats.length === 0) {
    throw new ReportRegistryError(`Report "${definition.id}" has no formats`);
  }
  const names = new Set<string>();
  for (const field of definition.fields ?? []) {
    if (RESERVED_PARAMS.has(field.name) || names.has(field.name)) {
      throw new ReportRegistryError(
        `Report "${definition.id}" has a reserved or duplicate field "${field.name}"`,
      );
    }
    names.add(field.name);
  }
  if (packCode === null && definition.id.includes(".")) {
    throw new ReportRegistryError(
      `Core report id "${definition.id}" must not contain "." (reserved for pack prefixes)`,
    );
  }
  if (
    packCode !== null &&
    !definition.id.startsWith(packReportPrefix(packCode))
  ) {
    throw new ReportRegistryError(
      `Report "${
        definition.id
      }" of pack ${packCode} must be prefixed with "${packReportPrefix(
        packCode,
      )}"`,
    );
  }
};

export type ReportSource = "core" | { pack: string };

export interface AvailableReport {
  definition: AnyReportDefinition;
  source: ReportSource;
}

/**
 * Returns the reports a company can run: every core report plus the reports
 * of the company's own jurisdiction pack. Reports of other packs are never
 * exposed, so a BR-only report cannot be requested for a US-DE company.
 */
export const resolveAvailableReports = (
  core: readonly AnyReportDefinition[],
  pack: ReportPackSource | null | undefined,
): AvailableReport[] => {
  const seen = new Set<string>();
  const out: AvailableReport[] = [];

  const add = (definition: AnyReportDefinition, source: ReportSource) => {
    assertDefinition(definition, source === "core" ? null : source.pack);
    if (seen.has(definition.id)) {
      throw new ReportRegistryError(`Duplicate report id "${definition.id}"`);
    }
    seen.add(definition.id);
    out.push({ definition, source });
  };

  for (const definition of core) add(definition, "core");
  for (const definition of pack?.reports ?? []) {
    add(definition, { pack: pack?.code as string });
  }
  return out;
};

export const findAvailableReport = (
  available: readonly AvailableReport[],
  id: string,
) => available.find((report) => report.definition.id === id) ?? null;

/** Serializable description used by the UI and the API listing. */
export interface ReportSummary {
  id: string;
  title: string;
  description: string;
  category: string;
  formats: ReportFormat[];
  supportsAsOf: boolean;
  fields: ReportParamField[];
  source: "core" | string;
}

export const toReportSummary = ({
  definition,
  source,
}: AvailableReport): ReportSummary => ({
  id: definition.id,
  title: definition.title,
  description: definition.description,
  category: definition.category,
  formats: [...definition.formats],
  supportsAsOf: definition.supportsAsOf ?? false,
  fields: [...(definition.fields ?? [])],
  source: source === "core" ? "core" : source.pack,
});

// ---- request parsing ------------------------------------------------------

const asOfSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "asOf must be YYYY-MM-DD")
  .transform((value, ctx) => {
    const date = new Date(`${value}T23:59:59.999Z`);
    if (
      Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Invalid asOf date",
      });
      return z.NEVER;
    }
    return date;
  });

export type ParsedReportRequest<TParams> =
  | { ok: true; format: ReportFormat; asOf: Date; params: TParams }
  | { ok: false; error: string };

/**
 * Validates a report request coming from the query string. `asOf` is the end
 * of the given day in UTC so that transactions dated on that day are
 * included; it defaults to `now` and is ignored for reports that do not
 * support it. Remaining query parameters are validated by the report's own
 * zod schema.
 */
export const parseReportRequest = <TParams>(
  definition: ReportDefinition<TParams, unknown>,
  query: URLSearchParams,
  now: Date = new Date(),
): ParsedReportRequest<TParams> => {
  const format = query.get("format") ?? definition.formats[0];
  if (
    !format ||
    !(REPORT_FORMATS as readonly string[]).includes(format) ||
    !definition.formats.includes(format as ReportFormat)
  ) {
    return {
      ok: false,
      error: `Unsupported format "${format}". Supported: ${definition.formats.join(
        ", ",
      )}`,
    };
  }

  let asOf = now;
  const rawAsOf = query.get("asOf");
  if (rawAsOf && definition.supportsAsOf) {
    const parsed = asOfSchema.safeParse(rawAsOf);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid asOf",
      };
    }
    asOf = parsed.data < now ? parsed.data : now;
  }

  const rest: Record<string, string> = {};
  for (const [key, value] of query.entries()) {
    if (key !== "format" && key !== "asOf") rest[key] = value;
  }

  if (!definition.params) {
    return {
      ok: true,
      format: format as ReportFormat,
      asOf,
      params: {} as TParams,
    };
  }
  const parsed = definition.params.safeParse(rest);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      error: issue
        ? `${issue.path.join(".") || "params"}: ${issue.message}`
        : "Invalid parameters",
    };
  }
  return {
    ok: true,
    format: format as ReportFormat,
    asOf,
    params: parsed.data,
  };
};
