/**
 * Executed documentation examples. Every tool example in the registry is run
 * against a fictional demo company through the same callTool path the MCP
 * endpoint uses (scope check, authorize(), handler, output schema), and its
 * normalized response is compared with docs/mcp/examples/<tool>.<n>.json,
 * which the reference generator embeds in docs/mcp/reference/tools.mdx.
 *
 *   UPDATE_DOC_EXAMPLES=1 pnpm test:integration doc-examples   refresh them
 *
 * The clock is frozen so "today" defaults are stable; ids, publicIds and DB
 * timestamps are replaced by placeholders.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { OAUTH_SCOPE_NAMES } from "@/lib/oauth/scopes";
import type { TPrisma } from "@/server/db";
import {
  TEST_DATABASE_URL,
  createCompany,
  createMember,
  createTestDb,
} from "@/server/oauth/__tests__/fixtures";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { McpContext } from "../types";

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T>(fn: T) => fn,
}));

const EXAMPLES_DIR = join(__dirname, "../../../../docs/mcp/examples");
const UPDATE = process.env.UPDATE_DOC_EXAMPLES === "1";
const NOW = new Date("2026-12-31T12:00:00.000Z");
const DEMO_PUBLIC_ID = "example-robotics";
const TIMESTAMP_KEYS = new Set(["createdAt", "updatedAt", "occurredAt"]);
const CUID = /\bc[a-z0-9]{24}\b/g;

function normalize(
  value: unknown,
  labels: ReadonlyMap<string, string>,
  publicId: string,
  key?: string,
): unknown {
  // Ids appear as values, inside strings (holder:<id>, report://<id>/…) and
  // as object keys; known ones get readable labels, others become <id>.
  const text = (v: string) => {
    const label = labels.get(v);
    if (label) return label;
    return v
      .replace(CUID, (id) => labels.get(id) ?? "<id>")
      .split(publicId)
      .join(DEMO_PUBLIC_ID);
  };
  if (Array.isArray(value))
    return value.map((v) => normalize(v, labels, publicId));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        text(k),
        normalize(v, labels, publicId, k),
      ]),
    );
  }
  if (typeof value !== "string") return value;
  if (key && TIMESTAMP_KEYS.has(key)) return "<timestamp>";
  if (key === "nextCursor") return "<cursor>";
  // Random public ids (generatePublicId); sequential ones like CN-01 stay.
  if (key === "publicId" && value !== publicId && !/^[A-Z]+-\d+$/.test(value))
    return "<publicId>";
  return text(value);
}

describe.skipIf(!TEST_DATABASE_URL)("MCP documentation examples", () => {
  let db: TPrisma;
  let ctx: McpContext;
  let publicId: string;
  const labels = new Map<string, string>();
  /** Example inputs use readable placeholders; resolve them to demo ids. */
  const placeholders = new Map<string, string>();

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    db = await createTestDb();

    // Example inputs create stakeholders with fixed (globally unique) emails.
    const { TOOLS } = await import("../tools");
    const exampleEmails = TOOLS.flatMap((t) =>
      t.examples.map((e) => (e.input as { email?: string }).email),
    ).filter((e): e is string => Boolean(e));
    await db.stakeholder.deleteMany({
      where: { email: { in: exampleEmails } },
    });

    const company = await createCompany(db, "Example Robotics, Inc.");
    publicId = company.publicId;
    labels.set(company.id, "<companyId>");
    const { user } = await createMember(db, company.id);
    await db.user.update({
      where: { id: user.id },
      data: { name: "Dana Admin" },
    });
    const member = await db.member.findFirstOrThrow({
      where: { userId: user.id, companyId: company.id },
    });
    await db.companySettings.upsert({
      where: { companyId: company.id },
      create: { companyId: company.id },
      update: {},
    });

    const shareClass = (name: string, idx: number, price: string) =>
      db.shareClass.create({
        data: {
          companyId: company.id,
          idx,
          name,
          classType: idx === 1 ? "COMMON" : "PREFERRED",
          initialSharesAuthorized: 20_000_000n,
          boardApprovalDate: new Date("2024-01-01"),
          stockholderApprovalDate: new Date("2024-01-01"),
          votesPerShare: 1,
          parValue: "0.00001",
          pricePerShare: price,
          seniority: idx,
          liquidationPreferenceMultiple: "1",
          participationCapMultiple: "0",
        },
      });
    const common = await shareClass("Common", 1, "0.00001");
    const seed = await shareClass("Seed Preferred", 2, "0.80");
    labels.set(common.id, "cls_common");
    labels.set(seed.id, "cls_seed_preferred");
    placeholders.set("cls_…", common.id);

    let minute = 0;
    const run = Math.random().toString(36).slice(2, 10);
    const person = async (
      name: string,
      relationship: string,
      type: "INDIVIDUAL" | "INSTITUTION" = "INDIVIDUAL",
    ) => {
      // Emails are globally unique: a per-run address, shown as a stable one.
      const shown = `${name
        .toLowerCase()
        .replace(/[^a-z]+/g, ".")}@example.test`;
      const email = shown.replace("@", `+${run}@`);
      labels.set(email, shown);
      const s = await db.stakeholder.create({
        data: {
          companyId: company.id,
          name,
          email,
          stakeholderType: type,
          currentRelationship: relationship as never,
          // Explicit timestamps keep list order stable across runs.
          createdAt: new Date(Date.UTC(2025, 0, 1, 0, minute++)),
        },
      });
      labels.set(s.id, `stk_${name.split(" ")[0]?.toLowerCase()}`);
      return s;
    };
    const ada = await person("Ada Example", "FOUNDER");
    const lin = await person("Lin Example", "FOUNDER");
    const sam = await person("Sam Example", "EMPLOYEE");
    const northwind = await person(
      "Northwind Ventures",
      "INVESTOR",
      "INSTITUTION",
    );
    const angel = await person("Riley Angel", "INVESTOR");
    placeholders.set("stk_…", sam.id);

    const { postIssuance, issueConvertible } = await import(
      "@/server/transactions/ledger-writer"
    );
    const issue = (
      stakeholderId: string,
      shareClassId: string,
      quantity: bigint,
      price: string,
      date: string,
    ) =>
      db.$transaction((tx) =>
        postIssuance(tx, {
          companyId: company.id,
          actorUserId: user.id,
          via: "docs",
          stakeholderId,
          shareClassId,
          quantity,
          pricePerShare: price,
          currency: "USD",
          effectiveDate: new Date(date),
        }),
      );
    const adaIssue = await issue(
      ada.id,
      common.id,
      4_000_000n,
      "0.00001",
      "2025-01-15",
    );
    const linIssue = await issue(
      lin.id,
      common.id,
      3_000_000n,
      "0.00001",
      "2025-01-15",
    );
    const nwIssue = await issue(
      northwind.id,
      seed.id,
      1_500_000n,
      "0.80",
      "2025-06-01",
    );
    labels.set(adaIssue.transactionId, "txn_ada_issuance");
    labels.set(linIssue.transactionId, "txn_lin_issuance");
    labels.set(nwIssue.transactionId, "txn_northwind_issuance");

    const safe = await db.safe.create({
      data: {
        companyId: company.id,
        stakeholderId: angel.id,
        publicId: "SAFE-01",
        type: "POST_MONEY",
        status: "ACTIVE",
        capital: "500000",
        currency: "USD",
        valuationCap: "10000000",
        discountRate: "0.2",
        issueDate: new Date("2026-02-01"),
        boardApprovalDate: new Date("2026-02-01"),
      },
    });
    labels.set(safe.id, "safe_riley");
    const safeTx = await db.$transaction((tx) =>
      issueConvertible(tx, {
        companyId: company.id,
        actorUserId: user.id,
        via: "docs",
        kind: "SAFE",
        instrumentId: safe.id,
        stakeholderId: angel.id,
        currency: "USD",
        effectiveDate: new Date("2026-02-01"),
        principal: "500000",
      }),
    );
    labels.set(safeTx.transactionId, "txn_safe_riley");

    // Lots as the ledger engine keys them (the source of a transfer).
    const { loadLedgerContext } = await import(
      "@/server/transactions/ledger-context"
    );
    const { loadHoldings } = await import("@/server/transactions/holdings");
    const holdings = await loadHoldings(
      db,
      await loadLedgerContext(db, company.id),
      NOW,
    );
    const lotOf = (stakeholderId: string) => {
      const lot = holdings.find(
        (h) => h.stakeholderId === stakeholderId && h.kind === "SHARE",
      );
      if (!lot) throw new Error("seed: missing share lot");
      return lot.securityId;
    };
    const adaLot = lotOf(ada.id);
    const linLot = lotOf(lin.id);
    labels.set(adaLot, "lot_ada");
    labels.set(linLot, "lot_lin");
    placeholders.set("shr_…", adaLot);

    // A 2026 secondary transfer, recorded through the single ledger writer.
    const { recordFlow } = await import("@/server/transactions/service");
    const transfer = await db.$transaction((tx) =>
      recordFlow(
        tx,
        {
          userId: user.id,
          memberId: member.id,
          userName: "Dana Admin",
          companyId: company.id,
          requestIp: "docs",
          userAgent: "docs",
          via: "docs",
        },
        {
          flow: "transfer",
          shareId: linLot,
          toStakeholderId: sam.id,
          quantity: 100_000n,
          pricePerShare: "0.50",
          effectiveDate: new Date("2026-03-01"),
          approvalDate: new Date("2026-02-25"),
        },
        NOW,
      ),
    );
    if (!transfer.success) throw new Error(transfer.message);
    transfer.transactionIds.forEach((id, i) =>
      labels.set(id, `txn_transfer_${i + 1}`),
    );

    const { getNoteTemplateOptions } = await import(
      "@/trpc/routers/convertible-note/helpers"
    );
    const [template] = await getNoteTemplateOptions(db, company.id);
    if (template)
      placeholders.set("<from the error or the app>", template.code);

    const { createAuthorizer } = await import("../authorize-adapter");
    const auth = {
      tokenId: "docs-token",
      grantId: "docs-grant",
      clientId: "docs-client",
      clientName: "Example client",
      userId: user.id,
      companyId: company.id,
      scopes: [...OAUTH_SCOPE_NAMES],
      membership: {} as never,
      expiresAt: new Date("2099-01-01"),
    };
    ctx = {
      db,
      auth,
      can: createAuthorizer(db, auth),
      appUrl: "https://captable.example",
    };
  });

  afterAll(async () => {
    vi.useRealTimers();
    await db?.$disconnect();
  });

  const resolve = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(resolve);
    if (input && typeof input === "object")
      return Object.fromEntries(
        Object.entries(input).map(([k, v]) => [k, resolve(v)]),
      );
    return typeof input === "string" ? placeholders.get(input) ?? input : input;
  };

  it("every example runs and matches its committed response", async () => {
    const { TOOLS } = await import("../tools");
    const { callTool } = await import("../server");
    const stale: string[] = [];
    for (const tool of TOOLS) {
      for (const [i, example] of tool.examples.entries()) {
        const result = await callTool(tool, ctx, resolve(example.input));
        const label = `${tool.name} example ${i + 1} (${example.title})`;
        expect(
          result.isError ?? false,
          `${label}: ${JSON.stringify(result.content)}`,
        ).toBe(false);
        const normalized = normalize(
          result.structuredContent,
          labels,
          publicId,
        );
        const file = join(EXAMPLES_DIR, `${tool.name}.${i + 1}.json`);
        if (UPDATE) {
          writeFileSync(file, `${JSON.stringify(normalized, null, 2)}\n`);
          continue;
        }
        // Compared as JSON values: formatters may reflow the committed file.
        const committed = existsSync(file)
          ? (JSON.parse(readFileSync(file, "utf8")) as unknown)
          : undefined;
        if (!isDeepStrictEqual(committed, normalized)) {
          stale.push(`${tool.name}.${i + 1}.json`);
        }
      }
    }
    expect(
      stale,
      "Documentation example responses changed. Run `UPDATE_DOC_EXAMPLES=1 pnpm test:integration doc-examples`, review the diff and commit docs/mcp/examples.",
    ).toEqual([]);
  });
});
