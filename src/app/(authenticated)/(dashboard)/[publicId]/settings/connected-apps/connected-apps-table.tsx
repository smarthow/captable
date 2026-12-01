"use client";

import { dayjsExt } from "@/common/dayjs";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api } from "@/trpc/react";
import type { RouterOutputs } from "@/trpc/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

type Grants = RouterOutputs["oauthGrant"]["list"];

export function ConnectedAppsTable({ grants }: { grants: Grants }) {
  const router = useRouter();
  const [target, setTarget] = useState<Grants[number] | null>(null);
  const revoke = api.oauthGrant.revoke.useMutation({
    onSuccess: ({ message }) => {
      toast.success(message);
      router.refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Card>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>App</TableHead>
            <TableHead>Company</TableHead>
            <TableHead>Permissions</TableHead>
            <TableHead>Connected</TableHead>
            <TableHead>Last used</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {grants.map((g) => (
            <TableRow key={g.id}>
              <TableCell>
                <div className="font-medium">{g.clientName}</div>
                <div className="text-xs text-muted-foreground">
                  {g.publisher
                    ? `Published by ${g.publisher}`
                    : "Unverified app"}
                </div>
              </TableCell>
              <TableCell>{g.companyName}</TableCell>
              <TableCell>
                <div className="flex flex-wrap gap-1">
                  {g.scopes.map((s) => (
                    <Badge
                      key={s}
                      variant={s.endsWith(":write") ? "warning" : "secondary"}
                    >
                      {s}
                    </Badge>
                  ))}
                </div>
              </TableCell>
              <TableCell suppressHydrationWarning>
                {dayjsExt().to(g.createdAt)}
              </TableCell>
              <TableCell suppressHydrationWarning>
                {g.lastUsedAt ? dayjsExt().to(g.lastUsedAt) : "Never"}
              </TableCell>
              <TableCell className="text-right">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setTarget(g)}
                >
                  Disconnect
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <AlertDialog open={!!target} onOpenChange={(o) => !o && setTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Disconnect {target?.clientName}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              The app immediately loses access to {target?.companyName}. Any
              conversation using it will need you to connect it again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => target && revoke.mutate({ grantId: target.id })}
            >
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
