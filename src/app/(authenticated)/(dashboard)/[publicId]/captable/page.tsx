import CapTableScreen from "@/components/captable/captable-screen";
import CapTableToolbar from "@/components/captable/captable-toolbar";
import { Button } from "@/components/ui/button";
import { UnAuthorizedState } from "@/components/ui/un-authorized-state";
import { parseCapTableSearchParams } from "@/lib/captable-view/search-params";
import { api } from "@/trpc/server";
import { TRPCClientError } from "@trpc/client";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Cap table",
};

type CapTablePageProps = {
  params: { publicId: string };
  searchParams: Record<string, string | string[] | undefined>;
};

const isForbidden = (error: unknown) =>
  error instanceof TRPCClientError &&
  (error.data?.code === "FORBIDDEN" || error.data?.code === "UNAUTHORIZED");

const CapTablePage = async ({
  params: { publicId },
  searchParams,
}: CapTablePageProps) => {
  const query = parseCapTableSearchParams(searchParams);

  let view: Awaited<ReturnType<typeof api.captable.get.query>>;
  try {
    view = await api.captable.get.query(query);
  } catch (error) {
    if (isForbidden(error)) {
      return <UnAuthorizedState />;
    }
    throw error;
  }

  return (
    <CapTableScreen
      view={view}
      toolbar={
        <CapTableToolbar
          mode={view.mode}
          asOf={view.asOf}
          maxDate={new Date().toISOString().slice(0, 10)}
          currency={view.currency}
        />
      }
      emptyAction={
        <Button size="lg" asChild>
          <Link href={`/${publicId}/securities/shares`}>Issue shares</Link>
        </Button>
      }
    />
  );
};

export default CapTablePage;
