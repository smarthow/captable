import type {
  EntityTypePreset,
  InstrumentTemplate,
  InstrumentTypeDef,
} from "../shared/catalog";

/**
 * Brazilian instruments (the engine converts both like a note):
 * - mútuo conversível: interest-bearing loan convertible into equity
 *   (Código Civil arts. 586–592; LC 182/2021 art. 5º);
 * - contrato de participação (investimento-anjo): non-equity contribution,
 *   convertible into equity since LC 182/2021 (LC 123/2006 art. 61-A).
 *   Remuneration terms are validated by `validateInvestimentoAnjo`.
 */
export const BR_INSTRUMENT_TEMPLATES: InstrumentTemplate[] = [
  {
    key: "br-mutuo-conversivel",
    kind: "BR_MUTUO",
    label: "Mútuo conversível",
    enabled: true,
    defaults: { interestMethod: "SIMPLE", termMonths: 24 },
  },
  {
    key: "br-investimento-anjo",
    kind: "BR_INVESTIMENTO_ANJO",
    label: "Contrato de investimento-anjo (LC 155/2016)",
    enabled: true,
    defaults: { interestRate: "0", interestMethod: "SIMPLE", termMonths: 84 },
  },
];

export const BR_INSTRUMENT_TYPES: InstrumentTypeDef[] = [
  {
    kind: "BR_MUTUO",
    label: "Mútuo conversível",
    securityKind: "CONVERTIBLE_NOTE",
  },
  {
    kind: "BR_INVESTIMENTO_ANJO",
    label: "Contrato de investimento-anjo",
    securityKind: "CONVERTIBLE_NOTE",
  },
];

export const BR_ENTITY_TYPES: EntityTypePreset[] = [
  {
    code: "LTDA",
    label: "Sociedade limitada (Ltda)",
    equityUnit: "QUOTA",
    // Preferred quotas are admitted by DREI IN 81/2020.
    supportsPreferred: true,
    // Options over quotas are contractual (call options), not a statutory pool.
    supportsOptionPool: false,
    defaultShareClasses: [
      {
        name: "Quotas",
        prefix: "QT",
        classType: "COMMON",
        parValue: "1.00",
        authorizedShares: null,
        votesPerShare: 1,
      },
    ],
    enabledInstrumentTemplates: [
      "br-mutuo-conversivel",
      "br-investimento-anjo",
    ],
  },
  {
    code: "SA",
    label: "Sociedade anônima (S.A.)",
    equityUnit: "SHARE",
    supportsPreferred: true,
    // Lei 6.404/76 art. 168 §3º: option plans within authorized capital.
    supportsOptionPool: true,
    defaultShareClasses: [
      {
        name: "Ações Ordinárias",
        prefix: "ON",
        classType: "COMMON",
        parValue: null,
        authorizedShares: null,
        votesPerShare: 1,
      },
    ],
    enabledInstrumentTemplates: [
      "br-mutuo-conversivel",
      "br-investimento-anjo",
    ],
  },
];

export const BR_PRESET = {
  code: "BR",
  label: "Brasil",
  functionalCurrency: "BRL",
  locale: "pt-BR",
  entityTypes: BR_ENTITY_TYPES,
  instrumentTemplates: BR_INSTRUMENT_TEMPLATES,
} as const;
