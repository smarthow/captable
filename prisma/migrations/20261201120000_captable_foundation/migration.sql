-- Cap table foundation (W3 "contract"):
--   * Float -> DECIMAL(38,18) for money/price/rate fields (lossless cast) + ISO-4217 currency
--   * Share/Option quantity Int -> BIGINT
--   * FX fields on Investment / Safe / ConvertibleNote, ConvertibleNote.maturityDate
--   * CompanySettings, FundingRound, Valuation, Company group structure
--   * SecurityTransaction append-only ledger + ISSUANCE backfill + immutability trigger
--
-- Safe on existing data: only additive columns/tables and widening casts.
-- All backfills are idempotent (deterministic ids + ON CONFLICT DO NOTHING).

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
CREATE TYPE "FundingRoundStatusEnum" AS ENUM ('SCENARIO', 'PLANNED', 'OPEN', 'CLOSED', 'CANCELLED');

CREATE TYPE "SecurityTransactionTypeEnum" AS ENUM ('ISSUANCE', 'TRANSFER', 'CANCELLATION', 'REPURCHASE', 'EXERCISE', 'CONVERSION', 'SPLIT', 'RETURN_TO_POOL');

CREATE TYPE "SecurityKindEnum" AS ENUM ('SHARE', 'OPTION', 'SAFE', 'CONVERTIBLE_NOTE', 'WARRANT');

CREATE TYPE "SecurityTransactionStatusEnum" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'POSTED');

-- ---------------------------------------------------------------------------
-- Company group structure
-- ---------------------------------------------------------------------------
ALTER TABLE "Company" ADD COLUMN     "ownershipPct" DECIMAL(38,18),
ADD COLUMN     "parentCompanyId" TEXT;

CREATE INDEX "Company_parentCompanyId_idx" ON "Company"("parentCompanyId");

-- ---------------------------------------------------------------------------
-- CompanySettings
-- ---------------------------------------------------------------------------
CREATE TABLE "CompanySettings" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "jurisdictionCode" TEXT NOT NULL DEFAULT 'GENERIC',
    "entityType" TEXT NOT NULL DEFAULT 'CORPORATION',
    "functionalCurrency" CHAR(3) NOT NULL DEFAULT 'USD',
    "locale" TEXT NOT NULL DEFAULT 'en-US',
    "enabledModules" TEXT[] DEFAULT ARRAY['captable', 'securities', 'fundraise', 'transactions', 'reports']::TEXT[],
    "vestingTemplates" JSONB NOT NULL DEFAULT '[]',
    "instrumentTemplates" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanySettings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CompanySettings_companyId_key" ON "CompanySettings"("companyId");

-- Backfill one settings row per existing company. Jurisdiction is inferred from
-- the free-text incorporation fields; packs that are not installed yet resolve
-- to GENERIC at runtime, so this is safe before W12 lands. Empty template
-- arrays mean "use the pack defaults".
INSERT INTO "CompanySettings" ("id", "companyId", "jurisdictionCode", "entityType", "functionalCurrency", "locale", "updatedAt")
SELECT
    'cs_' || c."id",
    c."id",
    CASE
        WHEN upper(trim(c."incorporationCountry")) IN ('US', 'USA', 'UNITED STATES')
             AND upper(trim(c."incorporationState")) IN ('DE', 'DELAWARE') THEN 'US-DE'
        WHEN upper(trim(c."incorporationCountry")) IN ('BR', 'BRA', 'BRAZIL', 'BRASIL') THEN 'BR'
        ELSE 'GENERIC'
    END,
    CASE lower(trim(c."incorporationType"))
        WHEN 'c-corp' THEN 'C_CORP'
        WHEN 's-corp' THEN 'S_CORP'
        WHEN 'llc' THEN 'LLC'
        ELSE 'CORPORATION'
    END,
    CASE
        WHEN upper(trim(c."incorporationCountry")) IN ('BR', 'BRA', 'BRAZIL', 'BRASIL') THEN 'BRL'
        ELSE 'USD'
    END,
    CASE
        WHEN upper(trim(c."incorporationCountry")) IN ('BR', 'BRA', 'BRAZIL', 'BRASIL') THEN 'pt-BR'
        ELSE 'en-US'
    END,
    CURRENT_TIMESTAMP
FROM "Company" c
ON CONFLICT ("companyId") DO NOTHING;

-- ---------------------------------------------------------------------------
-- Money: Float -> DECIMAL(38,18), + currency
-- float8 -> numeric keeps 15 significant digits, which drops binary noise
-- (e.g. 0.1 stays 0.1) and never loses user-entered precision.
-- ---------------------------------------------------------------------------
ALTER TABLE "ShareClass" ADD COLUMN     "currency" CHAR(3) NOT NULL DEFAULT 'USD',
ALTER COLUMN "parValue" SET DATA TYPE DECIMAL(38,18),
ALTER COLUMN "pricePerShare" SET DATA TYPE DECIMAL(38,18),
ALTER COLUMN "liquidationPreferenceMultiple" SET DATA TYPE DECIMAL(38,18),
ALTER COLUMN "participationCapMultiple" SET DATA TYPE DECIMAL(38,18);

ALTER TABLE "Share" ADD COLUMN     "currency" CHAR(3) NOT NULL DEFAULT 'USD',
ALTER COLUMN "quantity" SET DATA TYPE BIGINT,
ALTER COLUMN "pricePerShare" SET DATA TYPE DECIMAL(38,18),
ALTER COLUMN "capitalContribution" SET DATA TYPE DECIMAL(38,18),
ALTER COLUMN "ipContribution" SET DATA TYPE DECIMAL(38,18),
ALTER COLUMN "debtCancelled" SET DATA TYPE DECIMAL(38,18),
ALTER COLUMN "otherContributions" SET DATA TYPE DECIMAL(38,18);

ALTER TABLE "Option" ADD COLUMN     "currency" CHAR(3) NOT NULL DEFAULT 'USD',
ALTER COLUMN "quantity" SET DATA TYPE BIGINT,
ALTER COLUMN "exercisePrice" SET DATA TYPE DECIMAL(38,18);

ALTER TABLE "Investment" ADD COLUMN     "currency" CHAR(3) NOT NULL DEFAULT 'USD',
ADD COLUMN     "fundingRoundId" TEXT,
ADD COLUMN     "fxDate" TIMESTAMP(3),
ADD COLUMN     "fxRate" DECIMAL(38,18),
ADD COLUMN     "originalAmount" DECIMAL(38,18),
ADD COLUMN     "originalCurrency" CHAR(3),
ALTER COLUMN "amount" SET DATA TYPE DECIMAL(38,18);

CREATE INDEX "Investment_fundingRoundId_idx" ON "Investment"("fundingRoundId");

ALTER TABLE "Safe" ADD COLUMN     "currency" CHAR(3) NOT NULL DEFAULT 'USD',
ADD COLUMN     "fxDate" TIMESTAMP(3),
ADD COLUMN     "fxRate" DECIMAL(38,18),
ADD COLUMN     "originalAmount" DECIMAL(38,18),
ADD COLUMN     "originalCurrency" CHAR(3),
ALTER COLUMN "capital" SET DATA TYPE DECIMAL(38,18),
ALTER COLUMN "valuationCap" SET DATA TYPE DECIMAL(38,18),
ALTER COLUMN "discountRate" SET DATA TYPE DECIMAL(38,18);

ALTER TABLE "ConvertibleNote" ADD COLUMN     "currency" CHAR(3) NOT NULL DEFAULT 'USD',
ADD COLUMN     "fxDate" TIMESTAMP(3),
ADD COLUMN     "fxRate" DECIMAL(38,18),
ADD COLUMN     "maturityDate" TIMESTAMP(3),
ADD COLUMN     "originalAmount" DECIMAL(38,18),
ADD COLUMN     "originalCurrency" CHAR(3),
ALTER COLUMN "capital" SET DATA TYPE DECIMAL(38,18),
ALTER COLUMN "conversionCap" SET DATA TYPE DECIMAL(38,18),
ALTER COLUMN "discountRate" SET DATA TYPE DECIMAL(38,18),
ALTER COLUMN "interestRate" SET DATA TYPE DECIMAL(38,18);

-- Existing records are denominated in the company's functional currency.
UPDATE "ShareClass" t SET "currency" = cs."functionalCurrency" FROM "CompanySettings" cs WHERE cs."companyId" = t."companyId" AND t."currency" <> cs."functionalCurrency";
UPDATE "Share" t SET "currency" = cs."functionalCurrency" FROM "CompanySettings" cs WHERE cs."companyId" = t."companyId" AND t."currency" <> cs."functionalCurrency";
UPDATE "Option" t SET "currency" = cs."functionalCurrency" FROM "CompanySettings" cs WHERE cs."companyId" = t."companyId" AND t."currency" <> cs."functionalCurrency";
UPDATE "Investment" t SET "currency" = cs."functionalCurrency" FROM "CompanySettings" cs WHERE cs."companyId" = t."companyId" AND t."currency" <> cs."functionalCurrency";
UPDATE "Safe" t SET "currency" = cs."functionalCurrency" FROM "CompanySettings" cs WHERE cs."companyId" = t."companyId" AND t."currency" <> cs."functionalCurrency";
UPDATE "ConvertibleNote" t SET "currency" = cs."functionalCurrency" FROM "CompanySettings" cs WHERE cs."companyId" = t."companyId" AND t."currency" <> cs."functionalCurrency";

-- ---------------------------------------------------------------------------
-- FundingRound
-- ---------------------------------------------------------------------------
CREATE TABLE "FundingRound" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "roundType" TEXT,
    "status" "FundingRoundStatusEnum" NOT NULL DEFAULT 'PLANNED',
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "preMoneyValuation" DECIMAL(38,18),
    "postMoneyValuation" DECIMAL(38,18),
    "targetAmount" DECIMAL(38,18),
    "pricePerShare" DECIMAL(38,18),
    "optionPoolTargetPct" DECIMAL(38,18),
    "openDate" TIMESTAMP(3),
    "closeDate" TIMESTAMP(3),
    "notes" TEXT,
    "model" JSONB,
    "shareClassId" TEXT,
    "companyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FundingRound_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FundingRound_companyId_idx" ON "FundingRound"("companyId");

CREATE INDEX "FundingRound_shareClassId_idx" ON "FundingRound"("shareClassId");

-- ---------------------------------------------------------------------------
-- Valuation
-- ---------------------------------------------------------------------------
CREATE TABLE "Valuation" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "effectiveDate" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "fmvPerShare" DECIMAL(38,18) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "provider" TEXT,
    "notes" TEXT,
    "shareClassId" TEXT,
    "documentId" TEXT,
    "companyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Valuation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Valuation_companyId_effectiveDate_idx" ON "Valuation"("companyId", "effectiveDate");

CREATE INDEX "Valuation_shareClassId_idx" ON "Valuation"("shareClassId");

CREATE INDEX "Valuation_documentId_idx" ON "Valuation"("documentId");

-- ---------------------------------------------------------------------------
-- SecurityTransaction ledger
-- ---------------------------------------------------------------------------
CREATE TABLE "SecurityTransaction" (
    "id" TEXT NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "type" "SecurityTransactionTypeEnum" NOT NULL,
    "kind" "SecurityKindEnum" NOT NULL,
    "status" "SecurityTransactionStatusEnum" NOT NULL DEFAULT 'POSTED',
    "effectiveDate" TIMESTAMP(3) NOT NULL,
    "quantity" BIGINT NOT NULL DEFAULT 0,
    "pricePerShare" DECIMAL(38,18),
    "amount" DECIMAL(38,18),
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "splitNumerator" BIGINT,
    "splitDenominator" BIGINT,
    "companyId" TEXT NOT NULL,
    "stakeholderId" TEXT,
    "counterpartyStakeholderId" TEXT,
    "shareClassId" TEXT,
    "equityPlanId" TEXT,
    "shareId" TEXT,
    "optionId" TEXT,
    "safeId" TEXT,
    "convertibleNoteId" TEXT,
    "investmentId" TEXT,
    "fundingRoundId" TEXT,
    "reversalOfId" TEXT,
    "parentTransactionId" TEXT,
    "documentId" TEXT,
    "boardApprovalDate" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "notes" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SecurityTransaction_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SecurityTransaction_reversalOfId_key" ON "SecurityTransaction"("reversalOfId");

CREATE INDEX "SecurityTransaction_companyId_effectiveDate_idx" ON "SecurityTransaction"("companyId", "effectiveDate");

CREATE INDEX "SecurityTransaction_companyId_type_idx" ON "SecurityTransaction"("companyId", "type");

CREATE INDEX "SecurityTransaction_stakeholderId_idx" ON "SecurityTransaction"("stakeholderId");

CREATE INDEX "SecurityTransaction_counterpartyStakeholderId_idx" ON "SecurityTransaction"("counterpartyStakeholderId");

CREATE INDEX "SecurityTransaction_shareClassId_idx" ON "SecurityTransaction"("shareClassId");

CREATE INDEX "SecurityTransaction_equityPlanId_idx" ON "SecurityTransaction"("equityPlanId");

CREATE INDEX "SecurityTransaction_shareId_idx" ON "SecurityTransaction"("shareId");

CREATE INDEX "SecurityTransaction_optionId_idx" ON "SecurityTransaction"("optionId");

CREATE INDEX "SecurityTransaction_safeId_idx" ON "SecurityTransaction"("safeId");

CREATE INDEX "SecurityTransaction_convertibleNoteId_idx" ON "SecurityTransaction"("convertibleNoteId");

CREATE INDEX "SecurityTransaction_investmentId_idx" ON "SecurityTransaction"("investmentId");

CREATE INDEX "SecurityTransaction_fundingRoundId_idx" ON "SecurityTransaction"("fundingRoundId");

CREATE INDEX "SecurityTransaction_parentTransactionId_idx" ON "SecurityTransaction"("parentTransactionId");

CREATE INDEX "SecurityTransaction_documentId_idx" ON "SecurityTransaction"("documentId");

-- ---------------------------------------------------------------------------
-- Ledger backfill. Ids are deterministic ('bf_<kind>_<event>_<sourceId>'),
-- so re-running is a no-op. Statuses map as:
--   DRAFT -> DRAFT, PENDING -> PENDING_APPROVAL, anything effective -> POSTED.
-- Terminal states of options/convertibles get a follow-up POSTED row.
-- ---------------------------------------------------------------------------

-- Shares
INSERT INTO "SecurityTransaction" ("id", "type", "kind", "status", "effectiveDate", "quantity", "pricePerShare", "amount", "currency", "companyId", "stakeholderId", "shareClassId", "shareId", "boardApprovalDate", "notes", "metadata", "createdAt", "updatedAt")
SELECT
    'bf_share_iss_' || s."id", 'ISSUANCE', 'SHARE',
    (CASE s."status"::text WHEN 'DRAFT' THEN 'DRAFT' WHEN 'PENDING' THEN 'PENDING_APPROVAL' ELSE 'POSTED' END)::"SecurityTransactionStatusEnum",
    s."issueDate", s."quantity", s."pricePerShare", s."capitalContribution", s."currency",
    s."companyId", s."stakeholderId", s."shareClassId", s."id", s."boardApprovalDate",
    'Backfilled from existing share ' || s."certificateId",
    jsonb_build_object('backfill', '20261201120000_captable_foundation'),
    s."createdAt", CURRENT_TIMESTAMP
FROM "Share" s
ORDER BY s."issueDate", s."createdAt", s."id"
ON CONFLICT ("id") DO NOTHING;

-- Investments (recorded share purchases)
INSERT INTO "SecurityTransaction" ("id", "type", "kind", "status", "effectiveDate", "quantity", "amount", "currency", "companyId", "stakeholderId", "shareClassId", "investmentId", "notes", "metadata", "createdAt", "updatedAt")
SELECT
    'bf_inv_iss_' || i."id", 'ISSUANCE', 'SHARE', 'POSTED',
    i."date", i."shares", i."amount", i."currency",
    i."companyId", i."stakeholderId", i."shareClassId", i."id",
    'Backfilled from existing investment',
    jsonb_build_object('backfill', '20261201120000_captable_foundation'),
    i."createdAt", CURRENT_TIMESTAMP
FROM "Investment" i
ORDER BY i."date", i."createdAt", i."id"
ON CONFLICT ("id") DO NOTHING;

-- Options: grant
INSERT INTO "SecurityTransaction" ("id", "type", "kind", "status", "effectiveDate", "quantity", "pricePerShare", "currency", "companyId", "stakeholderId", "equityPlanId", "optionId", "boardApprovalDate", "notes", "metadata", "createdAt", "updatedAt")
SELECT
    'bf_opt_iss_' || o."id", 'ISSUANCE', 'OPTION',
    (CASE o."status"::text WHEN 'DRAFT' THEN 'DRAFT' ELSE 'POSTED' END)::"SecurityTransactionStatusEnum",
    o."issueDate", o."quantity", o."exercisePrice", o."currency",
    o."companyId", o."stakeholderId", o."equityPlanId", o."id", o."boardApprovalDate",
    'Backfilled from existing option grant ' || o."grantId",
    jsonb_build_object('backfill', '20261201120000_captable_foundation'),
    o."createdAt", CURRENT_TIMESTAMP
FROM "Option" o
ORDER BY o."issueDate", o."createdAt", o."id"
ON CONFLICT ("id") DO NOTHING;

-- Options: terminal states (exact event date unknown for CANCELLED/EXERCISED -> last update)
INSERT INTO "SecurityTransaction" ("id", "type", "kind", "status", "effectiveDate", "quantity", "pricePerShare", "currency", "companyId", "stakeholderId", "equityPlanId", "optionId", "parentTransactionId", "notes", "metadata", "createdAt", "updatedAt")
SELECT
    'bf_opt_end_' || o."id",
    (CASE o."status"::text WHEN 'EXERCISED' THEN 'EXERCISE' ELSE 'CANCELLATION' END)::"SecurityTransactionTypeEnum",
    'OPTION', 'POSTED',
    GREATEST(o."issueDate", CASE o."status"::text WHEN 'EXPIRED' THEN o."expirationDate" ELSE o."updatedAt" END),
    o."quantity", o."exercisePrice", o."currency",
    o."companyId", o."stakeholderId", o."equityPlanId", o."id", 'bf_opt_iss_' || o."id",
    'Backfilled: option ' || lower(o."status"::text),
    jsonb_build_object('backfill', '20261201120000_captable_foundation', 'reason', lower(o."status"::text), 'dateApproximate', o."status"::text <> 'EXPIRED'),
    o."updatedAt", CURRENT_TIMESTAMP
FROM "Option" o
WHERE o."status"::text IN ('CANCELLED', 'EXPIRED', 'EXERCISED')
ORDER BY o."issueDate", o."createdAt", o."id"
ON CONFLICT ("id") DO NOTHING;

-- SAFEs: issuance (principal in amount, no shares until conversion)
INSERT INTO "SecurityTransaction" ("id", "type", "kind", "status", "effectiveDate", "quantity", "amount", "currency", "companyId", "stakeholderId", "safeId", "boardApprovalDate", "notes", "metadata", "createdAt", "updatedAt")
SELECT
    'bf_safe_iss_' || s."id", 'ISSUANCE', 'SAFE',
    (CASE s."status"::text WHEN 'DRAFT' THEN 'DRAFT' WHEN 'PENDING' THEN 'PENDING_APPROVAL' ELSE 'POSTED' END)::"SecurityTransactionStatusEnum",
    s."issueDate", 0, s."capital", s."currency",
    s."companyId", s."stakeholderId", s."id", s."boardApprovalDate",
    'Backfilled from existing SAFE ' || s."publicId",
    jsonb_build_object('backfill', '20261201120000_captable_foundation'),
    s."createdAt", CURRENT_TIMESTAMP
FROM "Safe" s
ORDER BY s."issueDate", s."createdAt", s."id"
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "SecurityTransaction" ("id", "type", "kind", "status", "effectiveDate", "quantity", "amount", "currency", "companyId", "stakeholderId", "safeId", "parentTransactionId", "notes", "metadata", "createdAt", "updatedAt")
SELECT
    'bf_safe_end_' || s."id", 'CANCELLATION', 'SAFE', 'POSTED',
    GREATEST(s."issueDate", s."updatedAt"), 0, s."capital", s."currency",
    s."companyId", s."stakeholderId", s."id", 'bf_safe_iss_' || s."id",
    'Backfilled: SAFE ' || lower(s."status"::text),
    jsonb_build_object('backfill', '20261201120000_captable_foundation', 'reason', lower(s."status"::text), 'dateApproximate', true),
    s."updatedAt", CURRENT_TIMESTAMP
FROM "Safe" s
WHERE s."status"::text IN ('CANCELLED', 'EXPIRED')
ORDER BY s."issueDate", s."createdAt", s."id"
ON CONFLICT ("id") DO NOTHING;

-- Convertible notes
INSERT INTO "SecurityTransaction" ("id", "type", "kind", "status", "effectiveDate", "quantity", "amount", "currency", "companyId", "stakeholderId", "convertibleNoteId", "boardApprovalDate", "notes", "metadata", "createdAt", "updatedAt")
SELECT
    'bf_note_iss_' || n."id", 'ISSUANCE', 'CONVERTIBLE_NOTE',
    (CASE n."status"::text WHEN 'DRAFT' THEN 'DRAFT' WHEN 'PENDING' THEN 'PENDING_APPROVAL' ELSE 'POSTED' END)::"SecurityTransactionStatusEnum",
    n."issueDate", 0, n."capital", n."currency",
    n."companyId", n."stakeholderId", n."id", n."boardApprovalDate",
    'Backfilled from existing convertible note ' || n."publicId",
    jsonb_build_object('backfill', '20261201120000_captable_foundation'),
    n."createdAt", CURRENT_TIMESTAMP
FROM "ConvertibleNote" n
ORDER BY n."issueDate", n."createdAt", n."id"
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "SecurityTransaction" ("id", "type", "kind", "status", "effectiveDate", "quantity", "amount", "currency", "companyId", "stakeholderId", "convertibleNoteId", "parentTransactionId", "notes", "metadata", "createdAt", "updatedAt")
SELECT
    'bf_note_end_' || n."id", 'CANCELLATION', 'CONVERTIBLE_NOTE', 'POSTED',
    GREATEST(n."issueDate", n."updatedAt"), 0, n."capital", n."currency",
    n."companyId", n."stakeholderId", n."id", 'bf_note_iss_' || n."id",
    'Backfilled: convertible note ' || lower(n."status"::text),
    jsonb_build_object('backfill', '20261201120000_captable_foundation', 'reason', lower(n."status"::text), 'dateApproximate', true),
    n."updatedAt", CURRENT_TIMESTAMP
FROM "ConvertibleNote" n
WHERE n."status"::text IN ('CANCELLED', 'EXPIRED')
ORDER BY n."issueDate", n."createdAt", n."id"
ON CONFLICT ("id") DO NOTHING;

-- ---------------------------------------------------------------------------
-- Append-only enforcement. POSTED rows are immutable except for annotation
-- columns (documentId, notes, metadata, approvedById, approvedAt, updatedAt).
-- Corrections must be posted as reversals. A transaction-local escape hatch
-- (SET LOCAL captable.ledger_purge = 'on') exists only for tenant deletion and
-- dev seeding; application code must never set it.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "security_transaction_append_only"() RETURNS trigger AS $$
DECLARE
    annotation_cols text[] := ARRAY['documentId', 'notes', 'metadata', 'approvedById', 'approvedAt', 'updatedAt'];
BEGIN
    IF current_setting('captable.ledger_purge', true) = 'on' THEN
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
    END IF;

    IF OLD."status" = 'POSTED' THEN
        IF TG_OP = 'DELETE' THEN
            RAISE EXCEPTION 'SecurityTransaction % is POSTED and cannot be deleted; post a reversal instead', OLD."id"
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF (to_jsonb(NEW) - annotation_cols) IS DISTINCT FROM (to_jsonb(OLD) - annotation_cols) THEN
            RAISE EXCEPTION 'SecurityTransaction % is POSTED and immutable; post a reversal instead', OLD."id"
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SecurityTransaction_append_only"
    BEFORE UPDATE OR DELETE ON "SecurityTransaction"
    FOR EACH ROW EXECUTE FUNCTION "security_transaction_append_only"();
