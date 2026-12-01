import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  formatDate,
  formatMoney,
  formatShares,
} from "@/lib/fundraise/format";
import type { InvestmentView } from "@/lib/fundraise/types";

export function InvestmentsTable({
  investments,
  locale,
}: {
  investments: InvestmentView[];
  locale?: string;
}) {
  return (
    <Table data-testid="investments-table">
      <TableHeader>
        <TableRow>
          <TableHead>Investor</TableHead>
          <TableHead>Round</TableHead>
          <TableHead>Class</TableHead>
          <TableHead>Date</TableHead>
          <TableHead className="text-right">Amount</TableHead>
          <TableHead className="text-right">Original amount</TableHead>
          <TableHead className="text-right">Shares</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {investments.map((inv) => {
          const foreign = inv.originalCurrency !== inv.currency;
          return (
            <TableRow key={inv.id}>
              <TableCell className="font-medium">
                {inv.stakeholderName}
              </TableCell>
              <TableCell>{inv.roundName ?? "—"}</TableCell>
              <TableCell>{inv.shareClassName}</TableCell>
              <TableCell>{formatDate(inv.date, locale)}</TableCell>
              <TableCell className="text-right tabular-nums">
                {formatMoney(inv.amount, inv.currency, locale)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {foreign ? (
                  <div>
                    <div>
                      {formatMoney(
                        inv.originalAmount,
                        inv.originalCurrency,
                        locale,
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      @ {inv.fxRate} on {formatDate(inv.fxDate, locale)}
                    </div>
                  </div>
                ) : (
                  "—"
                )}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatShares(inv.shares, locale)}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
