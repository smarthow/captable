// Based on the cap table matrix from captableinc/captable#561 (AGPL-3.0),
// reworked to render the engine's view model without any calculation.
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatMoney,
  formatPercent,
  formatShares,
  relationshipLabel,
} from "@/lib/captable-view/format";
import type { CapTableViewModel } from "@/lib/captable-view/types";

type CapTableMatrixProps = {
  view: CapTableViewModel;
};

const NumericCell = ({ children }: { children: React.ReactNode }) => (
  <TableCell className="whitespace-nowrap text-right tabular-nums">
    {children}
  </TableCell>
);

const NumericHead = ({ children }: { children: React.ReactNode }) => (
  <TableHead scope="col" className="whitespace-nowrap text-right">
    {children}
  </TableHead>
);

const CapTableMatrix = ({ view }: CapTableMatrixProps) => {
  const { locale, shareClasses, rows, pool, totals } = view;
  const fullyDiluted = view.mode === "fully-diluted";
  const shares = (value: string) =>
    formatShares(value, locale, { blankZero: true });
  const blankClassCells = shareClasses.map((shareClass) => (
    <NumericCell key={shareClass.id}>—</NumericCell>
  ));
  const columnCount = shareClasses.length + (fullyDiluted ? 8 : 5);

  return (
    <Card data-testid="captable-matrix">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Stakeholder</TableHead>
            <TableHead scope="col">Relationship</TableHead>
            {shareClasses.map((shareClass) => (
              <NumericHead key={shareClass.id}>{shareClass.name}</NumericHead>
            ))}
            {fullyDiluted && <NumericHead>Options</NumericHead>}
            {fullyDiluted && <NumericHead>Warrants</NumericHead>}
            {fullyDiluted && <NumericHead>Convertibles</NumericHead>}
            <NumericHead>
              {fullyDiluted ? "Fully diluted" : "Outstanding"}
            </NumericHead>
            <NumericHead>Ownership</NumericHead>
            <NumericHead>Invested</NumericHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 && !pool && (
            <TableRow className="border-none">
              <TableCell
                colSpan={columnCount}
                className="text-center text-muted-foreground"
              >
                No equity issued as of this date
              </TableCell>
            </TableRow>
          )}

          {rows.map((row) => (
            <TableRow key={row.stakeholderId} className="border-none">
              <TableCell className="font-medium">{row.name}</TableCell>
              <TableCell className="text-muted-foreground">
                {relationshipLabel(row.relationship)}
              </TableCell>
              {shareClasses.map((shareClass) => (
                <NumericCell key={shareClass.id}>
                  {shares(row.sharesByClass[shareClass.id] ?? "0")}
                </NumericCell>
              ))}
              {fullyDiluted && <NumericCell>{shares(row.options)}</NumericCell>}
              {fullyDiluted && (
                <NumericCell>{shares(row.warrants)}</NumericCell>
              )}
              {fullyDiluted && (
                <NumericCell>{shares(row.convertibles)}</NumericCell>
              )}
              <NumericCell>{formatShares(row.total, locale)}</NumericCell>
              <NumericCell>{formatPercent(row.ownership, locale)}</NumericCell>
              <NumericCell>
                {row.invested ? formatMoney(row.invested, locale) : "—"}
              </NumericCell>
            </TableRow>
          ))}

          {fullyDiluted && pool && (
            <TableRow className="border-none">
              <TableCell className="font-medium">Unallocated pool</TableCell>
              <TableCell className="text-muted-foreground">
                Available for grants
              </TableCell>
              {blankClassCells}
              <NumericCell>—</NumericCell>
              <NumericCell>—</NumericCell>
              <NumericCell>—</NumericCell>
              <NumericCell>{formatShares(pool.available, locale)}</NumericCell>
              <NumericCell>{formatPercent(pool.ownership, locale)}</NumericCell>
              <NumericCell>—</NumericCell>
            </TableRow>
          )}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={2}>Total</TableCell>
            {shareClasses.map((shareClass) => (
              <NumericCell key={shareClass.id}>
                {shares(totals.sharesByClass[shareClass.id] ?? "0")}
              </NumericCell>
            ))}
            {fullyDiluted && (
              <NumericCell>{shares(totals.options)}</NumericCell>
            )}
            {fullyDiluted && (
              <NumericCell>{shares(totals.warrants)}</NumericCell>
            )}
            {fullyDiluted && (
              <NumericCell>{shares(totals.convertibles)}</NumericCell>
            )}
            <NumericCell>{formatShares(totals.total, locale)}</NumericCell>
            <NumericCell>{formatPercent(totals.ownership, locale)}</NumericCell>
            <TableCell
              className="whitespace-nowrap text-right tabular-nums"
              title="All cash paid for shares as of this date, including holders who have since exited"
            >
              {totals.invested ? formatMoney(totals.invested, locale) : "—"}
              <div className="text-xs font-normal text-muted-foreground">
                Total invested (all-time)
              </div>
            </TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </Card>
  );
};

export default CapTableMatrix;
