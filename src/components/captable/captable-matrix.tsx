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
import type { CapTableView } from "@/lib/captable-view/types";

type CapTableMatrixProps = {
  view: CapTableView;
};

const NumericCell = ({ children }: { children: React.ReactNode }) => (
  <TableCell className="whitespace-nowrap text-right tabular-nums">
    {children}
  </TableCell>
);

const NumericHead = ({ children }: { children: React.ReactNode }) => (
  <TableHead className="whitespace-nowrap text-right">{children}</TableHead>
);

const CapTableMatrix = ({ view }: CapTableMatrixProps) => {
  const { locale, shareClasses, rows, pools, totals } = view;
  const fullyDiluted = view.mode === "fully-diluted";
  const shares = (value: string) =>
    formatShares(value, locale, { blankZero: true });
  const blankClassCells = shareClasses.map((shareClass) => (
    <NumericCell key={shareClass.id}>—</NumericCell>
  ));
  const columnCount = shareClasses.length + (fullyDiluted ? 7 : 5);

  return (
    <Card data-testid="captable-matrix">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Stakeholder</TableHead>
            <TableHead>Relationship</TableHead>
            {shareClasses.map((shareClass) => (
              <NumericHead key={shareClass.id}>{shareClass.name}</NumericHead>
            ))}
            {fullyDiluted && <NumericHead>Options</NumericHead>}
            {fullyDiluted && <NumericHead>Warrants</NumericHead>}
            <NumericHead>
              {fullyDiluted ? "Fully diluted" : "Outstanding"}
            </NumericHead>
            <NumericHead>Ownership</NumericHead>
            <NumericHead>Invested</NumericHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 && pools.length === 0 && (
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
              <NumericCell>{formatShares(row.total, locale)}</NumericCell>
              <NumericCell>{formatPercent(row.ownership, locale)}</NumericCell>
              <NumericCell>{formatMoney(row.invested, locale)}</NumericCell>
            </TableRow>
          ))}

          {fullyDiluted &&
            pools.map((pool) => (
              <TableRow key={pool.id} className="border-none">
                <TableCell className="font-medium">{pool.name}</TableCell>
                <TableCell className="text-muted-foreground">
                  Unallocated pool
                </TableCell>
                {blankClassCells}
                <NumericCell>—</NumericCell>
                <NumericCell>—</NumericCell>
                <NumericCell>{formatShares(pool.available, locale)}</NumericCell>
                <NumericCell>
                  {formatPercent(pool.ownership, locale)}
                </NumericCell>
                <NumericCell>—</NumericCell>
              </TableRow>
            ))}

          {fullyDiluted && view.convertiblesAsConverted && (
            <TableRow className="border-none">
              <TableCell className="font-medium">Convertibles</TableCell>
              <TableCell className="text-muted-foreground">
                As-converted (pro forma)
              </TableCell>
              {blankClassCells}
              <NumericCell>—</NumericCell>
              <NumericCell>—</NumericCell>
              <NumericCell>
                {formatShares(view.convertiblesAsConverted.shares, locale)}
              </NumericCell>
              <NumericCell>
                {formatPercent(view.convertiblesAsConverted.ownership, locale)}
              </NumericCell>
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
            {fullyDiluted && <NumericCell>{shares(totals.options)}</NumericCell>}
            {fullyDiluted && (
              <NumericCell>{shares(totals.warrants)}</NumericCell>
            )}
            <NumericCell>{formatShares(totals.total, locale)}</NumericCell>
            <NumericCell>{formatPercent(totals.ownership, locale)}</NumericCell>
            <NumericCell>{formatMoney(totals.invested, locale)}</NumericCell>
          </TableRow>
        </TableFooter>
      </Table>
    </Card>
  );
};

export default CapTableMatrix;
