-- Cap table foundation (W3 "contract"):
--   * Float -> DECIMAL(38,18) for money/price/rate fields (lossless cast) + ISO-4217 currency
--   * Share/Option quantity Int -> BIGINT
--   * FX fields on Investment / Safe / ConvertibleNote, ConvertibleNote.maturityDate
--   * CompanySettings, FundingRound, Valuation, Company group structure
--   * SecurityTransaction append-only ledger + immutability trigger
--   * ShareClass certificate numbering, ConvertibleNote lifecycle fields
--
-- Safe on existing data: only additive columns/tables and widening casts.
-- No ledger backfill (production starts empty); new issuances write ledger
-- rows in the same DB transaction.

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
CREATE TYPE "FundingRoundStatusEnum" AS ENUM ('SCENARIO', 'DRAFT', 'CLOSED', 'CANCELLED');

CREATE TYPE "SecurityTransactionTypeEnum" AS ENUM ('ISSUANCE', 'TRANSFER', 'CANCELLATION', 'REPURCHASE', 'EXERCISE', 'CONVERSION', 'SPLIT', 'RETURN_TO_POOL');

CREATE TYPE "SecurityKindEnum" AS ENUM ('SHARE', 'OPTION', 'SAFE', 'CONVERTIBLE_NOTE', 'WARRANT');

CREATE TYPE "SecurityTransactionStatusEnum" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'POSTED');

ALTER TYPE "ConvertibleStatusEnum" ADD VALUE 'CONVERTED';
ALTER TYPE "ConvertibleStatusEnum" ADD VALUE 'REPAID';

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
    "charterAmendedAndRestated" BOOLEAN NOT NULL DEFAULT false,
    "charterEffectiveDate" TIMESTAMP(3),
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
ALTER TABLE "ShareClass" ADD COLUMN     "authorizedInCharter" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "certificatePrefix" TEXT,
ADD COLUMN     "currency" CHAR(3) NOT NULL DEFAULT 'USD',
ADD COLUMN     "nextCertificateNumber" INTEGER NOT NULL DEFAULT 1,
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
ADD COLUMN     "instrumentTemplateCode" TEXT,
ADD COLUMN     "fxRate" DECIMAL(38,18),
ADD COLUMN     "originalAmount" DECIMAL(38,18),
ADD COLUMN     "originalCurrency" CHAR(3),
ALTER COLUMN "capital" SET DATA TYPE DECIMAL(38,18),
ALTER COLUMN "valuationCap" SET DATA TYPE DECIMAL(38,18),
ALTER COLUMN "discountRate" SET DATA TYPE DECIMAL(38,18);

ALTER TABLE "ConvertibleNote" ADD COLUMN     "currency" CHAR(3) NOT NULL DEFAULT 'USD',
ADD COLUMN     "fxDate" TIMESTAMP(3),
ADD COLUMN     "fxRate" DECIMAL(38,18),
ADD COLUMN     "instrumentTemplateCode" TEXT,
ADD COLUMN     "maturityDate" TIMESTAMP(3),
ADD COLUMN     "originalAmount" DECIMAL(38,18),
ADD COLUMN     "originalCurrency" CHAR(3),
ADD COLUMN     "settledAt" TIMESTAMP(3),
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
    "status" "FundingRoundStatusEnum" NOT NULL DEFAULT 'DRAFT',
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "preMoneyValuation" DECIMAL(38,18),
    "newMoney" DECIMAL(38,18),
    "pricePerShare" DECIMAL(38,18),
    "targetPoolPct" DECIMAL(38,18),
    "closingDate" TIMESTAMP(3),
    "boardApprovalDate" TIMESTAMP(3),
    "notes" TEXT,
    "scenario" JSONB,
    "shareClassId" TEXT,
    "companyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FundingRound_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FundingRound_companyId_idx" ON "FundingRound"("companyId");

CREATE INDEX "FundingRound_shareClassId_idx" ON "FundingRound"("shareClassId");

-- Documents attached to a funding round
ALTER TABLE "Document" ADD COLUMN     "fundingRoundId" TEXT;

CREATE INDEX "Document_fundingRoundId_idx" ON "Document"("fundingRoundId");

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
    "fromStakeholderId" TEXT,
    "toStakeholderId" TEXT,
    "shareClassId" TEXT,
    "equityPlanId" TEXT,
    "shareId" TEXT,
    "optionId" TEXT,
    "safeId" TEXT,
    "convertibleNoteId" TEXT,
    "investmentId" TEXT,
    "fundingRoundId" TEXT,
    "certificateNumber" TEXT,
    "cancelledCertificateNumber" TEXT,
    "reversalOfId" TEXT,
    "parentTransactionId" TEXT,
    "documentId" TEXT,
    "boardApprovalDate" TIMESTAMP(3),
    "approvalDate" TIMESTAMP(3),
    "approvedById" TEXT,
    "createdById" TEXT,
    "notes" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SecurityTransaction_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SecurityTransaction_reversalOfId_key" ON "SecurityTransaction"("reversalOfId");

CREATE UNIQUE INDEX "SecurityTransaction_companyId_certificateNumber_key" ON "SecurityTransaction"("companyId", "certificateNumber");

CREATE INDEX "SecurityTransaction_companyId_effectiveDate_id_idx" ON "SecurityTransaction"("companyId", "effectiveDate", "id");

CREATE INDEX "SecurityTransaction_companyId_type_idx" ON "SecurityTransaction"("companyId", "type");

CREATE INDEX "SecurityTransaction_companyId_shareClassId_idx" ON "SecurityTransaction"("companyId", "shareClassId");

CREATE INDEX "SecurityTransaction_fromStakeholderId_idx" ON "SecurityTransaction"("fromStakeholderId");

CREATE INDEX "SecurityTransaction_toStakeholderId_idx" ON "SecurityTransaction"("toStakeholderId");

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

CREATE INDEX "SecurityTransaction_approvedById_idx" ON "SecurityTransaction"("approvedById");

CREATE INDEX "SecurityTransaction_createdById_idx" ON "SecurityTransaction"("createdById");

-- ---------------------------------------------------------------------------
-- Append-only enforcement. POSTED rows are immutable except for annotation
-- columns (documentId, notes, metadata, approvedById, approvalDate, updatedAt).
-- Corrections must be posted as reversals. A transaction-local escape hatch
-- (SET LOCAL captable.ledger_purge = 'on') exists only for tenant deletion and
-- dev seeding; application code must never set it.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION "security_transaction_append_only"() RETURNS trigger AS $$
DECLARE
    annotation_cols text[] := ARRAY['documentId', 'notes', 'metadata', 'approvedById', 'approvalDate', 'updatedAt'];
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
