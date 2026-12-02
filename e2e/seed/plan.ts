/**
 * Pure helpers that turn scenario fixtures into seed-ready values and check
 * their invariants. No database access here so it can be unit-tested.
 */
import type { Money, Scenario } from "../fixtures/scenarios";

export const toDate = (iso: string): Date => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    throw new Error(`Invalid ISO date "${iso}"`);
  }
  const date = new Date(`${iso}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ISO date "${iso}"`);
  }
  return date;
};

export const toShares = (value: string): bigint => {
  if (!/^\d+$/.test(value)) {
    throw new Error(`Invalid share count "${value}"`);
  }
  return BigInt(value);
};

const DECIMAL = /^-?\d+(\.\d+)?$/;
const ISO_4217 = /^[A-Z]{3}$/;

/** Decimal string in [0, 1] (or (0, 1] when allowZero is false). */
export const isFraction = (value: string, { allowZero = true } = {}) => {
  if (!/^\d+(\.\d+)?$/.test(value)) return false;
  const n = Number(value);
  return n <= 1 && (allowZero ? n >= 0 : n > 0);
};

const assertRate = (value: string | undefined, label: string) => {
  if (value !== undefined && !isFraction(value)) {
    throw new Error(
      `${label}: rate must be a fraction in [0, 1], got "${value}"`,
    );
  }
};

export const assertMoney = (money: Money, label: string) => {
  if (!DECIMAL.test(money.amount)) {
    throw new Error(`${label}: invalid decimal amount "${money.amount}"`);
  }
  if (!ISO_4217.test(money.currency)) {
    throw new Error(`${label}: invalid currency "${money.currency}"`);
  }
};

/**
 * Issued shares per class key, including priced-round issuances. Option pool
 * reservations are reported separately.
 */
export const issuedByClass = (scenario: Scenario): Map<string, bigint> => {
  const totals = new Map<string, bigint>();
  const add = (key: string, qty: bigint) =>
    totals.set(key, (totals.get(key) ?? 0n) + qty);

  for (const share of scenario.shares) {
    add(share.shareClass, toShares(share.quantity));
  }
  for (const round of scenario.rounds) {
    for (const inv of round.investments) {
      add(round.shareClass, toShares(inv.shares));
    }
  }
  return totals;
};

export const reservedByClass = (scenario: Scenario): Map<string, bigint> => {
  const totals = new Map<string, bigint>();
  for (const plan of scenario.equityPlans) {
    totals.set(
      plan.shareClass,
      (totals.get(plan.shareClass) ?? 0n) + toShares(plan.reserved),
    );
  }
  return totals;
};

/**
 * Validates referential integrity and basic cap-table invariants of a set of
 * scenarios. Throws on the first violation with a descriptive message.
 */
export const validateScenarios = (scenarios: Scenario[]) => {
  const publicIds = new Set<string>();
  const emails = new Set<string>();
  const seenScenarioKeys = new Set<string>();

  const uniqueEmail = (email: string) => {
    const normalized = email.toLowerCase();
    if (!normalized.endsWith(".example")) {
      throw new Error(`E-mail "${email}" must use the reserved .example TLD`);
    }
    if (emails.has(normalized)) {
      throw new Error(`Duplicate e-mail "${email}"`);
    }
    emails.add(normalized);
  };

  for (const s of scenarios) {
    if (publicIds.has(s.publicId)) {
      throw new Error(`Duplicate publicId "${s.publicId}"`);
    }
    publicIds.add(s.publicId);

    if (s.parent) {
      if (!seenScenarioKeys.has(s.parent.scenario)) {
        throw new Error(
          `${s.key}: parent "${s.parent.scenario}" must be seeded first`,
        );
      }
      if (!isFraction(s.parent.ownershipPct, { allowZero: false })) {
        throw new Error(`${s.key}: ownershipPct must be a fraction in (0, 1]`);
      }
    }
    for (const extra of s.extraMembers ?? []) {
      if (!seenScenarioKeys.has(extra.scenario)) {
        throw new Error(
          `${s.key}: extra member "${extra.scenario}" must be seeded first`,
        );
      }
    }
    seenScenarioKeys.add(s.key);

    toDate(s.company.incorporationDate);
    if (!ISO_4217.test(s.company.functionalCurrency)) {
      throw new Error(`${s.key}: invalid functional currency`);
    }

    uniqueEmail(s.admin.email);

    const classes = new Map(s.shareClasses.map((c) => [c.key, c]));
    const holders = new Set(s.stakeholders.map((h) => h.key));
    const plans = new Set(s.equityPlans.map((p) => p.key));

    for (const c of s.shareClasses) {
      toShares(c.authorized);
      assertMoney(c.parValue, `${s.key}/${c.key}.parValue`);
      assertMoney(c.pricePerShare, `${s.key}/${c.key}.pricePerShare`);
    }
    for (const h of s.stakeholders) uniqueEmail(h.email);

    const ref = (
      kind: string,
      key: string,
      set: { has(k: string): boolean },
    ) => {
      if (!set.has(key)) {
        throw new Error(`${s.key}: unknown ${kind} "${key}"`);
      }
    };

    const certificates = new Set<string>();
    const cert = (id: string) => {
      if (certificates.has(id)) {
        throw new Error(`${s.key}: duplicate certificate "${id}"`);
      }
      certificates.add(id);
    };

    for (const sh of s.shares) {
      ref("stakeholder", sh.stakeholder, holders);
      ref("share class", sh.shareClass, classes);
      cert(sh.certificateId);
      toDate(sh.issueDate);
      assertMoney(sh.pricePerShare, `${s.key}/${sh.certificateId}`);
    }
    for (const p of s.equityPlans) {
      ref("share class", p.shareClass, classes);
      toDate(p.boardApprovalDate);
    }
    for (const o of s.options) {
      ref("stakeholder", o.stakeholder, holders);
      ref("equity plan", o.plan, plans);
      toShares(o.quantity);
      toDate(o.issueDate);
      assertMoney(o.exercisePrice, `${s.key}/${o.grantId}`);
    }
    for (const safe of s.safes) {
      ref("stakeholder", safe.stakeholder, holders);
      assertMoney(safe.capital, `${s.key}/${safe.publicId}.capital`);
      if (safe.valuationCap) {
        assertMoney(safe.valuationCap, `${s.key}/${safe.publicId}.cap`);
      }
      assertRate(safe.discountRate, `${s.key}/${safe.publicId}.discountRate`);
      toDate(safe.issueDate);
    }
    for (const c of s.convertibles) {
      ref("stakeholder", c.stakeholder, holders);
      assertMoney(c.capital, `${s.key}/${c.publicId}.capital`);
      assertRate(c.discountRate, `${s.key}/${c.publicId}.discountRate`);
      assertRate(c.interestRate, `${s.key}/${c.publicId}.interestRate`);
      if (toDate(c.maturityDate) <= toDate(c.issueDate)) {
        throw new Error(`${s.key}/${c.publicId}: maturity before issue`);
      }
    }
    for (const r of s.rounds) {
      ref("share class", r.shareClass, classes);
      toDate(r.closingDate);
      for (const inv of r.investments) {
        ref("stakeholder", inv.stakeholder, holders);
        assertMoney(inv.amount, `${s.key}/${r.name}`);
        cert(inv.certificateId);
        toShares(inv.shares);
      }
    }

    // Issued + reserved must fit in the authorized shares of each class.
    const issued = issuedByClass(s);
    const reserved = reservedByClass(s);
    for (const [key, c] of classes) {
      const used = (issued.get(key) ?? 0n) + (reserved.get(key) ?? 0n);
      if (used > toShares(c.authorized)) {
        throw new Error(
          `${s.key}/${key}: issued+reserved ${used} exceeds authorized ${c.authorized}`,
        );
      }
    }

    // Option grants must fit in their plan's reservation.
    for (const p of s.equityPlans) {
      const granted = s.options
        .filter((o) => o.plan === p.key)
        .reduce((sum, o) => sum + toShares(o.quantity), 0n);
      if (granted > toShares(p.reserved)) {
        throw new Error(`${s.key}/${p.key}: grants exceed reserved pool`);
      }
    }
  }
};

/**
 * Certificate numbering per share class, derived from the seeded
 * certificates ("<prefix>-<n>"), so the app's next issuance continues the
 * sequence (contract: ShareClass.certificatePrefix / nextCertificateNumber).
 */
export const certificateNumbering = (
  scenario: Scenario,
): Map<string, { prefix: string | null; next: number }> => {
  const byClass = new Map<string, string[]>();
  const push = (key: string, cert: string) =>
    byClass.set(key, [...(byClass.get(key) ?? []), cert]);
  for (const sh of scenario.shares) push(sh.shareClass, sh.certificateId);
  for (const r of scenario.rounds) {
    for (const inv of r.investments) push(r.shareClass, inv.certificateId);
  }

  const result = new Map<string, { prefix: string | null; next: number }>();
  for (const c of scenario.shareClasses) {
    const certs = byClass.get(c.key) ?? [];
    let prefix: string | null = null;
    let max = 0;
    for (const cert of certs) {
      const match = /^(.+)-(\d+)$/.exec(cert);
      if (!match?.[1] || !match[2]) {
        throw new Error(
          `${scenario.key}: certificate "${cert}" is not <prefix>-<n>`,
        );
      }
      if (prefix !== null && prefix !== match[1]) {
        throw new Error(`${scenario.key}/${c.key}: mixed certificate prefixes`);
      }
      prefix = match[1];
      max = Math.max(max, Number(match[2]));
    }
    result.set(c.key, { prefix, next: max + 1 });
  }
  return result;
};

/**
 * Exact sum of non-negative decimal strings (no floating point), scaled to
 * the longest fraction among the inputs.
 */
export const sumDecimalStrings = (values: string[]): string => {
  const scale = Math.max(0, ...values.map((v) => v.split(".")[1]?.length ?? 0));
  const toUnits = (v: string) => {
    const [int = "0", frac = ""] = v.split(".");
    return BigInt(int + frac.padEnd(scale, "0"));
  };
  const total = values.reduce((sum, v) => sum + toUnits(v), 0n).toString();
  if (scale === 0) return total;
  const padded = total.padStart(scale + 1, "0");
  return `${padded.slice(0, -scale)}.${padded.slice(-scale)}`;
};
