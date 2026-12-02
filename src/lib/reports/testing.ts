import type {
  ReportCapTable,
  ReportDataSource,
  ReportShareClass,
} from "./data-source";
/**
 * Test helpers for report definitions (core and jurisdiction packs).
 * Data is entirely fictional. Not imported by application code.
 */
import { fixedDecimal } from "./fixed-decimal";
import { assertValidDocument } from "./format";
import { renderReport } from "./render";
import type {
  AnyReportDefinition,
  RenderedReport,
  ReportCompany,
  ReportContext,
  ReportDocument,
  ReportFormat,
} from "./types";

export const FIXTURE_COMPANY: ReportCompany = {
  id: "cmp_fixture",
  publicId: "acme-fixture",
  name: "Acme Robotics, Inc.",
  jurisdictionCode: "GENERIC",
  functionalCurrency: "USD",
  locale: "en-US",
};

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

export const FIXTURE_SHARE_CLASSES: ReportShareClass[] = [
  {
    id: "sc_common",
    name: "Common",
    prefix: "CS",
    classType: "COMMON",
    authorizedShares: 10_000_000n,
    issuedShares: 8_000_000n,
    parValue: fixedDecimal("0.00001"),
    currency: "USD",
  },
  {
    id: "sc_seed",
    name: "Series Seed Preferred",
    prefix: "PS",
    classType: "PREFERRED",
    authorizedShares: 2_000_000n,
    issuedShares: 1_500_000n,
    parValue: fixedDecimal("0.00001"),
    currency: "USD",
  },
];

export const createFixtureDataSource = (
  overrides: Partial<ReportDataSource> = {},
): ReportDataSource => ({
  shareClasses: async () => FIXTURE_SHARE_CLASSES,
  stakeholders: async () => [
    {
      id: "sh_1",
      name: "Jane Founder",
      email: "jane@example.com",
      institutionName: null,
      type: "INDIVIDUAL",
      relationship: "FOUNDER",
      country: "US",
      createdAt: d("2024-01-02"),
    },
    {
      id: "sh_2",
      name: "Example Ventures LP",
      email: "ops@example.org",
      institutionName: "Example Ventures",
      type: "INSTITUTION",
      relationship: "INVESTOR",
      country: "US",
      createdAt: d("2024-06-01"),
    },
  ],
  capTable: async ({ asOf, view }): Promise<ReportCapTable> => ({
    asOf,
    view,
    currency: "USD",
    shareClasses: FIXTURE_SHARE_CLASSES,
    holdings: [
      {
        stakeholderId: "sh_1",
        stakeholderName: "Jane Founder",
        sharesByClassId: { sc_common: 8_000_000n },
        options: 0n,
        asConverted: 0n,
        total: 8_000_000n,
        percent: fixedDecimal(view === "outstanding" ? "84.2105" : "80"),
        capitalInvested: fixedDecimal("80"),
      },
      {
        stakeholderId: "sh_2",
        stakeholderName: "Example Ventures LP",
        sharesByClassId: { sc_seed: 1_500_000n },
        options: 0n,
        asConverted: 0n,
        total: 1_500_000n,
        percent: fixedDecimal(view === "outstanding" ? "15.7895" : "15"),
        capitalInvested: fixedDecimal("1500000"),
      },
    ],
    poolAvailable: view === "outstanding" ? 0n : 500_000n,
    poolPercent: fixedDecimal(view === "outstanding" ? "0" : "5"),
    totalShares: view === "outstanding" ? 9_500_000n : 10_000_000n,
    totalCapitalInvested: fixedDecimal("1500080"),
    assumptions: [],
  }),
  ledger: async () => [
    {
      id: "tx_1",
      type: "ISSUANCE",
      effectiveDate: d("2024-01-02"),
      securityKind: "SHARE",
      securityRef: "CS-1",
      shareClassName: "Common",
      fromStakeholderName: null,
      toStakeholderName: "Jane Founder",
      quantity: 8_000_000n,
      pricePerShare: fixedDecimal("0.00001"),
      amount: fixedDecimal("80"),
      currency: "USD",
      reversalOfId: null,
      createdAt: d("2024-01-02"),
    },
  ],
  vesting: async () => [
    {
      securityId: "sec_1",
      securityRef: "CS-1",
      securityKind: "SHARE",
      stakeholderName: "Jane Founder",
      quantity: 8_000_000n,
      vestingStartDate: d("2024-01-01"),
      cliffMonths: 12,
      vestingMonths: 48,
      vested: 4_000_000n,
      unvested: 4_000_000n,
      nextVestingDate: d("2026-02-01"),
      issueDate: d("2024-01-02"),
    },
  ],
  fxRate: async () => null,
  ...overrides,
});

export const createFixtureContext = (
  overrides: Partial<ReportContext> = {},
): ReportContext => ({
  company: FIXTURE_COMPANY,
  asOf: d("2025-12-31"),
  generatedAt: d("2026-01-15"),
  data: createFixtureDataSource(),
  ...overrides,
});

const MAGIC: Record<ReportFormat, (body: RenderedReport["body"]) => boolean> = {
  pdf: (body) =>
    typeof body !== "string" &&
    new TextDecoder().decode(body.slice(0, 5)) === "%PDF-",
  xlsx: (body) =>
    typeof body !== "string" && body[0] === 0x50 && body[1] === 0x4b,
  csv: (body) => typeof body === "string",
};

/**
 * Shared contract every report definition must satisfy: it builds a valid
 * document for the given context/params and renders in every declared format.
 * Throws on violation; returns the document for further assertions.
 */
export const assertReportContract = async (
  definition: AnyReportDefinition,
  ctx: ReportContext = createFixtureContext(),
  params: unknown = {},
): Promise<ReportDocument> => {
  const resolvedParams = definition.params
    ? definition.params.parse(params)
    : params;
  const doc = await definition.build(ctx, resolvedParams);
  assertValidDocument(doc);
  if (doc.companyName !== ctx.company.name) {
    throw new Error(
      `Report "${definition.id}" must set companyName from ctx.company`,
    );
  }
  for (const format of definition.formats) {
    const rendered = await renderReport(
      definition.id,
      doc,
      format,
      ctx.company.locale,
    );
    if (!MAGIC[format](rendered.body)) {
      throw new Error(
        `Report "${definition.id}" did not render valid ${format}`,
      );
    }
  }
  return doc;
};
