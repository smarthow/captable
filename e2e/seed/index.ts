/**
 * Dedicated E2E seed. Writes the fictional scenarios from
 * `e2e/fixtures/scenarios.ts` into the database pointed to by DATABASE_URL,
 * following the cap table contract (src/lib/captable/CONTRACT.md):
 *
 * - money as exact decimal strings (Prisma Decimal) with an ISO-4217 currency;
 * - `CompanySettings` per company (jurisdiction pack, entity type, currency,
 *   locale) and the optional group link (`parentCompanyId`, `ownershipPct`);
 * - every source record (share, option, SAFE, note, round investment) has a
 *   POSTED `SecurityTransaction` ISSUANCE row, written in the same DB
 *   transaction, so engine projections match the seeded registers.
 *
 * It never deletes anything: the ledger is append-only and stakeholders are
 * delete-restricted, so a scenario is seeded only when its company does not
 * exist yet (each scenario in its own transaction). To start from scratch,
 * reset the dedicated E2E database:
 * `pnpm exec prisma migrate reset --force --skip-seed`.
 *
 * Run directly with `pnpm e2e:seed`, or implicitly via Playwright's global
 * setup (`pnpm e2e`).
 */
import { type Prisma, PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import {
  E2E_DEFAULT_PASSWORD,
  type Scenario,
  allScenarios,
} from "../fixtures/scenarios";
import { assertSafeSeedTarget } from "./guard";
import {
  certificateNumbering,
  sumDecimalStrings,
  toDate,
  toShares,
  validateScenarios,
} from "./plan";

export const e2ePassword = () =>
  process.env.E2E_PASSWORD ?? E2E_DEFAULT_PASSWORD;

/**
 * Returns the scenarios that still need seeding. Fails loudly when the e-mail
 * of a scenario admin or stakeholder is already taken by another company,
 * which means the database was not created for E2E use.
 */
const pendingScenarios = async (db: PrismaClient, scenarios: Scenario[]) => {
  const existing = new Set(
    (
      await db.company.findMany({
        where: { publicId: { in: scenarios.map((s) => s.publicId) } },
        select: { publicId: true },
      })
    ).map((c) => c.publicId),
  );
  const pending = scenarios.filter((s) => !existing.has(s.publicId));

  const clash = await db.stakeholder.findFirst({
    where: {
      email: { in: pending.flatMap((s) => s.stakeholders.map((h) => h.email)) },
    },
    select: { email: true },
  });
  const userClash = await db.user.findFirst({
    where: { email: { in: pending.map((s) => s.admin.email) } },
    select: { email: true },
  });
  const taken = clash?.email ?? userClash?.email;
  if (taken) {
    throw new Error(
      `E2E e-mail "${taken}" already exists outside its scenario company. Reset the E2E database (prisma migrate reset --force --skip-seed).`,
    );
  }
  return pending;
};

/** Resolves a subsidiary's parent company id (parents are seeded first). */
const resolveParentId = async (
  db: Prisma.TransactionClient,
  scenario: Scenario,
  scenarios: Scenario[],
) => {
  if (!scenario.parent) return null;
  const parentKey = scenario.parent.scenario;
  const parent = scenarios.find((s) => s.key === parentKey);
  if (!parent) throw new Error(`${scenario.key}: unknown parent ${parentKey}`);
  const row = await db.company.findUnique({
    where: { publicId: parent.publicId },
    select: { id: true },
  });
  if (!row) throw new Error(`${scenario.key}: parent ${parentKey} not seeded`);
  return row.id;
};

const seedScenario = async (
  db: Prisma.TransactionClient,
  scenario: Scenario,
  scenarios: Scenario[],
  passwordHash: string,
) => {
  const { company: c } = scenario;
  const parentCompanyId = await resolveParentId(db, scenario, scenarios);

  const company = await db.company.create({
    data: {
      name: c.name,
      publicId: scenario.publicId,
      incorporationType: c.incorporationType,
      incorporationDate: toDate(c.incorporationDate),
      incorporationCountry: c.incorporationCountry,
      incorporationState: c.incorporationState,
      streetAddress: c.streetAddress,
      city: c.city,
      state: c.state,
      zipcode: c.zipcode,
      country: c.country,
      parentCompanyId,
      ownershipPct: scenario.parent?.ownershipPct ?? null,
    },
  });

  await db.companySettings.create({
    data: {
      companyId: company.id,
      jurisdictionCode: c.jurisdictionCode,
      entityType: c.entityType,
      functionalCurrency: c.functionalCurrency,
      locale: c.locale,
    },
  });

  const user = await db.user.create({
    data: {
      name: scenario.admin.name,
      email: scenario.admin.email,
      password: passwordHash,
      emailVerified: new Date(),
    },
  });

  const member = await db.member.create({
    data: {
      userId: user.id,
      companyId: company.id,
      title: scenario.admin.title,
      status: "ACTIVE",
      isOnboarded: true,
      role: "ADMIN",
      workEmail: scenario.admin.email,
    },
  });

  // Admins of other scenarios who also belong to this company. Oldest
  // lastAccessed, so login still picks their own company.
  for (const extra of scenario.extraMembers ?? []) {
    const other = scenarios.find((s) => s.key === extra.scenario);
    if (!other) throw new Error(`${scenario.key}: unknown ${extra.scenario}`);
    const otherUser = await db.user.findUnique({
      where: { email: other.admin.email },
      select: { id: true },
    });
    if (!otherUser) {
      throw new Error(`${scenario.key}: ${extra.scenario} admin not seeded`);
    }
    await db.member.create({
      data: {
        userId: otherUser.id,
        companyId: company.id,
        title: extra.title,
        status: "ACTIVE",
        isOnboarded: true,
        role: "ADMIN",
        workEmail: other.admin.email,
        lastAccessed: new Date("2000-01-01T00:00:00.000Z"),
      },
    });
  }

  /** Common fields of every POSTED ledger row written by the seed. */
  const ledger = (
    data: Omit<
      Prisma.SecurityTransactionUncheckedCreateInput,
      "companyId" | "status" | "type" | "createdById"
    >,
  ) =>
    db.securityTransaction.create({
      data: {
        ...data,
        type: "ISSUANCE",
        status: "POSTED",
        companyId: company.id,
        createdById: member.id,
        approvedById: member.id,
        approvalDate: data.effectiveDate,
        notes: "E2E seed (fictional)",
      },
    });

  const numbering = certificateNumbering(scenario);
  const classIds = new Map<string, string>();
  for (const [idx, sc] of scenario.shareClasses.entries()) {
    const certs = numbering.get(sc.key);
    const created = await db.shareClass.create({
      data: {
        idx: idx + 1,
        name: sc.name,
        classType: sc.classType,
        prefix: sc.prefix,
        certificatePrefix: certs?.prefix ?? null,
        nextCertificateNumber: certs?.next ?? 1,
        initialSharesAuthorized: toShares(sc.authorized),
        boardApprovalDate: toDate(c.incorporationDate),
        stockholderApprovalDate: toDate(c.incorporationDate),
        votesPerShare: 1,
        parValue: sc.parValue.amount,
        pricePerShare: sc.pricePerShare.amount,
        currency: sc.parValue.currency,
        seniority: sc.seniority,
        liquidationPreferenceMultiple: sc.classType === "PREFERRED" ? "1" : "0",
        participationCapMultiple: "0",
        companyId: company.id,
      },
    });
    classIds.set(sc.key, created.id);
  }

  const holderIds = new Map<string, string>();
  for (const h of scenario.stakeholders) {
    const created = await db.stakeholder.create({
      data: {
        name: h.name,
        email: h.email,
        institutionName: h.institutionName,
        stakeholderType: h.stakeholderType,
        currentRelationship: h.relationship,
        country: h.country,
        companyId: company.id,
      },
    });
    holderIds.set(h.key, created.id);
  }

  const id = (map: Map<string, string>, key: string) => {
    const value = map.get(key);
    if (!value) throw new Error(`${scenario.key}: unresolved key "${key}"`);
    return value;
  };

  for (const sh of scenario.shares) {
    const quantity = toShares(sh.quantity);
    const issueDate = toDate(sh.issueDate);
    const share = await db.share.create({
      data: {
        status: "ACTIVE",
        certificateId: sh.certificateId,
        quantity,
        pricePerShare: sh.pricePerShare.amount,
        currency: sh.pricePerShare.currency,
        cliffMonths: sh.cliffMonths,
        vestingMonths: sh.vestingMonths,
        issueDate,
        vestingStartDate: issueDate,
        boardApprovalDate: issueDate,
        stakeholderId: id(holderIds, sh.stakeholder),
        shareClassId: id(classIds, sh.shareClass),
        companyId: company.id,
      },
    });
    await ledger({
      kind: "SHARE",
      effectiveDate: issueDate,
      boardApprovalDate: issueDate,
      quantity,
      pricePerShare: sh.pricePerShare.amount,
      currency: sh.pricePerShare.currency,
      toStakeholderId: share.stakeholderId,
      shareClassId: share.shareClassId,
      shareId: share.id,
      certificateNumber: sh.certificateId,
    });
  }

  const planIds = new Map<string, string>();
  for (const p of scenario.equityPlans) {
    const created = await db.equityPlan.create({
      data: {
        name: p.name,
        boardApprovalDate: toDate(p.boardApprovalDate),
        planEffectiveDate: toDate(p.boardApprovalDate),
        initialSharesReserved: toShares(p.reserved),
        defaultCancellatonBehavior: "RETURN_TO_POOL",
        shareClassId: id(classIds, p.shareClass),
        companyId: company.id,
      },
    });
    planIds.set(p.key, created.id);
  }

  for (const o of scenario.options) {
    const issueDate = toDate(o.issueDate);
    const expirationDate = new Date(issueDate);
    expirationDate.setUTCFullYear(expirationDate.getUTCFullYear() + 10);
    const quantity = toShares(o.quantity);
    const option = await db.option.create({
      data: {
        grantId: o.grantId,
        quantity,
        exercisePrice: o.exercisePrice.amount,
        currency: o.exercisePrice.currency,
        type: o.type,
        status: "ACTIVE",
        cliffMonths: o.cliffMonths,
        vestingMonths: o.vestingMonths,
        issueDate,
        expirationDate,
        vestingStartDate: issueDate,
        boardApprovalDate: issueDate,
        rule144Date: issueDate,
        stakeholderId: id(holderIds, o.stakeholder),
        equityPlanId: id(planIds, o.plan),
        companyId: company.id,
      },
    });
    await ledger({
      kind: "OPTION",
      effectiveDate: issueDate,
      boardApprovalDate: issueDate,
      quantity,
      pricePerShare: o.exercisePrice.amount,
      currency: o.exercisePrice.currency,
      toStakeholderId: option.stakeholderId,
      equityPlanId: option.equityPlanId,
      optionId: option.id,
    });
  }

  for (const safe of scenario.safes) {
    const issueDate = toDate(safe.issueDate);
    const created = await db.safe.create({
      data: {
        publicId: safe.publicId,
        type: safe.type,
        status: "ACTIVE",
        capital: safe.capital.amount,
        currency: safe.capital.currency,
        valuationCap: safe.valuationCap?.amount,
        discountRate: safe.discountRate,
        safeTemplate: safe.discountRate ? "CUSTOM" : "POST_MONEY_CAP",
        issueDate,
        boardApprovalDate: issueDate,
        stakeholderId: id(holderIds, safe.stakeholder),
        companyId: company.id,
      },
    });
    await ledger({
      kind: "SAFE",
      effectiveDate: issueDate,
      boardApprovalDate: issueDate,
      amount: safe.capital.amount,
      currency: safe.capital.currency,
      toStakeholderId: created.stakeholderId,
      safeId: created.id,
    });
  }

  for (const note of scenario.convertibles) {
    const issueDate = toDate(note.issueDate);
    const created = await db.convertibleNote.create({
      data: {
        publicId: note.publicId,
        status: "ACTIVE",
        type: "NOTE",
        capital: note.capital.amount,
        currency: note.capital.currency,
        conversionCap: note.conversionCap?.amount,
        discountRate: note.discountRate,
        interestRate: note.interestRate,
        additionalTerms: note.terms,
        issueDate,
        maturityDate: toDate(note.maturityDate),
        boardApprovalDate: issueDate,
        stakeholderId: id(holderIds, note.stakeholder),
        companyId: company.id,
      },
    });
    await ledger({
      kind: "CONVERTIBLE_NOTE",
      effectiveDate: issueDate,
      boardApprovalDate: issueDate,
      amount: note.capital.amount,
      currency: note.capital.currency,
      toStakeholderId: created.stakeholderId,
      convertibleNoteId: created.id,
      metadata: { instrumentKind: note.instrument },
    });
  }

  for (const round of scenario.rounds) {
    const closingDate = toDate(round.closingDate);
    const fundingRound = await db.fundingRound.create({
      data: {
        name: round.name,
        roundType: round.name.toUpperCase().replace(/\s+/g, "_"),
        status: "CLOSED",
        currency: round.pricePerShare.currency,
        pricePerShare: round.pricePerShare.amount,
        newMoney: sumDecimalStrings(
          round.investments.map((i) => i.amount.amount),
        ),
        closingDate,
        boardApprovalDate: closingDate,
        shareClassId: id(classIds, round.shareClass),
        companyId: company.id,
      },
    });

    for (const inv of round.investments) {
      const shares = toShares(inv.shares);
      const stakeholderId = id(holderIds, inv.stakeholder);
      const shareClassId = id(classIds, round.shareClass);
      const investment = await db.investment.create({
        data: {
          amount: inv.amount.amount,
          currency: inv.amount.currency,
          shares,
          date: closingDate,
          comments: `${round.name} round`,
          fundingRoundId: fundingRound.id,
          shareClassId,
          stakeholderId,
          companyId: company.id,
        },
      });
      const share = await db.share.create({
        data: {
          status: "ACTIVE",
          certificateId: inv.certificateId,
          quantity: shares,
          pricePerShare: round.pricePerShare.amount,
          capitalContribution: inv.amount.amount,
          currency: inv.amount.currency,
          issueDate: closingDate,
          boardApprovalDate: closingDate,
          stakeholderId,
          shareClassId,
          companyId: company.id,
        },
      });
      await ledger({
        kind: "SHARE",
        effectiveDate: closingDate,
        boardApprovalDate: closingDate,
        quantity: shares,
        pricePerShare: round.pricePerShare.amount,
        amount: inv.amount.amount,
        currency: inv.amount.currency,
        toStakeholderId: stakeholderId,
        shareClassId,
        shareId: share.id,
        investmentId: investment.id,
        fundingRoundId: fundingRound.id,
        certificateNumber: inv.certificateId,
      });
    }
  }

  return company;
};

export const seedE2E = async (scenarios: Scenario[] = allScenarios) => {
  // Before any DB access: never seed public-password admins into a shared DB.
  assertSafeSeedTarget(process.env);
  validateScenarios(scenarios);

  const db = new PrismaClient();
  try {
    const pending = await pendingScenarios(db, scenarios);
    const passwordHash = await bcrypt.hash(e2ePassword(), 10);
    for (const scenario of pending) {
      await db.$transaction(
        (tx) => seedScenario(tx, scenario, scenarios, passwordHash),
        { timeout: 30_000 },
      );
    }
    return pending.map((s) => s.key);
  } finally {
    await db.$disconnect();
  }
};
