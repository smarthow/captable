import { LedgerView } from "@/components/securities/transactions/ledger-view";
import { UnAuthorizedState } from "@/components/ui/un-authorized-state";
import { serverAccessControl } from "@/lib/rbac/access-control";
import { api } from "@/trpc/server";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Transactions",
};

const TransactionsPage = async () => {
  const { allow } = await serverAccessControl();

  if (!allow(true, ["transactions", "read"])) {
    return <UnAuthorizedState />;
  }

  const reference = await api.transactions.reference.query();
  const today = new Date().toISOString().slice(0, 10);

  return <LedgerView reference={reference} today={today} />;
};

export default TransactionsPage;
