import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatFraction } from "@/lib/overview/format";
import type {
  GroupCompany,
  GroupStructure,
} from "@/lib/overview/group-structure";
import GroupCompanyLink from "./group-company-link";

type Props = {
  group: GroupStructure;
  locale: string;
};

const Stake = ({
  ownershipPct,
  label,
  locale,
}: {
  ownershipPct: string | null;
  label: string;
  locale: string;
}) =>
  ownershipPct === null ? null : (
    <span className="whitespace-nowrap text-sm">
      {formatFraction(ownershipPct, locale)}{" "}
      <span className="text-muted-foreground">{label}</span>
    </span>
  );

const CompanyLine = ({
  company,
  stakeLabel,
  locale,
}: {
  company: GroupCompany;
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
        <GroupCompanyLink
          memberId={company.memberId}
          publicId={company.publicId}
          name={company.name}
        />
        {meta && <p className="text-xs text-muted-foreground">{meta}</p>}
      </div>
      <Stake
        ownershipPct={company.ownershipPct}
        label={stakeLabel}
        locale={locale}
      />
    </li>
  );
};

/** Shown on the overview only for companies with a visible group relation. */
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
            {group.parent.access === "member" ? (
              <CompanyLine
                company={group.parent}
                stakeLabel="of this company"
                locale={locale}
              />
            ) : (
              <li
                className="flex items-center justify-between gap-4"
                data-testid="group-company-restricted"
              >
                <span className="text-muted-foreground">
                  Parent company (no access)
                </span>
                <Stake
                  ownershipPct={group.parent.ownershipPct}
                  label="of this company"
                  locale={locale}
                />
              </li>
            )}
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
