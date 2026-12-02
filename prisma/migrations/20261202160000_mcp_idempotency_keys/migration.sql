-- W11: idempotency keys for MCP write tools (additive).

-- CreateTable
CREATE TABLE "McpIdempotencyKey" (
    "id" TEXT NOT NULL,
    "grantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "toolName" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "response" JSONB,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "McpIdempotencyKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "McpIdempotencyKey_expiresAt_idx" ON "McpIdempotencyKey"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "McpIdempotencyKey_grantId_key_key" ON "McpIdempotencyKey"("grantId", "key");
