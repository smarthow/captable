"use client";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { formatMoney, formatPercent } from "@/lib/format-money";
import { getPresignedGetUrl } from "@/server/file-uploads";
import type { RouterOutputs } from "@/trpc/shared";
import { RiFileDownloadLine } from "@remixicon/react";
import type { ReactNode } from "react";
import { MaturityAlertBadge, NoteStatusBadge } from "./badges";

type Note = RouterOutputs["convertibleNote"]["list"]["data"][number];

const fmtDate = (d: Date | null) =>
  d
    ? new Date(d).toLocaleDateString("en-US", {
        timeZone: "UTC",
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "—";

const humanize = (v: string | null) =>
  v ? v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, " ") : "—";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right tabular-nums">{children}</dd>
    </div>
  );
}

interface NoteDetailSheetProps {
  note: Note | null;
  onOpenChange: (open: boolean) => void;
  /** Lifecycle / edit actions rendered in the header. */
  actions?: ReactNode;
  /** Conversion preview, shown for convertible notes. */
  conversion?: ReactNode;
}

export function NoteDetailSheet({
  note,
  onOpenChange,
  actions,
  conversion,
}: NoteDetailSheetProps) {
  const openDocument = async (key: string) => {
    const { url } = await getPresignedGetUrl(key);
    window.open(url, "_blank");
  };

  return (
    <Sheet open={!!note} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        {note ? (
          <>
            <SheetHeader>
              <div className="flex items-center gap-2">
                <SheetTitle>{note.publicId}</SheetTitle>
                <NoteStatusBadge status={note.status} />
                <MaturityAlertBadge alert={note.maturityAlert} />
              </div>
              <SheetDescription>
                {note.stakeholder.name} ·{" "}
                {humanize(note.instrumentTemplateCode ?? note.type)}
              </SheetDescription>
              {actions ? <div className="pt-2">{actions}</div> : null}
            </SheetHeader>

            <div className="mt-6 grid grid-cols-3 gap-3 rounded-md border p-4">
              <div>
                <p className="text-xs text-muted-foreground">Principal</p>
                <p className="font-medium tabular-nums">
                  {formatMoney(note.capital, note.currency)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">
                  Accrued interest
                </p>
                <p className="font-medium tabular-nums">
                  {formatMoney(note.accruedInterest, note.currency)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Outstanding</p>
                <p className="font-medium tabular-nums">
                  {formatMoney(note.outstandingAmount, note.currency)}
                </p>
              </div>
            </div>

            <h4 className="mt-6 text-sm font-medium">Conversion terms</h4>
            <dl className="divide-y">
              <Row label="Valuation cap">
                {note.conversionCap
                  ? formatMoney(note.conversionCap, note.currency)
                  : "—"}
              </Row>
              <Row label="Discount">{formatPercent(note.discountRatePct)}</Row>
              <Row label="MFN">{note.mfn ? "Yes" : "No"}</Row>
            </dl>

            <h4 className="mt-6 text-sm font-medium">Interest</h4>
            <dl className="divide-y">
              <Row label="Annual rate">
                {formatPercent(note.interestRatePct)}
              </Row>
              <Row label="Method">{humanize(note.interestMethod)}</Row>
              <Row label="Compounding">
                {note.interestMethod === "COMPOUND"
                  ? humanize(note.interestAccrual ?? "ANNUALLY")
                  : "—"}
              </Row>
              <Row label="Payment">
                {humanize(note.interestPaymentSchedule)}
              </Row>
            </dl>

            <h4 className="mt-6 text-sm font-medium">Dates</h4>
            <dl className="divide-y">
              <Row label="Issued">{fmtDate(note.issueDate)}</Row>
              <Row label="Board approval">
                {fmtDate(note.boardApprovalDate)}
              </Row>
              <Row label="Maturity">{fmtDate(note.maturityDate)}</Row>
              {note.settledAt ? (
                <Row label="Settled">{fmtDate(note.settledAt)}</Row>
              ) : null}
            </dl>

            {note.additionalTerms ? (
              <>
                <h4 className="mt-6 text-sm font-medium">Additional terms</h4>
                <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                  {note.additionalTerms}
                </p>
              </>
            ) : null}

            {conversion ? <div className="mt-6">{conversion}</div> : null}

            <h4 className="mt-6 text-sm font-medium">Documents</h4>
            {note.documents.length ? (
              <ul className="mt-1 space-y-1">
                {note.documents.map((doc) => (
                  <li key={doc.id}>
                    <button
                      type="button"
                      className="flex items-center gap-2 text-sm hover:underline"
                      onClick={() => openDocument(doc.bucket.key)}
                    >
                      <RiFileDownloadLine className="h-4 w-4" aria-hidden />
                      {doc.name}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                No documents attached.
              </p>
            )}
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
