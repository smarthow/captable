import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatShares } from "@/lib/captable-view/format";
import type {
  CapTableViewModel,
  ShareClassUsage,
} from "@/lib/captable-view/types";

const USAGE_BADGE: Record<
  ShareClassUsage,
  { label: string; variant: "success" | "warning" | "destructive" }
> = {
  ok: { label: "Within limit", variant: "success" },
  "near-limit": { label: "Near limit", variant: "warning" },
  "over-limit": { label: "Over limit", variant: "destructive" },
};

type ShareClassCapacityProps = {
  view: CapTableViewModel;
};

/**
 * Authorized vs issued vs reserved vs available shares per class. The usage
 * status is decided by the company's jurisdiction pack, not here.
 */
const ShareClassCapacity = ({ view }: ShareClassCapacityProps) => {
  if (view.shareClasses.length === 0) {
    return null;
  }

  return (
    <section data-testid="share-class-capacity">
      <h4 className="font-medium">Share classes</h4>
      <p className="text-sm text-muted-foreground">
        Authorized, issued, reserved and available shares per class
      </p>
      <Card className="mt-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Share class</TableHead>
              <TableHead scope="col" className="text-right">
                Authorized
              </TableHead>
              <TableHead scope="col" className="text-right">
                Issued
              </TableHead>
              <TableHead scope="col" className="text-right">
                Reserved
              </TableHead>
              <TableHead scope="col" className="text-right">
                Available
              </TableHead>
              <TableHead scope="col" className="text-right">
                Status
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.shareClasses.map((shareClass) => {
              const badge = USAGE_BADGE[shareClass.usage];

              return (
                <TableRow key={shareClass.id} className="border-none">
                  <TableCell className="font-medium">
                    {shareClass.name}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatShares(shareClass.authorized, view.locale)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatShares(shareClass.issued, view.locale)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatShares(shareClass.reserved, view.locale)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatShares(shareClass.available, view.locale)}
                  </TableCell>
                  <TableCell className="text-right">
                    <Badge variant={badge.variant}>{badge.label}</Badge>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>
    </section>
  );
};

export default ShareClassCapacity;
