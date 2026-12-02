import { CorporateStructureForm } from "@/components/settings/corporate-structure/corporate-structure-form";
import { UnAuthorizedState } from "@/components/ui/un-authorized-state";
import { api } from "@/trpc/server";
import { TRPCClientError } from "@trpc/client";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Corporate structure",
};

const CorporateStructurePage = async () => {
  // `companySettings.get` authorizes `company-settings:read` server-side and
  // reports whether the member may update.
  const data = await api.companySettings.get.query().catch((error: unknown) => {
    if (
      error instanceof TRPCClientError &&
      (error.data as { code?: string } | undefined)?.code === "FORBIDDEN"
    ) {
      return null;
    }
    throw error;
  });

  if (!data) {
    return <UnAuthorizedState />;
  }

  return <CorporateStructureForm data={data} />;
};

export default CorporateStructurePage;
