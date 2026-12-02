import { CaptableLogo } from "@/components/common/logo";
import { getServerAuthSession } from "@/server/auth";
import { db } from "@/server/db";
import { getOAuthConfig } from "@/server/oauth";
import { validateAuthorizationRequest } from "@/server/oauth/authorize";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ConsentForm } from "./consent-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Authorize application",
  robots: { index: false },
};

type SearchParams = Record<string, string | string[] | undefined>;

function toQuery(searchParams: SearchParams): URLSearchParams {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(searchParams)) {
    for (const item of Array.isArray(v) ? v : v === undefined ? [] : [v]) {
      q.append(k, item);
    }
  }
  return q;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-indigo-50 via-white to-cyan-100 p-4">
      <div className="w-full max-w-lg rounded-xl border bg-white p-8 shadow">
        <div className="mb-6 flex justify-center">
          <CaptableLogo className="h-10 w-auto" />
        </div>
        {children}
      </div>
    </div>
  );
}

function ErrorCard({
  title,
  description,
}: { title: string; description: string }) {
  return (
    <Shell>
      <h1 className="mb-2 text-center text-xl font-semibold">{title}</h1>
      <p className="text-center text-sm text-muted-foreground">{description}</p>
    </Shell>
  );
}

/**
 * OAuth 2.1 authorization endpoint (consent screen). Login reuses the
 * existing NextAuth session (password, passkey or Google).
 */
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const query = toQuery(searchParams);
  const result = await validateAuthorizationRequest(
    db,
    getOAuthConfig(),
    query,
  );

  if (!result.ok) {
    if (result.redirect) redirect(result.url);
    return (
      <ErrorCard
        title="This connection request is invalid"
        description={`${result.description}. Contact the developer of the application you were trying to connect.`}
      />
    );
  }

  const session = await getServerAuthSession();
  if (!session?.user?.id) {
    const callbackUrl = `/oauth/authorize?${query.toString()}`;
    redirect(`/login?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  }

  const memberships = await db.member.findMany({
    where: { userId: session.user.id, status: "ACTIVE", isOnboarded: true },
    select: { company: { select: { id: true, name: true, logo: true } } },
    orderBy: { lastAccessed: "desc" },
  });

  if (memberships.length === 0) {
    return (
      <ErrorCard
        title="No company to connect"
        description="You need to be an active member of a company before connecting an application."
      />
    );
  }

  const { client, redirectUri, scopes } = result.request;
  const redirectHost = (() => {
    const u = new URL(redirectUri);
    return u.protocol === "https:" || u.protocol === "http:"
      ? u.host
      : `${u.protocol}//${u.host}`;
  })();

  return (
    <Shell>
      <ConsentForm
        query={query.toString()}
        client={{
          name: client.clientName,
          uri: client.clientUri,
          logoUri: client.logoUri,
          verifiedDomain:
            client.registrationType === "METADATA_DOCUMENT"
              ? new URL(client.clientId).host
              : null,
        }}
        redirectHost={redirectHost}
        userEmail={session.user.email ?? ""}
        companies={memberships.map((m) => m.company)}
        defaultCompanyId={session.user.companyId}
        requestedScopes={scopes}
      />
    </Shell>
  );
}
