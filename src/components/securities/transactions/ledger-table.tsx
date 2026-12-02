"use client";

import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { LedgerRowDto } from "@/lib/transactions/dto";
import {
  formatLedgerDate,
  formatMoney,
  formatQuantity,
} from "@/lib/transactions/format";
import { cn } from "@/lib/utils";
import { RiArrowRightLine, RiAttachment2 } from "@remixicon/react";
import { TransactionTypeBadge } from "./transaction-type-badge";

interface LedgerTableProps {
  rows: LedgerRowDto[];
  onSelect: (row: LedgerRowDto) => void;
  hasMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
  emptyMessage?: string;
}

export function LedgerTable({
  rows,
  onSelect,
  hasMore,
  isLoadingMore,
  onLoadMore,
  emptyMessage = "No transactions match these filters.",
}: LedgerTableProps) {
  return (
    <div className="w-full">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Effective date</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Security</TableHead>
            <TableHead>Parties</TableHead>
            <TableHead className="text-right">Quantity</TableHead>
            <TableHead className="text-right">Price / share</TableHead>
            <TableHead>Approved</TableHead>
            <TableHead className="w-8">
              <span className="sr-only">Document</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={8}
                className="h-24 text-center text-sm text-muted-foreground"
              >
                {emptyMessage}
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row) => (
              <TableRow
                key={row.id}
                className={cn(
                  "cursor-pointer",
                  row.reversedById &&
                    "text-muted-foreground line-through decoration-muted-foreground/40",
                )}
                onClick={() => onSelect(row)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(row);
                  }
                }}
                tabIndex={0}
                data-testid="ledger-row"
              >
                <TableCell className="whitespace-nowrap">
                  {formatLedgerDate(row.effectiveDate)}
                </TableCell>
                <TableCell>
                  <TransactionTypeBadge
                    type={row.type}
                    reversalOfId={row.reversalOfId}
                  />
                </TableCell>
                <TableCell>
                  <div className="text-sm">
                    {row.shareClass?.name ?? row.equityPlan?.name ?? "—"}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {row.certificateNumber ?? row.security?.label ?? ""}
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-1 text-sm">
                    <span>{row.from?.name ?? "Company"}</span>
                    {row.to && row.to.id !== row.from?.id && (
                      <>
                        <RiArrowRightLine
                          className="h-3.5 w-3.5 text-muted-foreground"
                          aria-label="to"
                        />
                        <span>{row.to.name}</span>
                      </>
                    )}
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatQuantity(row.quantity)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatMoney(row.pricePerShare, row.currency)}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {formatLedgerDate(row.approvalDate)}
                </TableCell>
                <TableCell>
                  {row.document && (
                    <RiAttachment2
                      className="h-4 w-4 text-muted-foreground"
                      aria-label={`Document: ${row.document.name}`}
                    />
                  )}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
      {hasMore && (
        <div className="flex justify-center border-t p-3">
          <Button
            variant="outline"
            size="sm"
            onClick={onLoadMore}
            disabled={isLoadingMore}
          >
            {isLoadingMore ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
    </div>
  );
}
