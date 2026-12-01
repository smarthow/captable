import type {
  EntityTypePreset,
  InstrumentTemplate,
  InstrumentTypeDef,
} from "../shared/catalog";

export const US_DE_INSTRUMENT_TEMPLATES: InstrumentTemplate[] = [
  {
    code: "POST_MONEY_SAFE",
    name: "Post-money SAFE",
    kind: "SAFE",
    method: "POST_MONEY_SAFE",
    enabled: true,
    defaults: { proRata: false },
  },
  {
    code: "PRE_MONEY_SAFE",
    name: "Pre-money SAFE",
    kind: "SAFE",
    method: "PRE_MONEY_SAFE",
    enabled: true,
  },
  {
    code: "CONVERTIBLE_NOTE",
    name: "Convertible note",
    kind: "CONVERTIBLE_NOTE",
    method: "CONVERTIBLE_NOTE",
    enabled: true,
    defaults: { interestMethod: "SIMPLE", termMonths: 24 },
  },
];

export const US_DE_INSTRUMENT_TYPES: InstrumentTypeDef[] =
  US_DE_INSTRUMENT_TEMPLATES.map(({ code, name, kind }) => ({
    code,
    label: name,
    kind,
  }));

export const US_DE_ENTITY_TYPES: EntityTypePreset[] = [
  {
    code: "C_CORP",
    label: "C corporation",
    equityUnit: "SHARE",
    supportsPreferred: true,
    supportsOptionPool: true,
    defaultShareClasses: [
      {
        name: "Common Stock",
        prefix: "CS",
        classType: "COMMON",
        parValue: "0.00001",
        authorizedShares: "10000000",
        votesPerShare: 1,
      },
    ],
    enabledInstrumentTemplates: [
      "POST_MONEY_SAFE",
      "PRE_MONEY_SAFE",
      "CONVERTIBLE_NOTE",
    ],
  },
  {
    code: "LLC",
    label: "Limited liability company",
    equityUnit: "UNIT",
    supportsPreferred: true,
    // LLCs grant profits interests rather than stock options.
    supportsOptionPool: false,
    defaultShareClasses: [
      {
        name: "Common Units",
        prefix: "CU",
        classType: "COMMON",
        parValue: null,
        authorizedShares: null,
        votesPerShare: 1,
      },
    ],
    enabledInstrumentTemplates: ["CONVERTIBLE_NOTE"],
  },
];

export const US_DE_PRESET = {
  code: "US-DE",
  label: "United States – Delaware",
  functionalCurrency: "USD",
  locale: "en-US",
  entityTypes: US_DE_ENTITY_TYPES,
  instrumentTemplates: US_DE_INSTRUMENT_TEMPLATES,
} as const;
