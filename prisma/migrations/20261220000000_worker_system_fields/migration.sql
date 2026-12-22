-- Additive non-destructive migration for Worker Dashboard & Daily Collection System
ALTER TYPE "ApprovalStatus" ADD VALUE IF NOT EXISTS 'CORRECTION_REQUESTED';
ALTER TYPE "HandoverStatus" ADD VALUE IF NOT EXISTS 'DRAFT';

ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "upiReference" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "correctionNote" TEXT;
ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "correctionRequestedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX IF NOT EXISTS "Payment_idempotencyKey_key" ON "Payment"("idempotencyKey");

ALTER TABLE "DailyHandover" ADD COLUMN IF NOT EXISTS "actualCashHanded" DECIMAL(12,2);
ALTER TABLE "DailyHandover" ADD COLUMN IF NOT EXISTS "cashDifference" DECIMAL(12,2);
ALTER TABLE "DailyHandover" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "DailyHandover_idempotencyKey_key" ON "DailyHandover"("idempotencyKey");
