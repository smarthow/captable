import type {
  EntityTypePreset,
  InstrumentTemplate,
  InstrumentTypeDef,
} from "../shared/catalog";

export const US_DE_INSTRUMENT_TEMPLATES: InstrumentTemplate[] = [
  {
    key: "safe-post-money",
    kind: "SAFE_POST_MONEY",
    label: "Post-money SAFE",
    enabled: true,
    defaults: { proRata: false },
  },
  {
    key: "safe-pre-money",
    kind: "SAFE_PRE_MONEY",
    label: "Pre-money SAFE",
    enabled: true,
  },
  {
    key: "convertible-note",
    kind: "CONVERTIBLE_NOTE",
    label: "Convertible note",
    enabled: true,
    defaults: { interestMethod: "SIMPLE", termMonths: 24 },
  },
];

export const US_DE_INSTRUMENT_TYPES: InstrumentTypeDef[] = [
  { kind: "SAFE_POST_MONEY", label: "Post-money SAFE", securityKind: "SAFE" },
  { kind: "SAFE_PRE_MONEY", label: "Pre-money SAFE", securityKind: "SAFE" },
  {
    kind: "CONVERTIBLE_NOTE",
    label: "Convertible note",
    securityKind: "CONVERTIBLE_NOTE",
  },
];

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
      "safe-post-money",
      "safe-pre-money",
      "convertible-note",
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
    enabledInstrumentTemplates: ["convertible-note"],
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
