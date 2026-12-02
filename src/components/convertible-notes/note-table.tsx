"use client";

import { pushModal } from "@/components/modals";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table/data-table";
import { DataTableBody } from "@/components/ui/data-table/data-table-body";
import { SortButton } from "@/components/ui/data-table/data-table-buttons";
import { DataTableContent } from "@/components/ui/data-table/data-table-content";
import { DataTableHeader } from "@/components/ui/data-table/data-table-header";
import { DataTablePagination } from "@/components/ui/data-table/data-table-pagination";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  type ConvertibleNoteStatus,
  isConvertible,
} from "@/lib/captable/convertible-note";
import { formatMoney, formatPercent } from "@/lib/format-money";
import { api } from "@/trpc/react";
import type { RouterOutputs } from "@/trpc/shared";
import { RiMore2Fill } from "@remixicon/react";
import {
  type ColumnDef,
  type SortingState,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { MaturityAlertBadge, NoteStatusBadge } from "./badges";
import { NoteDetailSheet } from "./note-detail-sheet";

type Note = RouterOutputs["convertibleNote"]["list"]["data"][number];

export interface NotePermissions {
  canUpdate: boolean;
  canDelete: boolean;
}

const TRANSITION_LABEL: Partial<Record<ConvertibleNoteStatus, string>> = {
  PENDING: "Mark as pending signature",
  ACTIVE: "Mark as active",
  EXPIRED: "Mark as matured",
  REPAID: "Mark as repaid",
  CANCELLED: "Cancel note",
};

function useNoteMutations() {
  const router = useRouter();
  const onError = (e: { message: string }) => toast.error(e.message);
  const transition = api.convertibleNote.transition.useMutation({
    onSuccess: () => {
      toast.success("Status updated.");
      router.refresh();
    },
    onError,
  });
  const remove = api.convertibleNote.delete.useMutation({
    onSuccess: () => {
      toast.success("Convertible note deleted.");
      router.refresh();
    },
    onError,
  });
  return { transition, remove };
}

function editNote(note: Note) {
  pushModal("ConvertibleNoteModal", {
    title: `Edit ${note.publicId}`,
    subtitle: "Update the terms of this convertible note.",
    note,
  });
}

function NoteActionsMenu({
  note,
  permissions,
  onView,
}: {
  note: Note;
  permissions: NotePermissions;
  onView?: () => void;
}) {
  const { transition, remove } = useNoteMutations();
  const transitions = note.allowedTransitions.filter(
    (s) => s !== "CONVERTED" && TRANSITION_LABEL[s],
  );
  const deletable = note.status === "DRAFT" || note.status === "CANCELLED";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="h-8 w-8 p-0">
          <span className="sr-only">Open menu</span>
          <RiMore2Fill aria-hidden className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Actions</DropdownMenuLabel>
        {onView ? (
          <DropdownMenuItem onSelect={onView}>View details</DropdownMenuItem>
        ) : null}
        {permissions.canUpdate && note.editable ? (
          <DropdownMenuItem onSelect={() => editNote(note)}>
            Edit terms
          </DropdownMenuItem>
        ) : null}
        {permissions.canUpdate && isConvertible(note.status) ? (
          <DropdownMenuItem
            onSelect={() =>
              pushModal("ConvertNoteModal", {
                title: `Convert ${note.publicId}`,
                subtitle:
                  "Preview the conversion, choose the share class and record it in the ledger.",
                noteId: note.id,
              })
            }
          >
            Convert to equity
          </DropdownMenuItem>
        ) : null}
        {permissions.canUpdate && transitions.length ? (
          <>
            <DropdownMenuSeparator />
            {transitions.map((status) => (
              <DropdownMenuItem
                key={status}
                disabled={transition.isLoading}
                className={status === "CANCELLED" ? "text-red-500" : undefined}
                onSelect={() => transition.mutate({ id: note.id, status })}
              >
                {TRANSITION_LABEL[status]}
              </DropdownMenuItem>
            ))}
          </>
        ) : null}
        {permissions.canDelete && deletable ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-red-500"
              disabled={remove.isLoading}
              onSelect={() => remove.mutate({ id: note.id })}
            >
              Delete note
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const fmtDate = (d: Date | null) =>
  d ? new Date(d).toLocaleDateString("en-US", { timeZone: "UTC" }) : "—";

function buildColumns(
  permissions: NotePermissions,
  onView: (note: Note) => void,
): ColumnDef<Note>[] {
  const sortable =
    (label: string): ColumnDef<Note>["header"] =>
    ({ column }) => (
      <SortButton
        label={label}
        onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
      />
    );

  return [
    {
      accessorKey: "publicId",
      header: sortable("ID"),
      cell: ({ row }) => (
        <button
          type="button"
          className="font-medium hover:underline"
          onClick={() => onView(row.original)}
        >
          {row.original.publicId}
        </button>
      ),
    },
    {
      id: "stakeholder",
      accessorFn: (n) => n.stakeholder.name,
      header: sortable("Investor"),
    },
    {
      id: "principal",
      // Sorting compares numerically within a currency for display only.
      accessorFn: (n) => Number(n.capital),
      header: sortable("Principal"),
      cell: ({ row }) => (
        <span className="tabular-nums">
          {formatMoney(row.original.capital, row.original.currency)}
        </span>
      ),
    },
    {
      id: "interestRate",
      accessorFn: (n) => n.interestRatePct ?? "",
      header: "Rate",
      cell: ({ row }) => formatPercent(row.original.interestRatePct),
    },
    {
      id: "accruedInterest",
      accessorFn: (n) => Number(n.accruedInterest),
      header: sortable("Accrued interest"),
      cell: ({ row }) => (
        <span className="tabular-nums">
          {formatMoney(row.original.accruedInterest, row.original.currency)}
        </span>
      ),
    },
    {
      id: "maturityDate",
      accessorFn: (n) => (n.maturityDate ? new Date(n.maturityDate) : null),
      header: sortable("Maturity"),
      sortingFn: "datetime",
      cell: ({ row }) => (
        <div className="flex flex-col items-start gap-1">
          <span>{fmtDate(row.original.maturityDate)}</span>
          <MaturityAlertBadge alert={row.original.maturityAlert} />
        </div>
      ),
    },
    {
      accessorKey: "status",
      header: sortable("Status"),
      cell: ({ row }) => <NoteStatusBadge status={row.original.status} />,
    },
    {
      id: "actions",
      enableHiding: false,
      cell: ({ row }) => (
        <div className="text-right">
          <NoteActionsMenu
            note={row.original}
            permissions={permissions}
            onView={() => onView(row.original)}
          />
        </div>
      ),
    },
  ];
}

interface ConvertibleNoteTableProps {
  notes: Note[];
  permissions: NotePermissions;
  /** Renders the conversion preview for the selected note. */
  renderConversion?: (note: Note) => ReactNode;
}

export function ConvertibleNoteTable({
  notes,
  permissions,
  renderConversion,
}: ConvertibleNoteTableProps) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = notes.find((n) => n.id === selectedId) ?? null;

  const table = useReactTable({
    data: notes,
    columns: buildColumns(permissions, (n) => setSelectedId(n.id)),
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    state: { sorting },
  });

  return (
    <>
      <DataTable table={table}>
        <DataTableContent>
          <DataTableHeader />
          <DataTableBody />
        </DataTableContent>
        <DataTablePagination />
      </DataTable>
      <NoteDetailSheet
        note={selected}
        onOpenChange={(open) => !open && setSelectedId(null)}
        actions={
          selected ? (
            <NoteActionsMenu note={selected} permissions={permissions} />
          ) : null
        }
        conversion={selected ? renderConversion?.(selected) : null}
      />
    </>
  );
}
