/** @jsxRuntime automatic */
// Pragma: vitest (esbuild) defaults to the classic runtime; Next uses automatic.
import {
  Document,
  Page,
  StyleSheet,
  Text,
  View,
  renderToBuffer,
} from "@react-pdf/renderer";
import {
  assertValidDocument,
  columnHeader,
  displayCellText,
  isNumericColumn,
} from "../format";
import type { ReportColumn, ReportDocument, ReportTable } from "../types";

const styles = StyleSheet.create({
  page: {
    paddingTop: 32,
    paddingBottom: 48,
    paddingHorizontal: 32,
    fontSize: 8,
    fontFamily: "Helvetica",
    color: "#18181b",
  },
  header: { marginBottom: 14 },
  company: { fontSize: 9, color: "#71717a", marginBottom: 2 },
  title: { fontSize: 16, fontFamily: "Helvetica-Bold" },
  subtitle: { fontSize: 9, color: "#52525b", marginTop: 3 },
  meta: { fontSize: 8, color: "#71717a", marginTop: 4 },
  summary: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginBottom: 12,
    borderTop: "1 solid #e4e4e7",
    borderBottom: "1 solid #e4e4e7",
    paddingVertical: 6,
  },
  summaryItem: { width: "25%", paddingVertical: 3, paddingRight: 6 },
  summaryLabel: { fontSize: 7, color: "#71717a" },
  summaryValue: { fontSize: 10, fontFamily: "Helvetica-Bold", marginTop: 1 },
  tableTitle: {
    fontSize: 10,
    fontFamily: "Helvetica-Bold",
    marginTop: 10,
    marginBottom: 4,
  },
  row: {
    flexDirection: "row",
    borderBottom: "0.5 solid #e4e4e7",
    paddingVertical: 3,
  },
  headRow: {
    flexDirection: "row",
    borderBottom: "1 solid #a1a1aa",
    paddingBottom: 3,
  },
  totalsRow: {
    flexDirection: "row",
    borderTop: "1 solid #a1a1aa",
    paddingVertical: 3,
    fontFamily: "Helvetica-Bold",
  },
  headCell: { fontFamily: "Helvetica-Bold", color: "#3f3f46", paddingRight: 4 },
  cell: { paddingRight: 4 },
  right: { textAlign: "right" },
  empty: { color: "#71717a", paddingVertical: 6 },
  notes: { marginTop: 14, color: "#52525b" },
  note: { fontSize: 7, marginTop: 2 },
  footer: {
    position: "absolute",
    bottom: 20,
    left: 32,
    right: 32,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 7,
    color: "#a1a1aa",
  },
});

/** Text columns get twice the width of numeric/date columns. */
export const columnWidths = (columns: ReportColumn[]) => {
  const weights = columns.map((c) => (c.type === "text" ? 2 : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => `${((w / total) * 100).toFixed(3)}%`);
};

const PdfTable = ({
  table,
  locale,
}: { table: ReportTable; locale: string }) => {
  const widths = columnWidths(table.columns);
  const align = (column: ReportColumn) =>
    isNumericColumn(column) ? styles.right : {};

  return (
    <View>
      <Text style={styles.tableTitle}>{table.title}</Text>
      <View style={styles.headRow}>
        {table.columns.map((column, i) => (
          <Text
            key={column.key}
            style={[styles.headCell, align(column), { width: widths[i] }]}
          >
            {columnHeader(column)}
          </Text>
        ))}
      </View>
      {table.rows.length === 0 ? (
        <Text style={styles.empty}>No data.</Text>
      ) : (
        table.rows.map((row, ri) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static rows
          <View key={ri} style={styles.row} wrap={false}>
            {table.columns.map((column, i) => (
              <Text
                key={column.key}
                style={[styles.cell, align(column), { width: widths[i] }]}
              >
                {displayCellText(row[column.key], column, locale)}
              </Text>
            ))}
          </View>
        ))
      )}
      {table.totals ? (
        <View style={styles.totalsRow} wrap={false}>
          {table.columns.map((column, i) => (
            <Text
              key={column.key}
              style={[styles.cell, align(column), { width: widths[i] }]}
            >
              {displayCellText(table.totals?.[column.key], column, locale)}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
};

export const ReportPdf = ({
  doc,
  locale,
}: {
  doc: ReportDocument;
  locale: string;
}) => {
  const maxColumns = Math.max(...doc.tables.map((t) => t.columns.length));
  const orientation = maxColumns > 6 ? "landscape" : "portrait";
  const dateFmt = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });

  return (
    <Document title={`${doc.companyName} — ${doc.title}`} creator="Captable">
      <Page size="A4" orientation={orientation} style={styles.page}>
        <View style={styles.header}>
          <Text style={styles.company}>{doc.companyName}</Text>
          <Text style={styles.title}>{doc.title}</Text>
          {doc.subtitle ? (
            <Text style={styles.subtitle}>{doc.subtitle}</Text>
          ) : null}
          <Text style={styles.meta}>
            {doc.asOf ? `As of ${dateFmt.format(doc.asOf)} · ` : ""}
            Generated{" "}
            {doc.generatedAt.toISOString().replace("T", " ").slice(0, 16)} UTC
          </Text>
        </View>

        {doc.summary?.length ? (
          <View style={styles.summary}>
            {doc.summary.map((item) => (
              <View key={item.label} style={styles.summaryItem}>
                <Text style={styles.summaryLabel}>{item.label}</Text>
                <Text style={styles.summaryValue}>{item.value}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {doc.tables.map((table) => (
          <PdfTable key={table.title} table={table} locale={locale} />
        ))}

        {doc.notes?.length ? (
          <View style={styles.notes} wrap={false}>
            <Text style={styles.headCell}>Notes</Text>
            {doc.notes.map((note, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static notes
              <Text key={i} style={styles.note}>
                {`${i + 1}. ${note}`}
              </Text>
            ))}
          </View>
        ) : null}

        <View style={styles.footer} fixed>
          <Text>{`${doc.companyName} · ${doc.title}`}</Text>
          <Text
            render={({ pageNumber, totalPages }) =>
              `Page ${pageNumber} of ${totalPages}`
            }
          />
        </View>
      </Page>
    </Document>
  );
};

export const renderPdf = async (
  doc: ReportDocument,
  locale: string,
): Promise<Uint8Array> => {
  assertValidDocument(doc);
  const buffer = await renderToBuffer(<ReportPdf doc={doc} locale={locale} />);
  return new Uint8Array(buffer);
};
