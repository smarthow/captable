/**
 * Safety guard for the E2E seed. The seed creates ADMIN users whose password
 * is public in this repository, so it must never run against a shared,
 * staging or production database. Prisma loads `.env` on its own and
 * `pnpm e2e` / `tsx` do not set NODE_ENV, so NODE_ENV alone is not enough.
 *
 * Allowed only when one of these holds:
 * - the database host is local (localhost, 127.0.0.1, ::1);
 * - the database name contains "e2e" or "test";
 * - E2E_ALLOW_SEED=1 is set explicitly (CI does this).
 * NODE_ENV=production always refuses, even with E2E_ALLOW_SEED=1.
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export class UnsafeSeedTargetError extends Error {
  constructor(reason: string) {
    super(
      [
        `Refusing to run the E2E seed: ${reason}.`,
        "The seed creates admin users with a password that is public in the repository.",
        "Point DATABASE_URL at a local or dedicated E2E/test database",
        "(host localhost/127.0.0.1/::1, or a database name containing 'e2e' or 'test'),",
        "or set E2E_ALLOW_SEED=1 if you are sure the database is disposable.",
      ].join("\n"),
    );
    this.name = "UnsafeSeedTargetError";
  }
}

export type SeedTargetEnv = {
  DATABASE_URL?: string;
  NODE_ENV?: string;
  E2E_ALLOW_SEED?: string;
};

/** Throws `UnsafeSeedTargetError` unless the seed target is clearly disposable. */
export const assertSafeSeedTarget = (env: SeedTargetEnv) => {
  if (env.NODE_ENV === "production") {
    throw new UnsafeSeedTargetError("NODE_ENV is production");
  }
  if (env.E2E_ALLOW_SEED === "1") return;

  if (!env.DATABASE_URL) {
    throw new UnsafeSeedTargetError("DATABASE_URL is not set");
  }

  let url: URL;
  try {
    url = new URL(env.DATABASE_URL);
  } catch {
    throw new UnsafeSeedTargetError("DATABASE_URL is not a valid URL");
  }

  const host = url.hostname.toLowerCase();
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""))
    .split("?")[0]
    ?.toLowerCase();

  if (LOCAL_HOSTS.has(host)) return;
  if (database && /e2e|test/.test(database)) return;

  throw new UnsafeSeedTargetError(
    `database "${database || "(none)"}" on host "${
      host || "(none)"
    }" is neither local nor named for e2e/test`,
  );
};
