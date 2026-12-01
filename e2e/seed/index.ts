/**
 * Dedicated E2E seed. Writes the fictional scenarios from
 * `e2e/fixtures/scenarios.ts` into the database pointed to by DATABASE_URL.
 *
 * It never deletes anything: the securities ledger is append-only and
 * stakeholders are delete-restricted, so a scenario is seeded only when its
 * company does not exist yet (each scenario in its own transaction). To start
 * from scratch, reset the dedicated E2E database:
 * `pnpm exec prisma migrate reset --force --skip-seed`.
 *
 * Run directly with `pnpm e2e:seed`, or implicitly via Playwright's global
 * setup (`pnpm e2e`).
 */
import { type Prisma, PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import {
  E2E_DEFAULT_PASSWORD,
  type Money,
  type Scenario,
  allScenarios,
} from "../fixtures/scenarios";
import { toDate, toShares, validateScenarios } from "./plan";

export const e2ePassword = () =>
  process.env.E2E_PASSWORD ?? E2E_DEFAULT_PASSWORD;

/**
 * The current schema still stores money as Float. This is the single place
 * where fixture decimals are narrowed; it goes away once money columns are
 * Decimal.
 */
const legacyFloat = (money: Money) => Number(money.amount);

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

const seedScenario = async (
  db: Prisma.TransactionClient,
  scenario: Scenario,
  passwordHash: string,
) => {
  const { company: c } = scenario;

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

  await db.member.create({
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

  const classIds = new Map<string, string>();
  for (const [idx, sc] of scenario.shareClasses.entries()) {
    const created = await db.shareClass.create({
      data: {
        idx: idx + 1,
        name: sc.name,
        classType: sc.classType,
        prefix: sc.prefix,
        initialSharesAuthorized: toShares(sc.authorized),
        boardApprovalDate: toDate(c.incorporationDate),
        stockholderApprovalDate: toDate(c.incorporationDate),
        votesPerShare: 1,
        parValue: legacyFloat(sc.parValue),
        pricePerShare: legacyFloat(sc.pricePerShare),
        seniority: sc.seniority,
        liquidationPreferenceMultiple: sc.classType === "PREFERRED" ? 1 : 0,
        participationCapMultiple: 0,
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
    await db.share.create({
      data: {
        status: "ACTIVE",
        certificateId: sh.certificateId,
        quantity: Number(toShares(sh.quantity)),
        pricePerShare: legacyFloat(sh.pricePerShare),
        capitalContribution:
          Number(sh.pricePerShare.amount) * Number(sh.quantity),
        cliffMonths: sh.cliffMonths,
        vestingMonths: sh.vestingMonths,
        issueDate: toDate(sh.issueDate),
        vestingStartDate: toDate(sh.issueDate),
        boardApprovalDate: toDate(sh.issueDate),
        stakeholderId: id(holderIds, sh.stakeholder),
        shareClassId: id(classIds, sh.shareClass),
        companyId: company.id,
      },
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
    await db.option.create({
      data: {
        grantId: o.grantId,
        quantity: Number(toShares(o.quantity)),
        exercisePrice: legacyFloat(o.exercisePrice),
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
  }

  for (const safe of scenario.safes) {
    await db.safe.create({
      data: {
        publicId: safe.publicId,
        type: safe.type,
        status: "ACTIVE",
        capital: legacyFloat(safe.capital),
        valuationCap: safe.valuationCap
          ? legacyFloat(safe.valuationCap)
          : undefined,
        discountRate: safe.discountRate ? Number(safe.discountRate) : undefined,
        safeTemplate: safe.discountRate ? "CUSTOM" : "POST_MONEY_CAP",
        issueDate: toDate(safe.issueDate),
        boardApprovalDate: toDate(safe.issueDate),
        stakeholderId: id(holderIds, safe.stakeholder),
        companyId: company.id,
      },
    });
  }

  for (const note of scenario.convertibles) {
    await db.convertibleNote.create({
      data: {
        publicId: note.publicId,
        status: "ACTIVE",
        type: "NOTE",
        capital: legacyFloat(note.capital),
        conversionCap: note.conversionCap
          ? legacyFloat(note.conversionCap)
          : undefined,
        discountRate: note.discountRate ? Number(note.discountRate) : undefined,
        interestRate: note.interestRate ? Number(note.interestRate) : undefined,
        additionalTerms: note.terms,
        issueDate: toDate(note.issueDate),
        boardApprovalDate: toDate(note.issueDate),
        stakeholderId: id(holderIds, note.stakeholder),
        companyId: company.id,
      },
    });
  }

  for (const round of scenario.rounds) {
    for (const inv of round.investments) {
      await db.investment.create({
        data: {
          amount: legacyFloat(inv.amount),
          shares: toShares(inv.shares),
          date: toDate(round.closingDate),
          comments: `${round.name} round`,
          shareClassId: id(classIds, round.shareClass),
          stakeholderId: id(holderIds, inv.stakeholder),
          companyId: company.id,
        },
      });
      await db.share.create({
        data: {
          status: "ACTIVE",
          certificateId: inv.certificateId,
          quantity: Number(toShares(inv.shares)),
          pricePerShare: legacyFloat(round.pricePerShare),
          capitalContribution: legacyFloat(inv.amount),
          issueDate: toDate(round.closingDate),
          boardApprovalDate: toDate(round.closingDate),
          stakeholderId: id(holderIds, inv.stakeholder),
          shareClassId: id(classIds, round.shareClass),
          companyId: company.id,
        },
      });
    }
  }

  return company;
};

export const seedE2E = async (scenarios: Scenario[] = allScenarios) => {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run the E2E seed with NODE_ENV=production");
  }
  validateScenarios(scenarios);

  const db = new PrismaClient();
  try {
    const pending = await pendingScenarios(db, scenarios);
    const passwordHash = await bcrypt.hash(e2ePassword(), 10);
    for (const scenario of pending) {
      await db.$transaction((tx) => seedScenario(tx, scenario, passwordHash), {
        timeout: 30_000,
      });
    }
    return pending.map((s) => s.key);
  } finally {
    await db.$disconnect();
  }
};
