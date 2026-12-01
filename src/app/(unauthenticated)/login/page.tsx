import SignInForm from "@/components/onboarding/signin";
import { IS_GOOGLE_AUTH_ENABLED } from "@/constants/auth";
import { safeCallbackUrl } from "@/lib/safe-callback-url";
import { getServerComponentAuthSession } from "@/server/auth";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
  title: "Login",
  description: "Login to Captable, Inc.",
};

export default async function SignIn({
  searchParams,
}: {
  searchParams: { callbackUrl?: string | string[] };
}) {
  const session = await getServerComponentAuthSession();
  const callbackUrl = safeCallbackUrl(searchParams.callbackUrl);

  if (session?.user) {
    if (callbackUrl !== "/onboarding") {
      return redirect(callbackUrl);
    }
    if (session?.user?.companyPublicId) {
      return redirect(`/${session.user.companyPublicId}`);
    }
    return redirect("/onboarding");
  }

  return (
    <SignInForm
      isGoogleAuthEnabled={IS_GOOGLE_AUTH_ENABLED}
      callbackUrl={callbackUrl}
    />
  );
}
