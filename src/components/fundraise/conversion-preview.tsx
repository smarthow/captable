"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney } from "@/lib/format-money";
import { api } from "@/trpc/react";
import { type ReactNode, useId, useState } from "react";
import { NumericFormat } from "react-number-format";

const BASIS_LABEL = {
  CAP: "Valuation cap price",
  DISCOUNT: "Discounted round price",
  ROUND_PRICE: "Round price",
} as const;

export interface ConversionInputs {
  conversionDate: string;
  roundPricePerShare: string;
  companyCapitalization: string;
}

interface ConversionPreviewProps {
  instrument: { type: "SAFE" | "CONVERTIBLE_NOTE"; id: string };
  /** Extra controls shown under a successful preview (e.g. "Convert"). */
  renderActions?: (inputs: ConversionInputs) => ReactNode;
}

/**
 * What-if conversion of a SAFE or convertible note at a priced round. All
 * figures come from the cap table engine on the server; nothing is computed
 * here and nothing is written.
 */
export function ConversionPreview({
  instrument,
  renderActions,
}: ConversionPreviewProps) {
  const id = useId();
  const [conversionDate, setConversionDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [roundPricePerShare, setRoundPrice] = useState("");
  const [companyCapitalization, setCapitalization] = useState("");
  const [submitted, setSubmitted] = useState<ConversionInputs | null>(null);

  const preview = api.conversionPreview.preview.useQuery(
    {
      instrument,
      ...(submitted ?? {
        conversionDate,
        roundPricePerShare: "0",
        companyCapitalization: "0",
      }),
    },
    { enabled: !!submitted, retry: false },
  );
  const data = preview.data;

  return (
    <section className="rounded-md border p-4">
      <h4 className="text-sm font-medium">Conversion preview</h4>
      <p className="mt-1 text-xs text-muted-foreground">
        Simulates conversion at a priced round. Nothing is issued.
      </p>

      <form
        className="mt-3 grid gap-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted({
            conversionDate,
            roundPricePerShare,
            companyCapitalization,
          });
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-date`}>Round date</Label>
          <Input
            id={`${id}-date`}
            type="date"
            value={conversionDate}
            onChange={(e) => setConversionDate(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-price`}>Price per share</Label>
          <NumericFormat
            id={`${id}-price`}
            customInput={Input}
            thousandSeparator
            decimalScale={10}
            allowNegative={false}
            value={roundPricePerShare}
            onValueChange={(v) => setRoundPrice(v.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-cap`}>Company capitalization</Label>
          <NumericFormat
            id={`${id}-cap`}
            customInput={Input}
            thousandSeparator
            decimalScale={0}
            allowNegative={false}
            placeholder="Fully-diluted shares"
            value={companyCapitalization}
            onValueChange={(v) => setCapitalization(v.value)}
          />
        </div>
        <div className="sm:col-span-3">
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={!roundPricePerShare || !companyCapitalization}
            loading={preview.isFetching}
          >
            Preview conversion
          </Button>
        </div>
      </form>

      {preview.error ? (
        <p className="mt-3 text-sm text-red-600">{preview.error.message}</p>
      ) : null}

      {data ? (
        <div className="mt-4 space-y-3">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-muted-foreground">Converting amount</dt>
              <dd className="font-medium tabular-nums">
                {formatMoney(data.conversionAmount, data.currency)}
              </dd>
              <dd className="text-xs text-muted-foreground tabular-nums">
                {formatMoney(data.principal, data.currency)} principal +{" "}
                {formatMoney(data.accruedInterest, data.currency)} interest
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Conversion price</dt>
              <dd className="font-medium tabular-nums">
                {data.currency} {data.conversionPrice}
              </dd>
              <dd className="text-xs text-muted-foreground">
                {BASIS_LABEL[data.priceBasis]}
              </dd>
            </div>
            <div className="col-span-2">
              <dt className="text-muted-foreground">Shares issued</dt>
              <dd className="text-xl font-semibold tabular-nums">
                {BigInt(data.shares).toLocaleString("en-US")}
              </dd>
            </div>
          </dl>
          {data.assumptions.length ? (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
              {data.assumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          ) : null}
          {submitted && renderActions ? renderActions(submitted) : null}
        </div>
      ) : null}
    </section>
  );
}
