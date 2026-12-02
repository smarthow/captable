import { getIp, getUserAgent } from "@/lib/headers";
import { getServerAuthSession } from "@/server/auth";
import type { ReportActor, ReportRunError } from "./runner";

/** Builds the actor from the NextAuth session; null when signed out. */
export const sessionActor = async (
  headers: Headers,
): Promise<ReportActor | null> => {
  const session = await getServerAuthSession();
  if (!session?.user?.id) return null;
  return {
    type: "user",
    userId: session.user.id,
    ip: getIp(headers),
    userAgent: getUserAgent(headers),
  };
};

export const errorResponse = (error: ReportRunError) =>
  Response.json(
    {
      error: error.error,
      ...("message" in error ? { message: error.message } : {}),
    },
    { status: error.status, headers: { "Cache-Control": "no-store" } },
  );

/**
 * RFC 6266 attachment header. Filenames are already slugified ASCII, but the
 * value is still sanitised so it can never inject header syntax.
 */
export const contentDisposition = (filename: string) => {
  const safe = filename.replace(/[^A-Za-z0-9._-]/g, "_");
  return `attachment; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(
    safe,
  )}`;
};

export const UNAUTHORIZED = () =>
  Response.json(
    { error: "unauthorized" },
    { status: 401, headers: { "Cache-Control": "no-store" } },
  );
