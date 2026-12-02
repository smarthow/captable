import type {
  EntityTypePreset,
  InstrumentTemplate,
  InstrumentTypeDef,
  VestingTemplate,
} from "../shared/catalog";

/**
 * Brazilian instruments, both recorded and converted like a note:
 * - mútuo conversível: interest-bearing loan convertible into equity
 *   (Código Civil arts. 586–592; LC 182/2021 art. 5º);
 * - contrato de participação (investimento-anjo): non-equity contribution,
 *   convertible into equity since LC 182/2021 (LC 123/2006 art. 61-A).
 *   Remuneration terms are validated by `validateInvestimentoAnjo`.
 */
export const BR_INSTRUMENT_TEMPLATES: InstrumentTemplate[] = [
  {
    code: "BR_MUTUO_CONVERSIVEL",
    name: "Mútuo conversível",
    kind: "CONVERTIBLE_NOTE",
    method: "CONVERTIBLE_NOTE",
    enabled: true,
    defaults: { interestMethod: "SIMPLE", termMonths: 24 },
  },
  {
    code: "BR_INVESTIMENTO_ANJO",
    name: "Contrato de investimento-anjo (LC 155/2016)",
    kind: "CONVERTIBLE_NOTE",
    // TODO(engine): a PARTICIPATION method (profit participation with optional
    // conversion) would model this better than a 0% note.
    method: "CONVERTIBLE_NOTE",
    enabled: true,
    defaults: { interestRate: "0", interestMethod: "SIMPLE", termMonths: 84 },
  },
];

export const BR_INSTRUMENT_TYPES: InstrumentTypeDef[] =
  BR_INSTRUMENT_TEMPLATES.map(({ code, name, kind }) => ({
    code,
    label: name,
    kind,
  }));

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
      "BR_MUTUO_CONVERSIVEL",
      "BR_INVESTIMENTO_ANJO",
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
    // Investimento-anjo (LC 123 art. 61-A) is for ME/EPP only, and
    // sociedades por ações cannot be ME/EPP (art. 3º §4º, X).
    enabledInstrumentTemplates: ["BR_MUTUO_CONVERSIVEL"],
  },
];

/** Same terms as the market defaults, named in Portuguese (stored as data). */
export const BR_VESTING_TEMPLATES: VestingTemplate[] = [
  {
    id: "standard-48-12",
    name: "4 anos, cliff de 1 ano, mensal",
    vestingMonths: 48,
    cliffMonths: 12,
    frequencyMonths: 1,
    acceleration: "NONE",
  },
  {
    id: "standard-48-12-double-trigger",
    name: "4 anos, cliff de 1 ano, mensal, aceleração double trigger",
    vestingMonths: 48,
    cliffMonths: 12,
    frequencyMonths: 1,
    acceleration: "DOUBLE_TRIGGER",
  },
  {
    id: "monthly-48-no-cliff",
    name: "4 anos, sem cliff, mensal",
    vestingMonths: 48,
    cliffMonths: 0,
    frequencyMonths: 1,
    acceleration: "NONE",
  },
];

export const BR_PRESET = {
  code: "BR",
  label: "Brasil",
  functionalCurrency: "BRL",
  locale: "pt-BR",
  entityTypes: BR_ENTITY_TYPES,
  instrumentTemplates: BR_INSTRUMENT_TEMPLATES,
  vestingTemplates: BR_VESTING_TEMPLATES,
} as const;
