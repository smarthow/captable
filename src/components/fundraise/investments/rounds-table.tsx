import { Badge } from "@/components/ui/badge";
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
  formatPrice,
  formatShares,
} from "@/lib/fundraise/format";
import type { FundingRoundView } from "@/lib/fundraise/types";

const STATUS_VARIANT = {
  SCENARIO: "info",
  DRAFT: "secondary",
  CLOSED: "success",
  CANCELLED: "destructive",
} as const;

const STATUS_LABEL = {
  SCENARIO: "Scenario",
  DRAFT: "Draft",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
} as const;

export function RoundsTable({
  rounds,
  locale,
}: {
  rounds: FundingRoundView[];
  locale?: string;
}) {
  return (
    <Table data-testid="rounds-table">
      <TableHeader>
        <TableRow>
          <TableHead>Round</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Class</TableHead>
          <TableHead>Closing</TableHead>
          <TableHead className="text-right">Price / share</TableHead>
          <TableHead className="text-right">Pre-money</TableHead>
          <TableHead className="text-right">Raised</TableHead>
          <TableHead className="text-right">Shares issued</TableHead>
          <TableHead className="text-right">Investors</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rounds.map((r) => (
          <TableRow key={r.id}>
            <TableCell>
              <div className="font-medium">{r.name}</div>
              <div className="text-xs text-muted-foreground">
                {r.roundType?.replaceAll("_", " ") ?? "—"}
              </div>
            </TableCell>
            <TableCell>
              <Badge variant={STATUS_VARIANT[r.status]}>
                {STATUS_LABEL[r.status]}
              </Badge>
            </TableCell>
            <TableCell>{r.shareClassName ?? "—"}</TableCell>
            <TableCell>{formatDate(r.closingDate, locale)}</TableCell>
            <TableCell className="text-right tabular-nums">
              {formatPrice(r.pricePerShare, r.currency, locale)}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {formatMoney(r.preMoneyValuation, r.currency, locale)}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {formatMoney(r.amountRaised, r.currency, locale)}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {formatShares(r.sharesIssued, locale)}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {r.investorCount}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
