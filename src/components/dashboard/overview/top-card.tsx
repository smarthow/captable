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
};

const OverviewCard = ({ title, value }: Props) => (
  <Card>
    <CardHeader>
      <CardDescription>{title}</CardDescription>
      <CardTitle>{value}</CardTitle>
    </CardHeader>
  </Card>
);

export default OverviewCard;
