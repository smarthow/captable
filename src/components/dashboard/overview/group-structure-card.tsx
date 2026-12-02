import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatFraction } from "@/lib/overview/format";
import type {
  GroupCompanyRef,
  GroupStructure,
} from "@/lib/overview/group-structure";
import Link from "next/link";

type Props = {
  group: GroupStructure;
  locale: string;
};

const CompanyLine = ({
  company,
  stakeLabel,
  locale,
}: {
  company: GroupCompanyRef;
  stakeLabel: string;
  locale: string;
}) => {
  const meta = [company.jurisdictionCode, company.functionalCurrency]
    .filter(Boolean)
    .join(" · ");

  return (
    <li
      className="flex items-center justify-between gap-4"
      data-testid="group-company"
    >
      <div className="min-w-0">
        {company.publicId ? (
          <Link
            href={`/${company.publicId}`}
            className="font-medium hover:underline"
          >
            {company.name}
          </Link>
        ) : (
          <span className="font-medium">{company.name}</span>
        )}
        {meta && <p className="text-xs text-muted-foreground">{meta}</p>}
      </div>
      {company.ownershipPct !== null && (
        <span className="whitespace-nowrap text-sm">
          {formatFraction(company.ownershipPct, locale)}{" "}
          <span className="text-muted-foreground">{stakeLabel}</span>
        </span>
      )}
    </li>
  );
};

/** Shown on the overview only for companies that belong to a group. */
const GroupStructureCard = ({ group, locale }: Props) => (
  <Card data-testid="group-structure-card">
    <CardHeader>
      <CardTitle className="text-base">Group structure</CardTitle>
      <CardDescription>
        Holding and subsidiaries of this company
      </CardDescription>
    </CardHeader>
    <CardContent className="space-y-4 text-sm">
      {group.parent && (
        <div>
          <h5 className="mb-2 text-xs font-medium uppercase text-muted-foreground">
            Parent company
          </h5>
          <ul>
            <CompanyLine
              company={group.parent}
              stakeLabel="of this company"
              locale={locale}
            />
          </ul>
        </div>
      )}
      {group.subsidiaries.length > 0 && (
        <div>
          <h5 className="mb-2 text-xs font-medium uppercase text-muted-foreground">
            Subsidiaries
          </h5>
          <ul className="space-y-2">
            {group.subsidiaries.map((subsidiary) => (
              <CompanyLine
                key={subsidiary.id}
                company={subsidiary}
                stakeLabel="owned"
                locale={locale}
              />
            ))}
          </ul>
        </div>
      )}
    </CardContent>
  </Card>
);

export default GroupStructureCard;
