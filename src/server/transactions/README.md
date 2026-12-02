# Securities ledger service (W7)

`src/server/transactions` is the **only** code that writes
`SecurityTransaction` rows. UI (tRPC), REST, MCP, fundraise (W5) and
convertibles (W6) all go through it. All writes:

- run inside a caller-provided Prisma transaction (`PrismaTransactionalClient`);
- take a per-company advisory lock (`pg_advisory_xact_lock`) before reading the ledger;
- replay the ledger plus the new entries with the engine (`positionsAsOf`), so a
  `LedgerIntegrityError` (negative position) rejects the write;
- run `checkAuthorizedShares` with the pack hook (only for classes whose usage
  grows) and `pack.validate({ ...ctx, subject: { type: "transaction", transaction } })`;
- allocate certificate numbers per share class (`<certificatePrefix ?? prefix>-<n>`);
- write one Audit row per entry (`transaction.created` / `transaction.reversed`).

Callers authorize first: `assertAuthorized(actor, <subject>, "create", companyId)`.

## Programmatic writer — `@/server/transactions/ledger-writer`

Entries are POSTED directly (the calling feature owns approval). On a
validation failure these throw `LedgerWriteError` (`.issues: ValidationIssue[]`),
so the caller's transaction rolls back.

```ts
interface WriterActor {
  companyId: string;
  actorUserId: string;        // resolved to the ACTIVE member (createdById)
  requestIp?: string;         // Audit context, default "system"
  userAgent?: string;
  via?: string;               // e.g. "fundraise", "convertibles", "mcp:<client>"
}

// W5 — rounds / investments. Creates the Share (certificate) + ISSUANCE.
postIssuance(tx, WriterActor & {
  stakeholderId: string; shareClassId: string; quantity: bigint;
  pricePerShare?: DecimalLike | null;
  amount?: DecimalLike | null;          // default quantity × pricePerShare
  currency: string; effectiveDate: Date; boardApprovalDate?: Date | null;
  fundingRoundId?: string | null; investmentId?: string | null;
  documentId?: string | null; notes?: string | null;
}): Promise<{ shareId: string; transactionId: string; certificateId: string }>

// W6 — SAFEs and convertible notes (kind: "SAFE" | "CONVERTIBLE_NOTE").
interface ConvertibleRef extends WriterActor {
  kind; instrumentId: string;           // Safe.id | ConvertibleNote.id
  stakeholderId: string; currency: string; effectiveDate: Date;
  approvalDate?: Date | null; documentId?: string | null; notes?: string | null;
}
issueConvertible(tx, ConvertibleRef & { principal: DecimalLike; fundingRoundId?: string | null })
  : Promise<{ transactionId: string }>                       // ISSUANCE, quantity 0, amount = principal
closeConvertible(tx, ConvertibleRef & { principal: DecimalLike })
  : Promise<{ transactionId: string }>                       // CANCELLATION (repaid / cancelled)
convertConvertible(tx, ConvertibleRef & {
  conversionAmount: DecimalLike;        // principal + accrued interest
  pricePerShare: DecimalLike;           // from engine convertInstrument
  shares: bigint;                       // from engine convertInstrument
  shareClassId: string; fundingRoundId?: string | null;
}): Promise<{ conversionTransactionId; issuanceTransactionId; shareId; certificateId }>
// CONVERSION (kind = instrument) + child share ISSUANCE (parentTransactionId).
```

`Decimal`/`DecimalLike` come from `@/lib/captable/decimal`.

### Existing security records (W3)

The UI/REST flows create Share / Option / SAFE / ConvertibleNote records
themselves; each keeps exactly one ISSUANCE entry in sync:

```ts
syncSecurityIssuance(tx, WriterActor & {
  kind: "SHARE" | "OPTION" | "SAFE" | "CONVERTIBLE_NOTE"; sourceId: string;
  status: "DRAFT" | "PENDING_APPROVAL" | "POSTED";   // ledgerStatusFor(record.status)
  stakeholderId: string; shareClassId?; equityPlanId?; quantity: bigint;
  pricePerShare?; amount?; currency: string; effectiveDate: Date; boardApprovalDate?;
}): Promise<{ transactionId: string }>
removeSecurityIssuance(tx, WriterActor & { kind; sourceId }): Promise<void>
```

- POSTED goes through `appendLedgerEntries` (lock, engine replay, pack,
  authorized shares, Audit); DRAFT / PENDING_APPROVAL rows are stored and
  mirrored as-is (the engine ignores them).
- Once posted, material edits (holder, class/plan, quantity, price, amount,
  currency, date), un-posting and deleting throw `LedgerWriteError` with
  `transactions.posted_immutable` (REST maps it to 409).

## Lower level — `@/server/transactions/service`

- `appendLedgerEntries(tx, actor: ActorContext, drafts: LedgerEntryDraft[], { message?, beforeInsert? })`
  → `TransactionMutationResult` (no throw). Drafts reference each other with
  `key` / `parentKey`. `beforeInsert(draft, certificateNumber)` may create the
  source record and return `{ shareId }`.
- `recordFlow(tx, actor, TransactionFlowInput, now)`: transfer, cancellation,
  repurchase or exercise (the UI and MCP flows).
- `reverseEntry(tx, actor, ReversalInput, now)`: appends reversals (copies
  with `reversalOfId`), cascading to non-reversed child entries.
- `listLedger(tx, companyId, LedgerListInput)`, `getLedgerEntry`,
  `getReferenceData`, `getDocumentUrl`: reads (DTOs in `@/lib/transactions/dto`).

Inputs and validation schemas live in `@/lib/transactions/schemas`; the pure
planner in `@/lib/transactions/plan`; vesting in `@/lib/captable/vesting`.
