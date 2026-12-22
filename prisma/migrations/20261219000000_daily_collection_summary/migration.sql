-- Additive non-destructive migration for DailyCollectionSummary
CREATE TABLE IF NOT EXISTS "DailyCollectionSummary" (
    "id" TEXT NOT NULL,
    "collectionDate" TEXT NOT NULL,
    "cableAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "internetAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "cashAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "upiAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "paymentCount" INTEGER NOT NULL DEFAULT 0,
    "acceptedHandoverCount" INTEGER NOT NULL DEFAULT 0,
    "pendingHandoverCount" INTEGER NOT NULL DEFAULT 0,
    "lastSyncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyCollectionSummary_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "DailyCollectionSummary_collectionDate_key" ON "DailyCollectionSummary"("collectionDate");
CREATE INDEX IF NOT EXISTS "DailyCollectionSummary_collectionDate_idx" ON "DailyCollectionSummary"("collectionDate");
