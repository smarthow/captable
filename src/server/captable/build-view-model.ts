/**
 * Turns plain cap table inputs (loaded from the DB by `load-inputs.ts`) into
 * the page/CSV view model by calling the pure engine (`@/lib/captable`) and
 * the company's jurisdiction pack. All ownership, conversion and
 * authorized-share figures come from the engine; this module only selects
 * the conversion scenario, sums engine rows into column totals and
 * serializes values to exact strings.
 */
import {
  type CapTable,
  type ConversionMethod,
  type ConversionResult,
  type ConvertibleInstrument,
  type EquityPlanInput,
  type LedgerEntry,
  type ProFormaRoundResult,
  availableAuthorized,
  buildCapTable,
  checkAuthorizedShares,
  modelPricedRound,
  positionsAsOf,
} from "@/lib/captable";
import type {
  CapTableViewMode,
  CapTableViewModel,
  CapTableWarning,
  ConvertibleAssumption,
  ConvertibleProFormaRow,
  Money,
  ShareClassUsage,
} from "@/lib/captable-view/types";
import { type Decimal, toDecimal } from "@/lib/captable/decimal";
import {
  type JurisdictionPack,
  type ShareClassState,
  type ValidationIssue,
  getPack,
} from "@/lib/jurisdictions";

export type CapTableEngine = {
  positionsAsOf: typeof positionsAsOf;
  buildCapTable: typeof buildCapTable;
  modelPricedRound: typeof modelPricedRound;
  checkAuthorizedShares: typeof checkAuthorizedShares;
  availableAuthorized: typeof availableAuthorized;
};

export const capTableEngine: CapTableEngine = {
  positionsAsOf,
  buildCapTable,
  modelPricedRound,
  checkAuthorizedShares,
  availableAuthorized,
};

/** Terms of a SAFE / convertible note, keyed by the ledger `securityId`. */
export type InstrumentTerms = {
  id: string;
  publicId: string;
  /** Conversion formula, from the instrument's template. */
  method: ConversionMethod;
  /** `instrumentTemplateCode` of the record, when set. */
  templateCode: string | null;
  /** Display name (template name, pack label or method default). */
  label: string;
  stakeholderId: string;
  holderName: string;
  currency: string;
  issueDate: Date;
  valuationCap: Decimal | null;
  discountRate: Decimal | null;
  interestRate: Decimal | null;
  maturityDate: Date | null;
};

export type CapTableInputs = {
  companyId: string;
  /** ISO date; positions include everything effective on that day. */
  asOf: string;
  mode: CapTableViewMode;
  settings: {
    jurisdictionCode: string;
    functionalCurrency: string;
    locale: string;
  };
  ledger: readonly LedgerEntry[];
  equityPlans: readonly EquityPlanInput[];
  shareClasses: ReadonlyArray<
    Pick<
      ShareClassState,
      "id" | "name" | "kind" | "authorizedShares" | "parValue"
    >
  >;
  stakeholders: ReadonlyArray<{
    id: string;
    name: string;
    relationship: string;
  }>;
  instruments: readonly InstrumentTerms[];
  /** Latest saved/draft round, used as the conversion scenario when present. */
  scenario: {
    name: string;
    preMoneyValuation: Decimal;
    newMoney: Decimal | null;
  } | null;
};

/** Synthetic stakeholder id for scenario new money (not part of the table). */
const NEW_MONEY_INVESTOR = "__scenario_new_money__";

const endOfDayUtc = (isoDate: string) => new Date(`${isoDate}T23:59:59.999Z`);

const exact = (value: Decimal) => toDecimal(value).toFixed();

const money = (amount: Decimal, currency: string): Money => ({
  amount: exact(amount),
  currency,
});

const PRICE_BASIS_LABEL: Record<ConversionResult["priceBasis"], string> = {
  CAP: "Valuation cap",
  DISCOUNT: "Discount",
  ROUND_PRICE: "Round price",
};

const usageFor = (issues: readonly ValidationIssue[]): ShareClassUsage => {
  if (issues.some((issue) => issue.severity === "error")) return "over-limit";
  if (issues.some((issue) => issue.severity === "warning")) return "near-limit";
  return "ok";
};

const toWarning = (issue: ValidationIssue): CapTableWarning => ({
  code: issue.code,
  severity: issue.severity,
  message: issue.message,
  ...(issue.shareClassId ? { shareClassId: issue.shareClassId } : {}),
});

const textAssumptions = (
  prefix: string,
  texts: readonly string[],
): ConvertibleAssumption[] =>
  texts.map((value, index) => ({
    key: `${prefix}-${index}`,
    label: "Engine note",
    type: "text",
    value,
  }));

/**
 * Per-class issued/reserved state for the authorized-shares check.
 * Glue over the engine snapshot until the contract exposes an equivalent
 * helper (requested from W3 as `shareClassStatesAsOf`).
 */
const shareClassStates = (
  inputs: CapTableInputs,
  snapshot: ReturnType<typeof positionsAsOf>,
): ShareClassState[] => {
  const issued = new Map<string, bigint>();
  for (const position of snapshot.positions) {
    if (position.kind === "SHARE" && position.shareClassId) {
      issued.set(
        position.shareClassId,
        (issued.get(position.shareClassId) ?? 0n) + position.quantity,
      );
    }
  }
  const reserved = new Map<string, bigint>();
  for (const pool of snapshot.pools) {
    reserved.set(
      pool.shareClassId,
      (reserved.get(pool.shareClassId) ?? 0n) + pool.granted + pool.available,
    );
  }
  return inputs.shareClasses.map((shareClass) => ({
    ...shareClass,
    issued: issued.get(shareClass.id) ?? 0n,
    reserved: reserved.get(shareClass.id) ?? 0n,
  }));
};

type Scenario = {
  preMoneyValuation: Decimal;
  newMoney: Decimal | null;
  description: string;
};

const pickScenario = (
  inputs: CapTableInputs,
  instruments: readonly ConvertibleInstrument[],
  formatMoney: (value: Decimal) => string,
): Scenario | null => {
  if (inputs.scenario) {
    const { name, preMoneyValuation, newMoney } = inputs.scenario;
    return {
      preMoneyValuation,
      newMoney,
      description: `Saved round "${name}": pre-money ${formatMoney(
        preMoneyValuation,
      )}${
        newMoney ? `, new money ${formatMoney(newMoney)}` : ", no new money"
      }; pool unchanged`,
    };
  }

  const caps = instruments
    .map((instrument) => instrument.valuationCap)
    .filter((cap): cap is Decimal => cap != null)
    .map(toDecimal);
  if (caps.length === 0) return null;

  const lowestCap = caps.reduce((min, cap) => (cap.lessThan(min) ? cap : min));
  return {
    preMoneyValuation: lowestCap,
    newMoney: null,
    description: `Priced round at a pre-money valuation equal to the lowest valuation cap (${formatMoney(
      lowestCap,
    )}); no new money; pool unchanged`,
  };
};

export const buildCapTableViewModel = (
  inputs: CapTableInputs,
  engine: CapTableEngine = capTableEngine,
  pack: Pick<JurisdictionPack, "checkAuthorizedShares"> = getPack(
    inputs.settings.jurisdictionCode,
  ),
): CapTableViewModel => {
  const currency = inputs.settings.functionalCurrency;
  const asOfDate = endOfDayUtc(inputs.asOf);
  const fullyDiluted = inputs.mode === "fully-diluted";
  const stakeholders = new Map(inputs.stakeholders.map((s) => [s.id, s]));
  const terms = new Map(inputs.instruments.map((t) => [t.id, t]));
  const rawMoney = (value: Decimal) => `${exact(value)} ${currency}`;

  const snapshot = engine.positionsAsOf(inputs.ledger, asOfDate, {
    equityPlans: inputs.equityPlans,
  });

  // Convertibles outstanding as of the date, with their terms.
  const instruments: ConvertibleInstrument[] = snapshot.positions.flatMap(
    (position) => {
      if (position.kind !== "SAFE" && position.kind !== "CONVERTIBLE_NOTE") {
        return [];
      }
      const term = terms.get(position.securityId);
      if (!term || !position.principal) return [];
      return [
        {
          id: term.id,
          stakeholderId: position.stakeholderId,
          method: term.method,
          principal: position.principal,
          currency: position.currency,
          issueDate: term.issueDate,
          valuationCap: term.valuationCap,
          discountRate: term.discountRate,
          accruedInterest: null,
          maturityDate: term.maturityDate,
        },
      ];
    },
  );

  const warnings: CapTableWarning[] = [];
  const scenario = pickScenario(inputs, instruments, rawMoney);
  let proForma: ProFormaRoundResult | null = null;

  if (instruments.length > 0 && scenario) {
    const base = engine.buildCapTable(snapshot, { view: "FULLY_DILUTED" });
    try {
      proForma = engine.modelPricedRound({
        roundDate: asOfDate,
        currency,
        preMoneyValuation: scenario.preMoneyValuation,
        investments: scenario.newMoney
          ? [{ stakeholderId: NEW_MONEY_INVESTOR, amount: scenario.newMoney }]
          : [],
        existingSharesAndGrants: base.total - base.availablePool,
        existingAvailablePool: base.availablePool,
        convertibles: instruments,
      });
    } catch (error) {
      warnings.push({
        code: "captable.conversion_unavailable",
        severity: "info",
        message: `Convertibles could not be converted pro forma: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      });
    }
  }

  const capTable: CapTable = engine.buildCapTable(snapshot, {
    view: fullyDiluted ? "FULLY_DILUTED" : "OUTSTANDING",
    conversions: fullyDiluted ? proForma?.conversions : undefined,
  });

  // Authorized vs issued vs reserved, judged by the jurisdiction pack.
  const classStates = shareClassStates(inputs, snapshot);
  const issues = engine.checkAuthorizedShares(
    { shareClasses: classStates, proposed: [] },
    pack,
  );
  warnings.unshift(...issues.map(toWarning));
  const available = engine.availableAuthorized({ shareClasses: classStates });

  const rows = capTable.rows
    .filter((row) => row.total > 0n)
    .map((row) => {
      const stakeholder = stakeholders.get(row.stakeholderId);
      return {
        stakeholderId: row.stakeholderId,
        name: stakeholder?.name ?? "Unknown stakeholder",
        relationship: stakeholder?.relationship ?? "OTHER",
        sharesByClass: Object.fromEntries(
          Object.entries(row.sharesByClass).map(([id, qty]) => [
            id,
            qty.toString(),
          ]),
        ),
        options: row.options.toString(),
        warrants: row.warrants.toString(),
        convertibles: row.convertiblesAsConverted.toString(),
        total: row.total.toString(),
        ownership: exact(row.ownership),
        invested: null,
      };
    })
    .sort((a, b) => {
      const diff = BigInt(b.total) - BigInt(a.total);
      return diff > 0n ? 1 : diff < 0n ? -1 : a.name.localeCompare(b.name);
    });

  const sumBy = (pick: (row: (typeof capTable.rows)[number]) => bigint) =>
    capTable.rows.reduce((sum, row) => sum + pick(row), 0n).toString();

  const conversions = new Map(
    (proForma?.conversions ?? []).map((c) => [c.instrumentId, c]),
  );
  const convertibleRows: ConvertibleProFormaRow[] = instruments.map(
    (instrument) => {
      const term = terms.get(instrument.id) as InstrumentTerms;
      const conversion = conversions.get(instrument.id);
      const assumptions: ConvertibleAssumption[] = [];
      if (term.valuationCap) {
        assumptions.push({
          key: "valuationCap",
          label: "Valuation cap",
          type: "money",
          value: money(term.valuationCap, instrument.currency),
        });
      }
      if (term.discountRate) {
        assumptions.push({
          key: "discountRate",
          label: "Discount",
          type: "percent",
          value: exact(term.discountRate),
        });
      }
      if (term.interestRate) {
        assumptions.push({
          key: "interestRate",
          label: "Interest rate",
          type: "percent",
          value: exact(term.interestRate),
        });
      }
      if (term.maturityDate) {
        assumptions.push({
          key: "maturityDate",
          label: "Maturity date",
          type: "date",
          value: term.maturityDate.toISOString().slice(0, 10),
        });
      }
      assumptions.push(
        ...textAssumptions(
          `engine-${instrument.id}`,
          conversion?.assumptions ?? [],
        ),
      );

      return {
        id: instrument.id,
        publicId: term.publicId,
        instrument: term.templateCode ?? term.method,
        instrumentLabel: term.label,
        holderName: term.holderName,
        principal: money(instrument.principal, instrument.currency),
        accruedInterest: null,
        conversionAmount: money(
          conversion?.conversionAmount ?? instrument.principal,
          instrument.currency,
        ),
        conversionPrice: conversion
          ? money(conversion.conversionPrice, currency)
          : null,
        conversionMethod: conversion
          ? PRICE_BASIS_LABEL[conversion.priceBasis]
          : "Not converted",
        targetShareClassName: null,
        asConvertedShares: conversion ? conversion.shares.toString() : null,
        ownership: null,
        assumptions,
      };
    },
  );

  const globalAssumptions: ConvertibleAssumption[] =
    instruments.length === 0
      ? []
      : [
          {
            key: "scenario",
            label: "Conversion scenario",
            type: "text",
            value:
              scenario?.description ??
              "No valuation cap or saved round scenario: conversion cannot be estimated",
          },
          ...(proForma
            ? [
                {
                  key: "roundPrice",
                  label: "Assumed round price per share",
                  type: "money" as const,
                  value: money(proForma.pricePerShare, currency),
                },
              ]
            : []),
          {
            key: "conversionDate",
            label: "Conversion date",
            type: "date",
            value: inputs.asOf,
          },
          {
            key: "accruedInterest",
            label: "Accrued interest",
            type: "text",
            value: "Not included",
          },
          ...textAssumptions("round", proForma?.assumptions ?? []),
          ...textAssumptions("captable", capTable.assumptions),
        ];

  const principalTotal = instruments.reduce(
    (sum, instrument) => sum.plus(toDecimal(instrument.principal)),
    toDecimal(0),
  );

  return {
    companyId: inputs.companyId,
    asOf: inputs.asOf,
    mode: inputs.mode,
    currency,
    locale: inputs.settings.locale,
    shareClasses: classStates.map((state) => ({
      id: state.id,
      name: state.name,
      classType: state.kind,
      authorized: state.authorizedShares.toString(),
      issued: state.issued.toString(),
      reserved: state.reserved.toString(),
      available: (available.get(state.id) ?? 0n).toString(),
      usage: usageFor(
        issues.filter((issue) => issue.shareClassId === state.id),
      ),
    })),
    rows,
    pool:
      fullyDiluted && capTable.availablePool > 0n
        ? {
            available: capTable.availablePool.toString(),
            ownership: exact(capTable.availablePoolOwnership),
          }
        : null,
    totals: {
      sharesByClass: Object.fromEntries(
        inputs.shareClasses.map((shareClass) => [
          shareClass.id,
          sumBy((row) => row.sharesByClass[shareClass.id] ?? 0n),
        ]),
      ),
      options: sumBy((row) => row.options),
      warrants: sumBy((row) => row.warrants),
      convertibles: sumBy((row) => row.convertiblesAsConverted),
      total: capTable.total.toString(),
      ownership: capTable.total > 0n ? "1" : "0",
      invested: null,
    },
    convertibles: {
      includedInFullyDiluted: fullyDiluted && proForma != null,
      rows: convertibleRows,
      assumptions: globalAssumptions,
      totals: {
        principal: money(principalTotal, currency),
        asConvertedShares: (proForma?.conversions ?? [])
          .reduce((sum, c) => sum + c.shares, 0n)
          .toString(),
      },
    },
    warnings,
    isEmpty: capTable.total === 0n && instruments.length === 0,
  };
};
