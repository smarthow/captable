import { Badge } from "@/components/ui/badge";
import {
  type BadgeTone,
  TRANSACTION_TYPE_TONES,
  describeEntry,
} from "@/lib/transactions/labels";
import type { TransactionType } from "@/lib/transactions/types";
import { cn } from "@/lib/utils";

const toneClasses: Record<BadgeTone, string> = {
  green: "bg-green-50 text-green-700 ring-green-600/20",
  blue: "bg-blue-50 text-blue-700 ring-blue-600/20",
  red: "bg-red-50 text-red-700 ring-red-600/20",
  amber: "bg-amber-50 text-amber-700 ring-amber-600/20",
  violet: "bg-violet-50 text-violet-700 ring-violet-600/20",
  gray: "bg-gray-50 text-gray-700 ring-gray-500/20",
};

export function TransactionTypeBadge({
  type,
  reversalOfId,
}: {
  type: TransactionType;
  reversalOfId: string | null;
}) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "whitespace-nowrap border-0 font-medium ring-1 ring-inset",
        reversalOfId
          ? toneClasses.gray
          : toneClasses[TRANSACTION_TYPE_TONES[type]],
      )}
    >
      {describeEntry({ type, reversalOfId })}
    </Badge>
  );
}
