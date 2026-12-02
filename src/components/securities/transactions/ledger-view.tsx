"use client";

import Modal from "@/components/common/modal";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type {
  LedgerReferenceDataDto,
  LedgerRowDto,
} from "@/lib/transactions/dto";
import {
  EMPTY_LEDGER_FILTER,
  type LedgerFilterState,
  toLedgerFilter,
} from "@/lib/transactions/filters";
import { TRANSACTION_FLOW_LABELS } from "@/lib/transactions/labels";
import {
  TRANSACTION_FLOWS,
  type TransactionFlow,
} from "@/lib/transactions/types";
import { api } from "@/trpc/react";
import { RiAddFill, RiArrowDownSLine } from "@remixicon/react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { LedgerFilters } from "./ledger-filters";
import { LedgerTable } from "./ledger-table";
import { ReverseTransactionForm } from "./reverse-transaction-form";
import { TransactionDetailSheet } from "./transaction-detail-sheet";
import { TransactionFlowForm } from "./transaction-flow-form";

const PAGE_SIZE = 25;

interface LedgerViewProps {
  reference: LedgerReferenceDataDto;
  /** Today as yyyy-mm-dd (UTC), computed on the server. Ledger dates are UTC days. */
  today: string;
}

export function LedgerView({ reference, today }: LedgerViewProps) {
  const router = useRouter();
  const utils = api.useUtils();
  const [filterState, setFilterState] =
    useState<LedgerFilterState>(EMPTY_LEDGER_FILTER);
  const filter = useMemo(() => toLedgerFilter(filterState), [filterState]);
  const [selected, setSelected] = useState<LedgerRowDto | null>(null);
  const [flow, setFlow] = useState<TransactionFlow | null>(null);
  const [reversing, setReversing] = useState<LedgerRowDto | null>(null);

  const ledger = api.transactions.list.useInfiniteQuery(
    { filter, limit: PAGE_SIZE },
    { getNextPageParam: (page) => page.nextCursor ?? undefined },
  );
  const rows = useMemo(
    () => ledger.data?.pages.flatMap((page) => page.items) ?? [],
    [ledger.data],
  );

  const record = api.transactions.record.useMutation();
  const reverse = api.transactions.reverse.useMutation();

  const afterWrite = async (message: string) => {
    toast.success(message);
    await utils.transactions.invalidate();
    router.refresh();
  };

  const openDocument = async (documentId: string) => {
    try {
      const { url } = await utils.transactions.documentUrl.fetch({
        documentId,
      });
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      toast.error("Could not open the document");
    }
  };

  const selectById = async (id: string) => {
    try {
      setSelected(await utils.transactions.get.fetch({ id }));
    } catch {
      toast.error("Could not load the transaction");
    }
  };

  return (
    <div className="flex flex-col gap-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-medium">Transactions</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Append-only ledger of every movement of shares and options.
          </p>
        </div>
        {reference.canCreate && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button>
                <RiAddFill className="mr-1 h-4 w-4" aria-hidden />
                Record transaction
                <RiArrowDownSLine className="ml-1 h-4 w-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {TRANSACTION_FLOWS.map((f) => (
                <DropdownMenuItem key={f} onSelect={() => setFlow(f)}>
                  {TRANSACTION_FLOW_LABELS[f]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      <LedgerFilters
        value={filterState}
        onChange={setFilterState}
        stakeholders={reference.stakeholders}
        shareClasses={reference.shareClasses}
        equityPlans={reference.equityPlans}
      />

      <Card className="mt-1">
        {ledger.isError ? (
          <p role="alert" className="p-6 text-sm text-destructive">
            {ledger.error.message}
          </p>
        ) : (
          <LedgerTable
            rows={rows}
            onSelect={setSelected}
            hasMore={Boolean(ledger.hasNextPage)}
            isLoadingMore={ledger.isFetchingNextPage}
            onLoadMore={() => void ledger.fetchNextPage()}
            emptyMessage={
              ledger.isLoading
                ? "Loading…"
                : "No transactions match these filters."
            }
          />
        )}
      </Card>

      <TransactionDetailSheet
        row={selected}
        onOpenChange={(open) => !open && setSelected(null)}
        canReverse={reference.canCreate}
        onReverse={(row) => {
          setSelected(null);
          setReversing(row);
        }}
        onOpenDocument={openDocument}
        onSelectTransaction={selectById}
      />

      {flow && (
        <Modal
          size="2xl"
          title={TRANSACTION_FLOW_LABELS[flow]}
          dialogProps={{
            open: true,
            onOpenChange: (open) => !open && setFlow(null),
          }}
        >
          <TransactionFlowForm
            key={flow}
            flow={flow}
            reference={reference}
            today={today}
            onSubmit={(input) => record.mutateAsync(input)}
            onDone={async (result) => {
              setFlow(null);
              await afterWrite(result.message);
            }}
          />
        </Modal>
      )}

      {reversing && (
        <Modal
          size="xl"
          title="Reverse ledger entry"
          dialogProps={{
            open: true,
            onOpenChange: (open) => !open && setReversing(null),
          }}
        >
          <ReverseTransactionForm
            row={reversing}
            documents={reference.documents}
            today={today}
            onSubmit={(input) => reverse.mutateAsync(input)}
            onDone={async (result) => {
              setReversing(null);
              await afterWrite(result.message);
            }}
          />
        </Modal>
      )}
    </div>
  );
}
