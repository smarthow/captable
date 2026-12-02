import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

type Props = {
  title: string;
  /** Display value, already formatted by `@/lib/overview/format`. */
  value: string;
  /** Optional secondary line, e.g. a breakdown of the value. */
  detail?: string;
};

const OverviewCard = ({ title, value, detail }: Props) => (
  <Card>
    <CardHeader>
      <CardDescription>{title}</CardDescription>
      <CardTitle>{value}</CardTitle>
      {detail && (
        <p className="text-xs text-muted-foreground" data-testid="stat-detail">
          {detail}
        </p>
      )}
    </CardHeader>
  </Card>
);

export default OverviewCard;
