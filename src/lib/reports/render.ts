import { reportFilename } from "./format";
import { renderCsv } from "./renderers/csv";
import { renderPdf } from "./renderers/pdf";
import { renderXlsx } from "./renderers/xlsx";
import type { RenderedReport, ReportDocument, ReportFormat } from "./types";

export const CONTENT_TYPES: Record<ReportFormat, string> = {
  pdf: "application/pdf",
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/** Renders a report document into the requested file format. */
export const renderReport = async (
  reportId: string,
  doc: ReportDocument,
  format: ReportFormat,
  locale: string,
): Promise<RenderedReport> => {
  const filename = reportFilename(reportId, doc, format);
  switch (format) {
    case "pdf":
      return {
        body: await renderPdf(doc, locale),
        contentType: CONTENT_TYPES.pdf,
        filename,
      };
    case "csv":
      return { body: renderCsv(doc), contentType: CONTENT_TYPES.csv, filename };
    case "xlsx":
      return {
        body: renderXlsx(doc),
        contentType: CONTENT_TYPES.xlsx,
        filename,
      };
  }
};
