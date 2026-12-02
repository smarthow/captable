import { randomBytes } from "node:crypto";
import type { TPrisma } from "@/server/db";
import { createOAuthConfig } from "../config";
import { s256 } from "../crypto";
import type { OAuthHandlerDeps } from "../handlers";

/**
 * Integration-test helpers. Suites using them only run when
 * TEST_DATABASE_URL points at a migrated, disposable Postgres database
 * (see `pnpm test:integration`). All data is fictional.
 */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/**
 * Prisma is imported lazily: a statically imported client loads the native
 * query engine into the vitest worker even when the DB suites are skipped,
 * which can keep the worker from exiting (CI `vitest run` hang).
 */
export async function createTestDb(): Promise<TPrisma> {
  const { PrismaClient } = await import("@prisma/client");
  const { pagination } = await import("prisma-extension-pagination");
  return new PrismaClient({ datasourceUrl: TEST_DATABASE_URL }).$extends(
    pagination(),
  ) as unknown as TPrisma;
}

export const testConfig = createOAuthConfig("https://captable.test");

export function testDeps(db: TPrisma): OAuthHandlerDeps {
  return { db, config: testConfig };
}

const uid = () => randomBytes(6).toString("hex");

export function createCompany(db: TPrisma, name = `Acme ${uid()}`) {
  return db.company.create({
    data: {
      name,
      publicId: `pub-${uid()}`,
      incorporationType: "c-corp",
      incorporationDate: new Date("2024-01-01"),
      incorporationCountry: "US",
      incorporationState: "DE",
      streetAddress: "1 Example Street",
      city: "Exampleville",
      state: "DE",
      zipcode: "00000",
      country: "US",
    },
  });
}

export async function createMember(
  db: TPrisma,
  companyId: string,
  opts: {
    role?: "ADMIN" | "CUSTOM" | null;
    customRoleId?: string;
    userId?: string;
  } = {},
) {
  const user = opts.userId
    ? await db.user.findUniqueOrThrow({ where: { id: opts.userId } })
    : await db.user.create({
        data: {
          email: `user-${uid()}@example.test`,
          name: "Test User",
          emailVerified: new Date(),
        },
      });
  const member = await db.member.create({
    data: {
      userId: user.id,
      companyId,
      status: "ACTIVE",
      isOnboarded: true,
      role: opts.role === undefined ? "ADMIN" : opts.role,
      customRoleId: opts.customRoleId,
    },
  });
  return { user, member };
}

export function pkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: s256(verifier) };
}

export function formRequest(
  path: string,
  form: Record<string, string>,
  headers: Record<string, string> = {},
) {
  return new Request(`${testConfig.issuer}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...headers,
    },
    body: new URLSearchParams(form).toString(),
  });
}

export function jsonRequest(path: string, body: unknown) {
  return new Request(`${testConfig.issuer}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 250)}`,
    },
    body: JSON.stringify(body),
  });
}
