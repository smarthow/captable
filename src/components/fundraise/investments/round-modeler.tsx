"use client";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  currencyMinorUnits,
  formatMoney,
  formatPct,
  formatPrice,
  formatShares,
  percentToFraction,
} from "@/lib/fundraise/format";
import type { TModelRound } from "@/lib/fundraise/schema";
import { api } from "@/trpc/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { NumericFormat } from "react-number-format";
import { toast } from "sonner";
import { PackWarnings } from "./pack-warnings";

type ModelerState = {
  preMoneyValuation: string;
  newMoney: string;
  targetPostPoolPercent: string;
  convertOutstanding: boolean;
};

const MoneyInput = ({
  id,
  value,
  currency,
  onChange,
}: {
  id: string;
  value: string;
  currency: string;
  onChange: (v: string) => void;
}) => (
  <NumericFormat
    id={id}
    thousandSeparator
    decimalScale={currencyMinorUnits(currency)}
    allowNegative={false}
    prefix={`${currency} `}
    value={value}
    customInput={Input}
    // `values.value` is the unformatted string: no float conversion.
    onValueChange={(values) => onChange(values.value)}
  />
);

const ROW_KIND_LABEL = {
  existing: "Existing",
  pool: "Option pool",
  converted: "Converted",
  "new-investor": "New money",
} as const;

export function RoundModeler({
  currency,
  canSave,
  locale,
}: {
  currency: string;
  canSave: boolean;
  locale?: string;
}) {
  const router = useRouter();
  const [form, setForm] = useState<ModelerState>({
    preMoneyValuation: "",
    newMoney: "",
    targetPostPoolPercent: "10",
    convertOutstanding: true,
  });
  const [submitted, setSubmitted] = useState<TModelRound | null>(null);
  const [scenarioName, setScenarioName] = useState("");

  const model = api.fundraise.modelRound.useQuery(submitted as TModelRound, {
    enabled: submitted !== null,
    retry: false,
  });

  const save = api.fundraise.saveScenario.useMutation({
    onSuccess: () => {
      toast.success("Scenario saved. Nothing was issued.");
      setScenarioName("");
      router.refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  const canModel =
    form.preMoneyValuation !== "" &&
    form.newMoney !== "" &&
    form.targetPostPoolPercent !== "";

  const onModel = () => {
    setSubmitted({
      preMoneyValuation: form.preMoneyValuation,
      newMoney: form.newMoney,
      targetPostPoolPct: percentToFraction(form.targetPostPoolPercent),
      convertOutstanding: form.convertOutstanding,
      investors: [],
    });
  };

  const result = model.data;

  return (
    <div className="flex flex-col gap-y-4" data-testid="round-modeler">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Model a priced round</CardTitle>
          <p className="text-sm text-muted-foreground">
            Pro-forma only. The option pool top-up is shuffled into the
            pre-money, so existing holders absorb it. Nothing is issued until
            you record the round.
          </p>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-4">
          <div className="flex flex-col gap-y-2">
            <Label htmlFor="pre-money">Pre-money valuation</Label>
            <MoneyInput
              id="pre-money"
              currency={currency}
              value={form.preMoneyValuation}
              onChange={(v) => setForm((f) => ({ ...f, preMoneyValuation: v }))}
            />
          </div>
          <div className="flex flex-col gap-y-2">
            <Label htmlFor="new-money">New money</Label>
            <MoneyInput
              id="new-money"
              currency={currency}
              value={form.newMoney}
              onChange={(v) => setForm((f) => ({ ...f, newMoney: v }))}
            />
          </div>
          <div className="flex flex-col gap-y-2">
            <Label htmlFor="pool">Target post-round pool</Label>
            <NumericFormat
              id="pool"
              decimalScale={2}
              allowNegative={false}
              suffix=" %"
              isAllowed={(v) => (v.floatValue ?? 0) < 100}
              value={form.targetPostPoolPercent}
              customInput={Input}
              onValueChange={(v) =>
                setForm((f) => ({ ...f, targetPostPoolPercent: v.value }))
              }
            />
          </div>
          <div className="flex items-end gap-x-2 pb-2">
            <Checkbox
              id="convert"
              checked={form.convertOutstanding}
              onCheckedChange={(c) =>
                setForm((f) => ({ ...f, convertOutstanding: c === true }))
              }
            />
            <Label htmlFor="convert" className="leading-tight">
              Convert outstanding SAFEs and notes
            </Label>
          </div>
          <div className="md:col-span-4">
            <Button disabled={!canModel || model.isFetching} onClick={onModel}>
              {model.isFetching ? "Modeling..." : "Model round"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {model.error ? (
        <p className="text-sm text-destructive">{model.error.message}</p>
      ) : null}

      {result ? (
        <Card data-testid="pro-forma-result">
          <CardHeader>
            <CardTitle className="text-base">Pro-forma result</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-y-4">
            <dl className="grid grid-cols-2 gap-4 md:grid-cols-5">
              {[
                [
                  "Price per share",
                  formatPrice(result.pricePerShare, result.currency, locale),
                ],
                [
                  "Post-money",
                  formatMoney(
                    result.postMoneyValuation,
                    result.currency,
                    locale,
                  ),
                ],
                [
                  "New money shares",
                  formatShares(result.newMoneyShares, locale),
                ],
                ["Pool top-up", formatShares(result.poolTopUpShares, locale)],
                [
                  "Converted shares",
                  formatShares(result.conversionShares, locale),
                ],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="font-medium tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>

            <PackWarnings warnings={result.warnings} />

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Holder</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Pre-round FD</TableHead>
                  <TableHead className="text-right">Pre %</TableHead>
                  <TableHead className="text-right">Post-round FD</TableHead>
                  <TableHead className="text-right">Post %</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.rows.map((row) => (
                  <TableRow key={row.key}>
                    <TableCell className="font-medium">{row.label}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {ROW_KIND_LABEL[row.kind]}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatShares(row.preShares, locale)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatPct(row.prePct, locale)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatShares(row.postShares, locale)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatPct(row.postPct, locale)}
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow className="font-medium">
                  <TableCell colSpan={2}>Total fully diluted</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatShares(result.preRoundFullyDiluted, locale)}
                  </TableCell>
                  <TableCell className="text-right">100.00%</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatShares(result.postRoundFullyDiluted, locale)}
                  </TableCell>
                  <TableCell className="text-right">100.00%</TableCell>
                </TableRow>
              </TableBody>
            </Table>

            {result.assumptions.length ? (
              <div>
                <h4 className="text-sm font-medium">Assumptions</h4>
                <ul className="mt-1 list-disc pl-5 text-sm text-muted-foreground">
                  {result.assumptions.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {canSave && submitted ? (
              <div className="flex items-end gap-x-2">
                <div className="flex flex-col gap-y-2">
                  <Label htmlFor="scenario-name">Scenario name</Label>
                  <Input
                    id="scenario-name"
                    placeholder="e.g. Seed at 8M pre"
                    value={scenarioName}
                    onChange={(e) => setScenarioName(e.target.value)}
                  />
                </div>
                <Button
                  variant="outline"
                  disabled={!scenarioName.trim() || save.isLoading}
                  onClick={() =>
                    save.mutate({
                      name: scenarioName,
                      roundType: "OTHER",
                      model: submitted,
                    })
                  }
                >
                  Save as scenario
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
