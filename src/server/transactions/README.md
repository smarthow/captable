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

## Security records ↔ issuance — `@/server/transactions/issuance-sync`

For the existing Share / Option / SAFE / convertible-note create, update and
delete flows (tRPC and REST). Each record has exactly one ISSUANCE entry.

```ts
type SecuritySource = { shareId } | { optionId } | { safeId } | { convertibleNoteId };

// Record → spec mappers (status: DRAFT → DRAFT, PENDING → PENDING_APPROVAL, else POSTED)
shareIssuance(share) / optionIssuance(option) / safeIssuance(safe) / convertibleNoteIssuance(note): IssuanceSpec

syncSecurityIssuance(tx, actor: WriterActor, source, spec)
  : Promise<{ transactionId: string; status: "DRAFT" | "PENDING_APPROVAL" | "POSTED" }>
//  - non-posted: creates/updates a mirror row (outside the projection)
//  - becoming POSTED: replaces the mirror with an entry posted via
//    appendLedgerEntries (lock, engine replay, pack, authorized shares, Audit);
//    Share.certificateId is kept as the entry's certificate number
//  - already POSTED: no-op if nothing material changed, else LedgerImmutableError

removeSecurityLedger(tx, companyId, source): Promise<void>
//  deletes non-posted rows; LedgerImmutableError if anything is posted

ledgerErrorResponse(error): { status: 403 | 409 | 422; code; message; issues? } | null
//  LedgerImmutableError → 409, LedgerWriteError → 422, ForbiddenError → 403;
//  null = not a ledger/permission error (rethrow). Use `message` for tRPC.
```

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
