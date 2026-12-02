import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { formatMoney } from "@/lib/format-money";
import type { RouterOutputs } from "@/trpc/shared";
import { RiAlarmWarningLine } from "@remixicon/react";
import { maturityAlertLabel } from "./badges";

type ListOutput = RouterOutputs["convertibleNote"]["list"];

export function ConvertibleNotesSummaryCards({
  summary,
}: {
  summary: ListOutput["summary"];
}) {
  if (!summary.totals.length) return null;
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {summary.totals.map((t) => (
        <Card key={t.currency} className="p-5">
          <p className="text-sm text-muted-foreground">
            Outstanding · {t.currency} · {t.count} note
            {t.count === 1 ? "" : "s"}
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {formatMoney(t.outstandingAmount, t.currency)}
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
            <div>
              <dt className="text-muted-foreground">Principal</dt>
              <dd className="tabular-nums">
                {formatMoney(t.principal, t.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Accrued interest</dt>
              <dd className="tabular-nums">
                {formatMoney(t.accruedInterest, t.currency)}
              </dd>
            </div>
          </dl>
        </Card>
      ))}
    </div>
  );
}

/** Lists notes that are overdue or mature within 60 days. */
export function MaturityAlertsBanner({ notes }: { notes: ListOutput["data"] }) {
  const flagged = notes
    .filter((n) => n.maturityAlert)
    .sort(
      (a, b) =>
        (a.maturityAlert?.daysToMaturity ?? 0) -
        (b.maturityAlert?.daysToMaturity ?? 0),
    );
  if (!flagged.length) return null;

  const urgent = flagged.some((n) => n.maturityAlert?.level !== "DUE_60");

  return (
    <Alert
      variant={urgent ? "destructive" : "default"}
      className={urgent ? undefined : "border-yellow-300 bg-yellow-50"}
    >
      <RiAlarmWarningLine className="h-4 w-4" aria-hidden />
      <AlertTitle>
        {flagged.length} note{flagged.length === 1 ? "" : "s"} need
        {flagged.length === 1 ? "s" : ""} attention
      </AlertTitle>
      <AlertDescription>
        <ul className="mt-1 space-y-0.5">
          {flagged.map((n) => (
            <li key={n.id}>
              <span className="font-medium">{n.publicId}</span> ·{" "}
              {n.stakeholder.name} ·{" "}
              {formatMoney(n.outstandingAmount, n.currency)} ·{" "}
              {n.maturityAlert ? maturityAlertLabel(n.maturityAlert) : null}
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
