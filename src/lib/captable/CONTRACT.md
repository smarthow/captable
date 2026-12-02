# Cap table foundation contract (W3)

Single source of truth for the schema, engine, jurisdiction packs and RBAC that
other workers code against. **Do not create parallel versions** of anything
listed here; ask W3 (via the orchestrator) for changes.

Status: contract (PR #19) + engine implementation (PR "engine"). All engine
functions below are implemented.

## 1. Conventions

- Shares: `bigint` (Prisma `BigInt`). Money, prices, rates: `Decimal`
  (decimal.js; Prisma `Decimal(38,18)`). **Never `number`/`Float` for money.**
- Rates are **fractions everywhere — DB, engine and templates**: 20% discount
  = `0.2`, 8% interest = `0.08`. UI forms convert percent ↔ fraction at the
  boundary.
- Every money value has an ISO-4217 `currency` (`CHAR(3)`), defaulting to the
  company's `CompanySettings.functionalCurrency`.
- Foreign-currency contributions (Investment, Safe, ConvertibleNote):
  `amount|capital = originalAmount × fxRate`, with `originalCurrency`, `fxDate`.
- Transport:
  - tRPC: `Decimal` travels natively (`src/lib/superjson.ts`, revived as decimal.js).
  - RSC props and REST JSON: use `decimalsToStrings()` from
    `src/lib/captable/serialize.ts` (exact decimal strings).
  - REST money fields are decimal strings (numbers still accepted on input).
- Interop: Prisma's `Decimal` is a different decimal.js copy; convert with
  `toDecimal()` before doing math. Engine entry points normalize inputs.

## 2. Schema (prisma/schema.prisma)

| Model | Contract fields |
| --- | --- |
| `CompanySettings` (1:1 Company) | `jurisdictionCode` (default `GENERIC`), `entityType`, `functionalCurrency`, `locale`, `enabledModules String[]`, `vestingTemplates Json` (`VestingTemplate[]` = `{ id, name, vestingMonths, cliffMonths, frequencyMonths, acceleration? }`), `instrumentTemplates Json` (`InstrumentTemplate[]`, see §7), `charterAmendedAndRestated Boolean @default(false)`, `charterEffectiveDate DateTime?`. Empty template arrays ⇒ use the pack defaults. |
| `Company` | `parentCompanyId?`, `ownershipPct Decimal?` (parent's stake, fraction), `subsidiaries`. |
| `ShareClass` | `parValue`, `pricePerShare`, multiples → `Decimal`; `currency`; `certificatePrefix?`; `nextCertificateNumber Int @default(1)` (increment atomically in the issuing transaction); `authorizedInCharter Boolean @default(true)`. |
| `Share` / `Option` | `quantity BigInt`; money → `Decimal`; `currency`; stakeholder `onDelete: Restrict`. |
| `Investment` | `amount Decimal`, `currency`, `originalAmount?`, `originalCurrency?`, `fxRate?`, `fxDate?`, `fundingRoundId?`, stakeholder `Restrict`. |
| `Safe` | `capital`, `valuationCap?`, `discountRate?` → `Decimal`; `currency`; FX fields; `instrumentTemplateCode?`; stakeholder `Restrict`. |
| `ConvertibleNote` | `capital`, `conversionCap?`, `discountRate?`, `interestRate?` → `Decimal`; `currency`; FX fields; `maturityDate?`; `settledAt?` (stopped accruing: conversion or repayment); `instrumentTemplateCode?`; status adds `CONVERTED`, `REPAID`; stakeholder `Restrict`. |
| `FundingRound` | `name`, `roundType?` (free string: PRE_SEED, SEED, SERIES, BRIDGE, OTHER…), `status` `SCENARIO \| DRAFT \| CLOSED \| CANCELLED`, `currency`, `preMoneyValuation?`, `newMoney?`, `pricePerShare?`, `targetPoolPct?`, `closingDate?`, `boardApprovalDate?`, `scenario Json?`, `shareClassId?`, `investments`, `documents` (`Document.fundingRoundId`), `securityTransactions`. |
| `Valuation` | `type` (pack-defined, e.g. `409A`), `effectiveDate`, `expiresAt?`, `fmvPerShare Decimal`, `currency`, `provider?`, `shareClassId?`, `documentId?`. |
| `SecurityTransaction` | See §3. |

`relationMode = "prisma"`: `Restrict`/`Cascade` are enforced by Prisma Client,
not by database foreign keys. Prisma cannot express self-relations in this mode
on PostgreSQL, so `Company.parentCompanyId`, `SecurityTransaction.reversalOfId`
and `SecurityTransaction.parentTransactionId` are plain columns (no relation
fields): query with `where`, and validate references inside the writing
transaction.

## 3. Ledger: `SecurityTransaction`

Append-only. `type`: `ISSUANCE | TRANSFER | CANCELLATION | REPURCHASE | EXERCISE | CONVERSION | SPLIT | RETURN_TO_POOL`.
`kind`: `SHARE | OPTION | SAFE | CONVERTIBLE_NOTE | WARRANT`.
`status`: `DRAFT | PENDING_APPROVAL | POSTED` (engine reads POSTED only).

| Field | Meaning |
| --- | --- |
| `effectiveDate`, `sequence` | Replay order (`sequence` is a DB autoincrement tie-breaker). |
| `quantity BigInt` | Never negative; direction comes from `type`. |
| `fromStakeholderId?` / `toStakeholderId?` | Debited / credited holder. ISSUANCE: to. TRANSFER: from→to. CANCELLATION, REPURCHASE, EXERCISE, CONVERSION: from. |
| `pricePerShare?`, `amount?`, `currency` | `amount` = principal for SAFE/note ISSUANCE (quantity 0). |
| `splitNumerator?`, `splitDenominator?` | SPLIT ratio for `shareClassId`. |
| `shareClassId?`, `equityPlanId?`, `shareId?`, `optionId?` | Security references. |
| `safeId?`, `convertibleNoteId?`, `investmentId?`, `fundingRoundId?` | Source links (a round lists its issuances; CONVERSION points at the instrument it closes). |
| `certificateNumber?` (unique per company), `cancelledCertificateNumber?` | Certificates issued/cancelled by the row. |
| `reversalOfId? @unique` | Corrections: post a reversal; never edit. Both rows drop out of the projection once effective. |
| `parentTransactionId?` | Derived rows, e.g. shares ISSUANCE created by an EXERCISE/CONVERSION. |
| `documentId?`, `boardApprovalDate?`, `approvalDate?`, `approvedById?` (Member), `createdById?` (Member), `notes?`, `metadata Json` | Approval trail. |

Database trigger `SecurityTransaction_append_only`: POSTED rows cannot be
deleted, and only `documentId`, `notes`, `metadata`, `approvedById`,
`approvalDate` and `updatedAt` may change. `SET LOCAL captable.ledger_purge = 'on'`
lifts it for tenant deletion/dev seeding only; application code must never set it.

Indexes for cursor pagination: `(companyId, effectiveDate, id)`, plus
`(companyId, type)`, `(companyId, shareClassId)` and every FK.

Every write: authorize (§6) → write ledger row(s) and the source record in the
**same DB transaction** → `Audit.create(..., tx)`.

## 4. Engine — `import { … } from "@/lib/captable"`

Pure: no I/O, no Prisma, no React. Map DB rows with
`ledgerEntryFromPrisma(row)` (`@/lib/captable/from-prisma`).

```ts
effectiveEntries(ledger, asOf): LedgerEntry[]                                   // implemented: POSTED, ≤ asOf, reversals removed, replay order
class LedgerIntegrityError extends Error { entryId }                            // implemented
positionsAsOf(ledger: readonly LedgerEntry[], asOf: Date,
  options?: { equityPlans?: readonly EquityPlanInput[] }): PositionsSnapshot     
buildCapTable(snapshot: PositionsSnapshot, options: BuildCapTableOptions): CapTable  // view: "OUTSTANDING" | "FULLY_DILUTED"
ownershipFractions(holdings: ReadonlyMap<string, bigint>, scale?: number): Map<string, Decimal>  // sums to exactly 1
convertInstrument(instrument: ConvertibleInstrument, context: ConversionContext): ConversionResult
modelPricedRound(input: ProFormaRoundInput): ProFormaRoundResult               
checkAuthorizedShares(input: AuthorizedSharesCheckInput,
  pack?: Pick<JurisdictionPack, "checkAuthorizedShares">): ValidationIssue[]    // implemented
availableAuthorized(input): Map<string, bigint>                                 // implemented
shareClassStatesAsOf(snapshot, classes: ShareClassInput[]): ShareClassState[]  // issued + reserved per class
POOL_KEY = "__available_pool__"
Decimal, toDecimal, toDecimalOrNull, isDecimalLike                              // implemented
```

Key types (see `types.ts`): `LedgerEntry`, `Position`, `PoolState`,
`PositionsSnapshot`, `CapTable`, `CapTableRow`, `ConvertibleInstrument`
(`method: ConversionMethod` — from the instrument's template, `principal`, `valuationCap?`, `discountRate?`,
`accruedInterest?`, `issueDate`, `maturityDate?`), `ConversionContext`
(`conversionDate`, `roundPricePerShare`, `companyCapitalization: bigint`,
`peers?`), `ConversionResult` (`shares: bigint`, `conversionPrice`,
`priceBasis: CAP|DISCOUNT|ROUND_PRICE`, `conversionAmount`, `assumptions`),
`ProFormaRoundInput`, `ProFormaRoundResult` (incl. `postRoundTable`).

Additions in the engine PR (W4): `PositionsSnapshot.investedByStakeholder`
(cash paid on SHARE issuances), `CapTableRow.invested` (per shown holder),
`CapTable.totalInvested` (ALL cash paid for SHARE issuances as of the date,
including holders who have fully exited; Decimal, functional currency), `ConversionResult.postMoneyOwnership?` (set by
`modelPricedRound`).

**Multiple currencies.** Production callers MUST pass
`positionsAsOf(..., { functionalCurrency })` (the company's
`CompanySettings.functionalCurrency`). The fallback when it's omitted (the
first share issuance's currency) is only for tests and hand-built inputs. Functional totals (`investedByStakeholder`,
`CapTableRow.invested`, `CapTable.totalInvested`) include an amount only when
it is in the functional currency, or when its `LedgerEntry.amountInFunctionalCurrency`
carries a stored FX result. Map rows with
`ledgerEntriesFromPrisma(rows, functionalCurrency)` (load them with
`include: { investment: { select: { amount: true, currency: true } } }`); it sets
`amountInFunctionalCurrency = Investment.amount` for foreign rows linked to a
functional-currency Investment. For other FX sources use
`ledgerEntryFromPrisma(row, { amountInFunctionalCurrency })`
(e.g. `originalAmount × fxRate`).
Foreign amounts are never summed raw:

- `PositionsSnapshot.investedByStakeholderByCurrency`,
  `CapTableRow.investedByCurrency`, `CapTable.investedByCurrency`: raw amounts
  per ISO-4217 currency (functional included).
- `investedInOtherCurrencies: boolean` (snapshot and table): true when some
  foreign amount had no FX and is missing from the functional totals, so show
  the `…ByCurrency` map next to them.
- `PositionsSnapshot.functionalCurrency` / `CapTable.functionalCurrency`.
- All new fields are optional in the types, so hand-built snapshots and
  tables still compile; the engine always fills them.
- Convertible principal is already per currency: `outstandingPrincipal(snapshot)`.

Naming convention, shared with the fundraise view-model (W9):
`<thing>ByCurrency: Record<ISO4217, Decimal>` holds raw per-currency amounts,
and `<thing>InOtherCurrencies: boolean` flags amounts left out of
functional totals.

**Engine extensions owned by other workers** (added after the contract merges;
W3 ships no stubs for them):

- W6: `src/lib/captable/interest.ts` (accrued interest SIMPLE/COMPOUND,
  ACT/365, maturity alerts) and `convertible-note.ts` (note lifecycle). W6 adds
  `export * from "./interest"` to `index.ts`. Callers pass the result as
  `ConvertibleInstrument.accruedInterest`.
- W7: `src/lib/captable/vesting.ts` (pure `vestedQuantity`).

Both import `Decimal` from `./decimal`.

### Renames vs. contract-requests.md

| Requested | Contract | Notes |
| --- | --- | --- |
| `proFormaRound({ preMoney, newMoney, targetPostPoolPct, positions, unissuedPool, investors })` | `modelPricedRound({ preMoneyValuation, investments[{stakeholderId, amount}], targetPoolPct, existingSharesAndGrants, existingHoldings?, existingAvailablePool, convertibles })` | `newMoney` = Σ`investments.amount`. Pool shuffle is always pre-money. |
| result `newSharesByInvestor`, `conversionShares`, `poolTopUp`, `postMoney`, `postRoundTable` | `newInvestorShares`, `conversions[].shares`, `poolIncrease`, `postMoneyValuation`, `postRoundTable` (when `existingHoldings` given) | |
| `convertInstrument({ kind, principal, accruedInterest, cap, discount, roundPrice, preMoneyShares })` | `convertInstrument({ method, principal, accruedInterest, valuationCap, discountRate, … }, { roundPricePerShare, companyCapitalization, conversionDate, peers })` | Returns `ConversionResult`; `.shares` is the bigint. `method` comes from the template. |
| instrumentTemplates `{ key, kind: "SAFE_POST_MONEY"…, label }` | `{ code, name, kind: SecurityKind, method: ConversionMethod, enabled, defaults? }` | **Orchestrator decision.** Records reference it via `instrumentTemplateCode`. |
| pack `validate(ctx)` warnings `{ code, severity, message, params }` | `validate(ctx: PackValidationContext)` → `ValidationIssue[]` | `ctx.subject` = `{type:"transaction", transaction}` \| `{type:"round", round: RoundDraft}`. |
| `complianceEvents(company, asOf)` | `complianceEvents(ctx: PackCompanyContext)` | `ctx.asOf`. Events `{ code, title, dueDate, severity, description?, kind?, params?, reference?, refs? }`. |
| ShareClass `authorizedShares`, `kind` | `ShareClassState { authorizedShares, kind, issued, reserved, parValue }` | |

## 5. Jurisdiction packs — `import { … } from "@/lib/jurisdictions"`

```ts
interface JurisdictionPack {
  code; label; version;                       // e.g. "US-DE", semver
  entityTypes: EntityTypeDef[];               // { code, label, equityUnit: SHARE|QUOTA|UNIT }
  instrumentTypes: InstrumentTypeDef[];       // { code (template code), label, kind: SecurityKind }
  valuationTypes: string[];                   // e.g. ["409A"]
  defaults: PackDefaults;                     // currency, locale, entityType, vesting/instrument templates
  validate(ctx: PackValidationContext): ValidationIssue[];
  checkAuthorizedShares?(input, coreIssues): ValidationIssue[];
  reports: readonly AnyReportDefinition[];    // W8's ReportDefinition ("@/lib/reports/types"); ids "<code-lowercase>.<id>"
  complianceEvents(ctx: PackCompanyContext): ComplianceEvent[];
  documentTemplates: DocumentTemplateDef[];
}
getPack(code) // falls back to GENERIC
registerPack(pack); hasPack(code); listPacks()
genericPack; validateTransactionStructure(tx); validateRoundStructure(round)
```

`ValidationIssue { code ("<pack>.<rule>"), severity: error|warning|info, message, params?: Record<string,string>, reference?, field?, shareClassId? }`.

`PackCompanyContext` (pack input): `asOf`, `companyId`, `jurisdictionCode`,
`entityType`, `functionalCurrency`, `incorporationDate?`, `shareClasses:
ShareClassState[]` (`{ id, name, kind, authorizedShares, issued, reserved,
parValue }`), and optional `poolReserved`, `asConvertedOutstanding`,
`asConvertedByClass`, `latestValuation`, `valuations[]`, `charter {
amendedAndRestated, effectiveDate, authorizedClassIds }` (built from
`CompanySettings.charterAmendedAndRestated`, `CompanySettings.charterEffectiveDate`
and the ids of share classes with `authorizedInCharter = true`), `restrictedGrants[]`,
`offerings[]`, `convertibles[]`, `corporateActs[]`, `capital { declared, paidIn,
authorized? }`. GENERIC ignores the optional ones. `PackValidationContext` =
`PackCompanyContext & { subject }`.
Every pack must pass `runPackContract(pack)` from `src/lib/jurisdictions/pack-contract.ts`.
Packs should compose `genericPack.validate(ctx)` with their own rules.

## 6. RBAC — `import { authorize, assertAuthorized } from "@/lib/rbac/authorize"`

```ts
authorize(actor: Actor, subject: TSubjects, action: "create"|"read"|"update"|"delete",
  companyId: string, opts?: { tx? }): Promise<AuthorizeResult>
assertAuthorized(...same): Promise<AuthorizedMembership>   // throws ForbiddenError
type Actor =
  | { type: "user"; userId }
  | { type: "api-token"; userId; tokenId? }
  | { type: "delegated"; userId; clientId; scopes: string[] }   // OAuth / MCP
```

- Requires an ACTIVE, onboarded membership in `companyId`; deny by default.
- New subjects: `securities`, `captable`, `fundraise`, `transactions`, `reports`,
  `company-settings`. ADMIN gets `*`; existing custom roles get nothing until edited.
- **Frozen (W11 depends on it):** the `Actor` shape and the scope grammar below.
- Delegated actors: effective permission = token scopes ∩ role. Scope grammar
  `<subject>:<read|write|create|update|delete|*>`, `write` = create+update+delete,
  aliases `stakeholders`→`stakeholder`, `settings`→`company-settings`.
- Pure helpers for tests/UI: `isActionAllowed`, `scopeAllows`, `decide` (`@/lib/rbac/policy`).

## 7. Company settings — `import { … } from "@/lib/company-settings"`

`MODULES`, `isModuleEnabled`, `companySettingsSchema`, `instrumentTemplatesSchema`,
`instrumentTemplateSchema`, `vestingTemplatesSchema`, `vestingTemplateSchema`,
`currencyCodeSchema`.

```ts
InstrumentTemplate = {
  code: string;                 // well-known: POST_MONEY_SAFE, PRE_MONEY_SAFE, CONVERTIBLE_NOTE,
                                //   KISS, BR_MUTUO_CONVERSIVEL, BR_INVESTIMENTO_ANJO (INSTRUMENT_TEMPLATE_CODES)
  name: string;
  kind: SecurityKind;           // SHARE | OPTION | SAFE | CONVERTIBLE_NOTE | WARRANT
  method: ConversionMethod;     // POST_MONEY_SAFE | PRE_MONEY_SAFE | MFN_SAFE | CONVERTIBLE_NOTE
  enabled: boolean;
  defaults?: { valuationCap?, discountRate?, interestRate?: string /* decimal fractions */,
               interestMethod?: "SIMPLE" | "COMPOUND", termMonths?: number, proRata?: boolean };
}
```
