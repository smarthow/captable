"use client";

import { api } from "@/trpc/react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";

type Props = {
  memberId: string;
  publicId: string;
  name: string;
};

/**
 * Opens a related group company. The dashboard is pinned to the session's
 * company, so the link switches companies (like the company switcher)
 * instead of navigating to `/<publicId>` directly, which would bounce back.
 */
const GroupCompanyLink = ({ memberId, publicId, name }: Props) => {
  const router = useRouter();
  const { update } = useSession();
  const switchCompany = api.company.switchCompany.useMutation();
  const [pending, startTransition] = useTransition();

  return (
    <button
      type="button"
      className="font-medium hover:underline disabled:opacity-60"
      disabled={pending || switchCompany.isLoading}
      onClick={async () => {
        try {
          await switchCompany.mutateAsync({ id: memberId });
          await update();
          startTransition(() => router.push(`/${publicId}`));
        } catch {
          toast.error(`Could not open ${name}. Please try again.`);
        }
      }}
    >
      {name}
    </button>
  );
};

export default GroupCompanyLink;
