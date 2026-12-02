import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  EMPTY_CELL,
  formatAssumptionValue,
  formatMoney,
  formatPercent,
  formatShares,
  moneyByCurrency,
} from "@/lib/captable-view/format";
import type {
  CapTableViewModel,
  ConvertibleAssumption,
} from "@/lib/captable-view/types";

const AssumptionList = ({
  assumptions,
  locale,
}: {
  assumptions: ConvertibleAssumption[];
  locale: string;
}) => (
  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
    {assumptions.map((assumption) => (
      <div key={assumption.key} className="contents">
        <dt className="text-muted-foreground">{assumption.label}</dt>
        <dd className="tabular-nums">
          {formatAssumptionValue(assumption, locale)}
        </dd>
      </div>
    ))}
  </dl>
);

type ConvertiblesProFormaProps = {
  view: CapTableViewModel;
};

/**
 * Pro-forma conversion of outstanding SAFEs and convertible notes, with every
 * assumption the engine used shown next to the result.
 */
const ConvertiblesProFormaSection = ({ view }: ConvertiblesProFormaProps) => {
  const { convertibles, locale } = view;

  if (convertibles.rows.length === 0) {
    return null;
  }

  return (
    <section data-testid="convertibles-pro-forma">
      <h4 className="font-medium">Convertibles (pro forma)</h4>
      <p className="text-sm text-muted-foreground">
        {convertibles.includedInFullyDiluted
          ? "As-converted shares are included in the fully-diluted total above."
          : "Illustrative conversion. Not included in the totals above until the instruments convert."}
      </p>

      {convertibles.assumptions.length > 0 && (
        <Card className="mt-4 p-4" data-testid="conversion-assumptions">
          <h5 className="mb-2 text-sm font-medium">Conversion assumptions</h5>
          <AssumptionList
            assumptions={convertibles.assumptions}
            locale={locale}
          />
        </Card>
      )}

      <Card className="mt-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Instrument</TableHead>
              <TableHead scope="col">Holder</TableHead>
              <TableHead scope="col" className="text-right">
                Principal
              </TableHead>
              <TableHead scope="col" className="text-right">
                Accrued interest
              </TableHead>
              <TableHead scope="col" className="text-right">
                Conversion price
              </TableHead>
              <TableHead scope="col" className="text-right">
                As-converted shares
              </TableHead>
              <TableHead scope="col" className="text-right">
                Ownership
              </TableHead>
              <TableHead scope="col">Terms</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {convertibles.rows.map((row) => (
              <TableRow key={row.id} className="border-none align-top">
                <TableCell>
                  <div className="font-medium">{row.instrumentLabel}</div>
                  <div className="text-xs text-muted-foreground">
                    {row.publicId}
                  </div>
                </TableCell>
                <TableCell>{row.holderName}</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">
                  {formatMoney(row.principal, locale)}
                </TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">
                  {row.accruedInterest
                    ? formatMoney(row.accruedInterest, locale)
                    : EMPTY_CELL}
                </TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">
                  {row.conversionPrice
                    ? formatMoney(row.conversionPrice, locale)
                    : EMPTY_CELL}
                  <div className="text-xs text-muted-foreground">
                    {row.conversionMethod}
                  </div>
                </TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">
                  {row.asConvertedShares
                    ? formatShares(row.asConvertedShares, locale)
                    : EMPTY_CELL}
                  {row.targetShareClassName && (
                    <div className="text-xs text-muted-foreground">
                      {row.targetShareClassName}
                    </div>
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">
                  {row.ownership
                    ? formatPercent(row.ownership, locale)
                    : EMPTY_CELL}
                </TableCell>
                <TableCell>
                  <AssumptionList
                    assumptions={row.assumptions}
                    locale={locale}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={2}>Total</TableCell>
              <TableCell className="whitespace-nowrap text-right tabular-nums">
                {convertibles.totals.principalInOtherCurrencies
                  ? moneyByCurrency(
                      convertibles.totals.principalByCurrency,
                      convertibles.totals.principal.currency,
                    )
                      .map((total) => formatMoney(total, locale))
                      .join(" + ")
                  : formatMoney(convertibles.totals.principal, locale)}
              </TableCell>
              <TableCell colSpan={2} />
              <TableCell className="whitespace-nowrap text-right tabular-nums">
                {formatShares(convertibles.totals.asConvertedShares, locale)}
              </TableCell>
              <TableCell colSpan={2} />
            </TableRow>
          </TableFooter>
        </Table>
      </Card>
    </section>
  );
};

export default ConvertiblesProFormaSection;
