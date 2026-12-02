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
import type { Money } from "@/lib/captable-view/types";
import type { OverviewSummaryRow } from "@/lib/overview/build-overview";
import {
  formatFraction,
  formatMoney,
  formatShares,
} from "@/lib/overview/format";

type SummaryTableProps = {
  rows: OverviewSummaryRow[];
  totalRaised: Money;
  locale: string;
};

const SummaryTable = ({ rows, totalRaised, locale }: SummaryTableProps) => (
  <Card className="mt-4">
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Share class</TableHead>
          <TableHead>Authorized shares</TableHead>
          <TableHead>Diluted shares</TableHead>
          <TableHead>Ownership</TableHead>
          <TableHead className="text-right">Amount raised</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.id} className="border-none">
            <TableCell className="font-medium">{row.name}</TableCell>
            <TableCell>
              {row.authorized === null
                ? "—"
                : formatShares(row.authorized, locale)}
            </TableCell>
            <TableCell>{formatShares(row.diluted, locale)}</TableCell>
            <TableCell>{formatFraction(row.ownership, locale)}</TableCell>
            <TableCell className="text-right">
              {row.raised === null
                ? "—"
                : formatMoney(row.raised.amount, row.raised.currency, locale)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell colSpan={4}>Total</TableCell>
          <TableCell className="text-right">
            {formatMoney(totalRaised.amount, totalRaised.currency, locale)}
          </TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  </Card>
);

export default SummaryTable;
