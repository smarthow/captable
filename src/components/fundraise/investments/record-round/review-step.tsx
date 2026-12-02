"use client";

import { Button } from "@/components/ui/button";
import {
  StepperModalFooter,
  StepperPrev,
  useStepper,
} from "@/components/ui/stepper";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatMoney, formatPrice, formatShares } from "@/lib/fundraise/format";
import { useFormValueState } from "@/providers/form-value-provider";
import { api } from "@/trpc/react";
import { PackWarnings } from "../pack-warnings";
import type { RecordRoundFormValues, RecordRoundOptions } from "./types";

export function ReviewStep({ stakeholders }: RecordRoundOptions) {
  const { next } = useStepper();
  const values = useFormValueState<RecordRoundFormValues>();
  const preview = api.fundraise.previewRound.useQuery(
    { ...values.details, investors: values.investors, documents: [] },
    { retry: false },
  );

  const nameOf = (id: string) =>
    stakeholders.find((s) => s.id === id)?.name ?? id;

  const blocked =
    !preview.data || preview.data.warnings.some((w) => w.severity === "error");

  return (
    <div className="flex flex-col gap-y-4">
      {preview.isLoading ? (
        <p className="text-sm text-muted-foreground">Computing issuance...</p>
      ) : null}
      {preview.error ? (
        <p className="text-sm text-destructive">{preview.error.message}</p>
      ) : null}
      {preview.data ? (
        <>
          <PackWarnings warnings={preview.data.warnings} />
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Investor</TableHead>
                <TableHead className="text-right">Original</TableHead>
                <TableHead className="text-right">
                  Amount ({preview.data.currency})
                </TableHead>
                <TableHead className="text-right">Shares</TableHead>
                <TableHead className="text-right">Residual</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {preview.data.issuances.map((i) => (
                <TableRow key={i.stakeholderId}>
                  <TableCell>{nameOf(i.stakeholderId)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {i.originalCurrency === preview.data.currency
                      ? "—"
                      : `${formatMoney(
                          i.originalAmount,
                          i.originalCurrency,
                        )} @ ${i.fxRate}`}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatMoney(i.amount, preview.data.currency)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatShares(i.shares)}
                    {i.sharesOverridden ? " *" : ""}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatMoney(i.residual, preview.data.currency)}
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="font-medium">
                <TableCell>
                  Total at{" "}
                  {formatPrice(
                    preview.data.pricePerShare,
                    preview.data.currency,
                  )}
                  /share
                </TableCell>
                <TableCell />
                <TableCell className="text-right tabular-nums">
                  {formatMoney(preview.data.totalAmount, preview.data.currency)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatShares(preview.data.totalShares)}
                </TableCell>
                <TableCell />
              </TableRow>
            </TableBody>
          </Table>
          <p className="text-xs text-muted-foreground">
            Shares are rounded down to whole shares; the residual is cash not
            converted. * manual override.
          </p>
        </>
      ) : null}
      <StepperModalFooter>
        <StepperPrev>Back</StepperPrev>
        <Button disabled={blocked} onClick={next}>
          Continue
        </Button>
      </StepperModalFooter>
    </div>
  );
}
