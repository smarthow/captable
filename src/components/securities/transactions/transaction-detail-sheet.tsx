"use client";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { LedgerRowDto } from "@/lib/transactions/dto";
import {
  formatLedgerDate,
  formatMoney,
  formatQuantity,
} from "@/lib/transactions/format";
import { RiArrowGoBackLine, RiFileDownloadLine } from "@remixicon/react";
import type { ReactNode } from "react";
import { TransactionTypeBadge } from "./transaction-type-badge";

interface TransactionDetailSheetProps {
  row: LedgerRowDto | null;
  onOpenChange: (open: boolean) => void;
  canReverse: boolean;
  onReverse: (row: LedgerRowDto) => void;
  onOpenDocument: (documentId: string) => void;
  onSelectTransaction: (id: string) => void;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-5 gap-2 py-2 text-sm">
      <dt className="col-span-2 text-muted-foreground">{label}</dt>
      <dd className="col-span-3 break-words">{children}</dd>
    </div>
  );
}

export function TransactionDetailSheet({
  row,
  onOpenChange,
  canReverse,
  onReverse,
  onOpenDocument,
  onSelectTransaction,
}: TransactionDetailSheetProps) {
  // Reversals, already-reversed entries and derived entries (e.g. the share
  // issuance of an exercise, which is reversed with its parent) can't be
  // reversed directly; the server rejects them too.
  const reversible = Boolean(
    row && !row.reversedById && !row.reversalOfId && !row.parentTransactionId,
  );

  return (
    <Sheet open={row !== null} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {row && (
          <>
            <SheetHeader>
              <div>
                <TransactionTypeBadge
                  type={row.type}
                  reversalOfId={row.reversalOfId}
                />
              </div>
              <SheetTitle>
                {formatQuantity(row.quantity)}{" "}
                {row.security?.kind === "OPTION" ? "options" : "shares"}
              </SheetTitle>
              <SheetDescription>
                Effective {formatLedgerDate(row.effectiveDate)}. Ledger entries
                are permanent; corrections are recorded as reversals.
              </SheetDescription>
            </SheetHeader>

            <dl className="mt-4 divide-y" data-testid="transaction-detail">
              <Field label="From">{row.from?.name ?? "Company"}</Field>
              <Field label="To">{row.to?.name ?? "Company"}</Field>
              <Field label="Security">
                {row.shareClass?.name ?? row.equityPlan?.name ?? "—"}
                {row.security && (
                  <span className="block text-xs text-muted-foreground">
                    {row.security.label}
                  </span>
                )}
              </Field>
              <Field label="New certificate">
                {row.certificateNumber ?? "—"}
              </Field>
              <Field label="Cancelled certificate">
                {row.cancelledCertificateNumber ?? "—"}
              </Field>
              <Field label="Price per share">
                {formatMoney(row.pricePerShare, row.currency)}
              </Field>
              <Field label="Total">
                {formatMoney(row.totalAmount, row.currency)}
              </Field>
              <Field label="Approval date">
                {formatLedgerDate(row.approvalDate)}
              </Field>
              <Field label="Document">
                {row.document ? (
                  <Button
                    variant="link"
                    className="h-auto p-0"
                    onClick={() =>
                      row.document && onOpenDocument(row.document.id)
                    }
                  >
                    <RiFileDownloadLine className="mr-1 h-4 w-4" aria-hidden />
                    {row.document.name}
                  </Button>
                ) : (
                  "—"
                )}
              </Field>
              <Field label="Recorded by">
                {row.createdBy?.name ?? "—"}
                <span className="block text-xs text-muted-foreground">
                  {formatLedgerDate(row.createdAt)}
                </span>
              </Field>
              {row.parentTransactionId && (
                <Field label="Derived from">
                  <Button
                    variant="link"
                    className="h-auto p-0"
                    onClick={() =>
                      row.parentTransactionId &&
                      onSelectTransaction(row.parentTransactionId)
                    }
                  >
                    View parent entry
                  </Button>
                  <span className="block text-xs text-muted-foreground">
                    Reverse the parent entry to undo this one.
                  </span>
                </Field>
              )}
              {row.reversalOfId && (
                <Field label="Reverses">
                  <Button
                    variant="link"
                    className="h-auto p-0"
                    onClick={() =>
                      row.reversalOfId && onSelectTransaction(row.reversalOfId)
                    }
                  >
                    View original entry
                  </Button>
                </Field>
              )}
              {row.reversedById && (
                <Field label="Reversed by">
                  <Button
                    variant="link"
                    className="h-auto p-0"
                    onClick={() =>
                      row.reversedById && onSelectTransaction(row.reversedById)
                    }
                  >
                    View reversal entry
                  </Button>
                </Field>
              )}
              {row.notes && <Field label="Notes">{row.notes}</Field>}
            </dl>

            {canReverse && reversible && (
              <SheetFooter className="mt-6">
                <Button variant="outline" onClick={() => onReverse(row)}>
                  <RiArrowGoBackLine className="mr-1 h-4 w-4" aria-hidden />
                  Reverse entry
                </Button>
              </SheetFooter>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
