/**
 * Fictional E2E scenarios.
 *
 * Every name, e-mail, tax id and number below is made up. E-mails use the
 * reserved `.example` TLD (RFC 2606) so nothing can ever be delivered.
 *
 * The data is schema-agnostic on purpose: money is a decimal string with an
 * ISO-4217 currency, share counts are integer strings (parsed to BigInt) and
 * rates/percentages are fractions (20% = "0.2"), as in the W3 contract.
 * `e2e/seed/` maps these fixtures to the current Prisma schema, so schema
 * changes only touch the seed writer, never the scenarios or the specs.
 */

export type Money = { amount: string; currency: string };

export type ScenarioUser = {
  name: string;
  email: string;
  title: string;
};

export type ScenarioShareClass = {
  key: string;
  name: string;
  classType: "COMMON" | "PREFERRED";
  prefix: "CS" | "PS";
  authorized: string;
  parValue: Money;
  pricePerShare: Money;
  seniority: number;
};

export type ScenarioStakeholder = {
  key: string;
  name: string;
  email: string;
  institutionName?: string;
  stakeholderType: "INDIVIDUAL" | "INSTITUTION";
  relationship:
    | "FOUNDER"
    | "EMPLOYEE"
    | "INVESTOR"
    | "ADVISOR"
    | "BOARD_MEMBER"
    | "CONSULTANT"
    | "EX_EMPLOYEE"
    | "OTHER";
  country: string;
};

export type ScenarioShareIssuance = {
  certificateId: string;
  stakeholder: string;
  shareClass: string;
  quantity: string;
  pricePerShare: Money;
  issueDate: string;
  vestingMonths: number;
  cliffMonths: number;
};

export type ScenarioEquityPlan = {
  key: string;
  name: string;
  shareClass: string;
  reserved: string;
  boardApprovalDate: string;
};

export type ScenarioOptionGrant = {
  grantId: string;
  stakeholder: string;
  plan: string;
  quantity: string;
  exercisePrice: Money;
  type: "ISO" | "NSO" | "RSU";
  issueDate: string;
  vestingMonths: number;
  cliffMonths: number;
};

export type ScenarioSafe = {
  publicId: string;
  stakeholder: string;
  type: "POST_MONEY" | "PRE_MONEY";
  capital: Money;
  valuationCap?: Money;
  discountRate?: string;
  issueDate: string;
};

/**
 * Convertible instruments that are not SAFEs: classic convertible notes and
 * jurisdiction-specific contracts such as the Brazilian
 * "contrato de participação / investimento-anjo" (LC 155/2016).
 */
export type ScenarioConvertible = {
  publicId: string;
  stakeholder: string;
  /** An `InstrumentKind` from the company-settings contract. */
  instrument: "CONVERTIBLE_NOTE" | "BR_INVESTIMENTO_ANJO";
  capital: Money;
  conversionCap?: Money;
  discountRate?: string;
  interestRate?: string;
  issueDate: string;
  maturityDate: string;
  terms: string;
};

/** A priced round: one investment line per investor. */
export type ScenarioRound = {
  name: string;
  shareClass: string;
  closingDate: string;
  pricePerShare: Money;
  investments: {
    stakeholder: string;
    amount: Money;
    shares: string;
    certificateId: string;
  }[];
};

export type Scenario = {
  key: "us-startup" | "br-ltda" | "group-parent" | "group-subsidiary";
  /** Stable, URL-safe company public id used by the specs. */
  publicId: string;
  company: {
    name: string;
    jurisdictionCode: "US-DE" | "BR" | "GENERIC";
    entityType: string;
    functionalCurrency: string;
    locale: string;
    incorporationType: string;
    incorporationDate: string;
    incorporationCountry: string;
    incorporationState: string;
    streetAddress: string;
    city: string;
    state: string;
    zipcode: string;
    country: string;
  };
  /**
   * Group structure: set on subsidiaries only. `ownershipPct` is the parent's
   * stake as a fraction in (0, 1] (contract: Company.ownershipPct).
   */
  parent?: { scenario: Scenario["key"]; ownershipPct: string };
  admin: ScenarioUser;
  /**
   * Admins of other scenarios who are also members of this company (e.g. a
   * group admin). Their extra membership is seeded as least recently used,
   * so they still land on their own company after login.
   */
  extraMembers?: { scenario: Scenario["key"]; title: string }[];
  shareClasses: ScenarioShareClass[];
  stakeholders: ScenarioStakeholder[];
  shares: ScenarioShareIssuance[];
  equityPlans: ScenarioEquityPlan[];
  options: ScenarioOptionGrant[];
  safes: ScenarioSafe[];
  convertibles: ScenarioConvertible[];
  rounds: ScenarioRound[];
};

const usd = (amount: string): Money => ({ amount, currency: "USD" });
const brl = (amount: string): Money => ({ amount, currency: "BRL" });

/** Shared password for every E2E admin. Overridable via `E2E_PASSWORD`. */
export const E2E_DEFAULT_PASSWORD = "E2e-Fictional-P@ss1";

/**
 * (1) Standard US-DE startup: founders, option pool, two post-money SAFEs and
 * a priced seed round.
 */
const usStartup: Scenario = {
  key: "us-startup",
  publicId: "e2e-us-startup",
  company: {
    name: "Lumen Fieldworks, Inc.",
    jurisdictionCode: "US-DE",
    entityType: "C_CORP",
    functionalCurrency: "USD",
    locale: "en-US",
    incorporationType: "c-corp",
    incorporationDate: "2024-03-04",
    incorporationCountry: "US",
    incorporationState: "DE",
    streetAddress: "100 Example Avenue",
    city: "Wilmington",
    state: "DE",
    zipcode: "19801",
    country: "US",
  },
  admin: {
    name: "Ada Fictional",
    email: "admin@us-startup.example",
    title: "Co-Founder & CEO",
  },
  shareClasses: [
    {
      key: "common",
      name: "Common Stock",
      classType: "COMMON",
      prefix: "CS",
      authorized: "10000000",
      parValue: usd("0.0001"),
      pricePerShare: usd("0.0001"),
      seniority: 1,
    },
    {
      key: "seed",
      name: "Series Seed Preferred",
      classType: "PREFERRED",
      prefix: "PS",
      authorized: "2000000",
      parValue: usd("0.0001"),
      pricePerShare: usd("1.25"),
      seniority: 2,
    },
  ],
  stakeholders: [
    {
      key: "ada",
      name: "Ada Fictional",
      email: "ada@us-startup.example",
      stakeholderType: "INDIVIDUAL",
      relationship: "FOUNDER",
      country: "US",
    },
    {
      key: "ben",
      name: "Ben Placeholder",
      email: "ben@us-startup.example",
      stakeholderType: "INDIVIDUAL",
      relationship: "FOUNDER",
      country: "US",
    },
    {
      key: "cara",
      name: "Cara Sample",
      email: "cara@us-startup.example",
      stakeholderType: "INDIVIDUAL",
      relationship: "EMPLOYEE",
      country: "US",
    },
    {
      key: "dev",
      name: "Dev Mockington",
      email: "dev@us-startup.example",
      stakeholderType: "INDIVIDUAL",
      relationship: "EMPLOYEE",
      country: "US",
    },
    {
      key: "pine",
      name: "Pine Angels Fund",
      email: "safe1@pine-angels.example",
      institutionName: "Pine Angels Fund I, L.P.",
      stakeholderType: "INSTITUTION",
      relationship: "INVESTOR",
      country: "US",
    },
    {
      key: "harbor",
      name: "Harbor Seed Partners",
      email: "safe2@harbor-seed.example",
      institutionName: "Harbor Seed Partners II, L.P.",
      stakeholderType: "INSTITUTION",
      relationship: "INVESTOR",
      country: "US",
    },
    {
      key: "granite",
      name: "Granite Lane Ventures",
      email: "seed@granite-lane.example",
      institutionName: "Granite Lane Ventures III, L.P.",
      stakeholderType: "INSTITUTION",
      relationship: "INVESTOR",
      country: "US",
    },
  ],
  shares: [
    {
      certificateId: "CS-1",
      stakeholder: "ada",
      shareClass: "common",
      quantity: "4500000",
      pricePerShare: usd("0.0001"),
      issueDate: "2024-03-05",
      vestingMonths: 48,
      cliffMonths: 12,
    },
    {
      certificateId: "CS-2",
      stakeholder: "ben",
      shareClass: "common",
      quantity: "3500000",
      pricePerShare: usd("0.0001"),
      issueDate: "2024-03-05",
      vestingMonths: 48,
      cliffMonths: 12,
    },
  ],
  equityPlans: [
    {
      key: "eip",
      name: "2024 Equity Incentive Plan",
      shareClass: "common",
      reserved: "1000000",
      boardApprovalDate: "2024-04-01",
    },
  ],
  options: [
    {
      grantId: "ES-1",
      stakeholder: "cara",
      plan: "eip",
      quantity: "120000",
      exercisePrice: usd("0.10"),
      type: "ISO",
      issueDate: "2024-06-01",
      vestingMonths: 48,
      cliffMonths: 12,
    },
    {
      grantId: "ES-2",
      stakeholder: "dev",
      plan: "eip",
      quantity: "80000",
      exercisePrice: usd("0.10"),
      type: "ISO",
      issueDate: "2024-09-01",
      vestingMonths: 48,
      cliffMonths: 12,
    },
  ],
  safes: [
    {
      publicId: "SAFE-01",
      stakeholder: "pine",
      type: "POST_MONEY",
      capital: usd("500000.00"),
      valuationCap: usd("8000000.00"),
      issueDate: "2024-07-15",
    },
    {
      publicId: "SAFE-02",
      stakeholder: "harbor",
      type: "POST_MONEY",
      capital: usd("750000.00"),
      valuationCap: usd("10000000.00"),
      discountRate: "0.2",
      issueDate: "2024-11-20",
    },
  ],
  convertibles: [],
  rounds: [
    {
      name: "Seed",
      shareClass: "seed",
      closingDate: "2025-05-30",
      pricePerShare: usd("1.25"),
      investments: [
        {
          stakeholder: "granite",
          amount: usd("2000000.00"),
          shares: "1600000",
          certificateId: "PS-1",
        },
      ],
    },
  ],
};

/** (2) Brazilian Ltda (quotas) with an investimento-anjo contract. */
const brLtda: Scenario = {
  key: "br-ltda",
  publicId: "e2e-br-ltda",
  company: {
    name: "Cerrado Sintético Tecnologia Ltda.",
    jurisdictionCode: "BR",
    entityType: "LTDA",
    functionalCurrency: "BRL",
    locale: "pt-BR",
    incorporationType: "ltda",
    incorporationDate: "2023-08-14",
    incorporationCountry: "BR",
    incorporationState: "GO",
    streetAddress: "Rua Exemplo, 123",
    city: "Goiânia",
    state: "GO",
    zipcode: "74000-000",
    country: "BR",
  },
  admin: {
    name: "Bruna Ficticia",
    email: "admin@br-ltda.example",
    title: "Sócia-administradora",
  },
  shareClasses: [
    {
      key: "quotas",
      name: "Quotas",
      classType: "COMMON",
      prefix: "CS",
      authorized: "100000",
      parValue: brl("1.00"),
      pricePerShare: brl("1.00"),
      seniority: 1,
    },
  ],
  stakeholders: [
    {
      key: "bruna",
      name: "Bruna Ficticia",
      email: "bruna@br-ltda.example",
      stakeholderType: "INDIVIDUAL",
      relationship: "FOUNDER",
      country: "BR",
    },
    {
      key: "caio",
      name: "Caio Exemplar",
      email: "caio@br-ltda.example",
      stakeholderType: "INDIVIDUAL",
      relationship: "FOUNDER",
      country: "BR",
    },
    {
      key: "angel",
      name: "Iara Anjo Investidora",
      email: "iara@anjo.example",
      stakeholderType: "INDIVIDUAL",
      relationship: "INVESTOR",
      country: "BR",
    },
  ],
  shares: [
    {
      certificateId: "Q-1",
      stakeholder: "bruna",
      shareClass: "quotas",
      quantity: "60000",
      pricePerShare: brl("1.00"),
      issueDate: "2023-08-14",
      vestingMonths: 0,
      cliffMonths: 0,
    },
    {
      certificateId: "Q-2",
      stakeholder: "caio",
      shareClass: "quotas",
      quantity: "40000",
      pricePerShare: brl("1.00"),
      issueDate: "2023-08-14",
      vestingMonths: 0,
      cliffMonths: 0,
    },
  ],
  equityPlans: [],
  options: [],
  safes: [],
  convertibles: [
    {
      publicId: "ANJO-01",
      stakeholder: "angel",
      instrument: "BR_INVESTIMENTO_ANJO",
      capital: brl("300000.00"),
      conversionCap: brl("6000000.00"),
      discountRate: "0.2",
      issueDate: "2025-02-10",
      maturityDate: "2030-02-10",
      terms:
        "Contrato de participação (LC 155/2016, arts. 61-A a 61-D). Fictitious test contract.",
    },
  ],
  rounds: [],
};

/**
 * (3) Group structure: a US-DE parent (single class, 10,000,000 authorized
 * at $0.00001 par) that owns 100% of a Brazilian Ltda subsidiary whose
 * revenue and functional currency are BRL. Fictional, flip-inspired.
 */
const groupParent: Scenario = {
  key: "group-parent",
  publicId: "e2e-group-parent",
  company: {
    name: "Quillon Systems, Inc.",
    jurisdictionCode: "US-DE",
    entityType: "C_CORP",
    functionalCurrency: "USD",
    locale: "en-US",
    incorporationType: "c-corp",
    incorporationDate: "2026-11-12",
    incorporationCountry: "US",
    incorporationState: "DE",
    streetAddress: "8 Example Plaza",
    city: "Dover",
    state: "DE",
    zipcode: "19901",
    country: "US",
  },
  admin: {
    name: "Hugo Inventado",
    email: "admin@group-parent.example",
    title: "CEO",
  },
  shareClasses: [
    {
      key: "common",
      name: "Common Stock",
      classType: "COMMON",
      prefix: "CS",
      authorized: "10000000",
      parValue: usd("0.00001"),
      pricePerShare: usd("0.00001"),
      seniority: 1,
    },
  ],
  stakeholders: [
    {
      key: "hugo",
      name: "Hugo Inventado",
      email: "hugo@group-parent.example",
      stakeholderType: "INDIVIDUAL",
      relationship: "FOUNDER",
      country: "BR",
    },
    {
      key: "lia",
      name: "Lia Imaginaria",
      email: "lia@group-parent.example",
      stakeholderType: "INDIVIDUAL",
      relationship: "FOUNDER",
      country: "BR",
    },
  ],
  shares: [
    {
      certificateId: "CS-1",
      stakeholder: "hugo",
      shareClass: "common",
      quantity: "5200000",
      pricePerShare: usd("0.00001"),
      issueDate: "2026-11-12",
      vestingMonths: 0,
      cliffMonths: 0,
    },
    {
      certificateId: "CS-2",
      stakeholder: "lia",
      shareClass: "common",
      quantity: "2800000",
      pricePerShare: usd("0.00001"),
      issueDate: "2026-11-12",
      vestingMonths: 0,
      cliffMonths: 0,
    },
  ],
  equityPlans: [],
  options: [],
  safes: [],
  convertibles: [],
  rounds: [],
};

const groupSubsidiary: Scenario = {
  key: "group-subsidiary",
  publicId: "e2e-group-subsidiary",
  company: {
    name: "Quillon Brasil Software Ltda.",
    jurisdictionCode: "BR",
    entityType: "LTDA",
    functionalCurrency: "BRL",
    locale: "pt-BR",
    incorporationType: "ltda",
    incorporationDate: "2021-05-03",
    incorporationCountry: "BR",
    incorporationState: "SP",
    streetAddress: "Avenida Exemplo, 1000",
    city: "São Paulo",
    state: "SP",
    zipcode: "01000-000",
    country: "BR",
  },
  parent: { scenario: "group-parent", ownershipPct: "1" },
  // The parent's admin also administers the subsidiary (group admin); the
  // subsidiary's own admin is not a member of the parent.
  extraMembers: [{ scenario: "group-parent", title: "Group admin" }],
  admin: {
    name: "Lia Imaginaria",
    email: "admin@group-subsidiary.example",
    title: "Administradora",
  },
  shareClasses: [
    {
      key: "quotas",
      name: "Quotas",
      classType: "COMMON",
      prefix: "CS",
      authorized: "50000",
      parValue: brl("1.00"),
      pricePerShare: brl("1.00"),
      seniority: 1,
    },
  ],
  stakeholders: [
    {
      key: "parent",
      name: "Quillon Systems, Inc.",
      email: "holding@group-parent.example",
      institutionName: "Quillon Systems, Inc.",
      stakeholderType: "INSTITUTION",
      relationship: "OTHER",
      country: "US",
    },
  ],
  shares: [
    {
      certificateId: "Q-1",
      stakeholder: "parent",
      shareClass: "quotas",
      quantity: "50000",
      pricePerShare: brl("1.00"),
      issueDate: "2026-11-12",
      vestingMonths: 0,
      cliffMonths: 0,
    },
  ],
  equityPlans: [],
  options: [],
  safes: [],
  convertibles: [],
  rounds: [],
};

export const scenarios = {
  usStartup,
  brLtda,
  groupParent,
  groupSubsidiary,
} as const;

/** Seeding order matters: parents before subsidiaries. */
export const allScenarios: Scenario[] = [
  usStartup,
  brLtda,
  groupParent,
  groupSubsidiary,
];
