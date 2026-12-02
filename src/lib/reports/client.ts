import type { ReportSummary } from "./registry";
import type { ReportFormat } from "./types";

export interface ReportFormState {
  format: ReportFormat;
  /** YYYY-MM-DD or "" for "today". */
  asOf: string;
  values: Record<string, string>;
}

export const initialFormState = (report: ReportSummary): ReportFormState => ({
  format: report.formats[0] as ReportFormat,
  asOf: "",
  values: Object.fromEntries(
    report.fields.flatMap((field) =>
      field.kind === "select"
        ? [[field.name, field.defaultValue ?? field.options[0]?.value ?? ""]]
        : [],
    ),
  ),
});

/** Missing required inputs, by field label (empty when the form is valid). */
export const missingRequired = (
  report: ReportSummary,
  state: ReportFormState,
) =>
  report.fields
    .filter(
      (f) => f.kind !== "select" && f.required && !state.values[f.name]?.trim(),
    )
    .map((f) => f.label);

export const reportDownloadUrl = (
  publicId: string,
  report: ReportSummary,
  state: ReportFormState,
) => {
  const query = new URLSearchParams({ format: state.format });
  if (report.supportsAsOf && state.asOf) query.set("asOf", state.asOf);
  for (const field of report.fields) {
    const value = state.values[field.name]?.trim();
    if (value) query.set(field.name, value);
  }
  return `/api/reports/${encodeURIComponent(publicId)}/${encodeURIComponent(
    report.id,
  )}?${query.toString()}`;
};

export const filenameFromDisposition = (
  header: string | null,
  fallback: string,
) => (header && /filename="([^"]+)"/.exec(header)?.[1]) || fallback;
