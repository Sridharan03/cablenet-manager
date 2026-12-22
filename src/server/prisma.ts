import { PrismaClient } from '@prisma/client';

declare global {
  var __cablenetPrisma: PrismaClient | undefined;
}

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

export function getPrisma(): PrismaClient {
  if (!isDatabaseConfigured()) {
    throw new DatabaseUnavailableError(
      'DATABASE_URL is not configured. Please add your Neon PostgreSQL DATABASE_URL and DIRECT_URL in AI Studio Secrets.',
      'NOT_CONFIGURED',
    );
  }

  if (!global.__cablenetPrisma) {
    global.__cablenetPrisma = new PrismaClient();
  }

  return global.__cablenetPrisma;
}

let additiveSchemaEnsured = false;

export async function isSchemaInitialized(prisma: PrismaClient): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ exists: boolean }>>`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'User'
    ) AS "exists"
  `;
  return Boolean(rows[0]?.exists);
}

export async function ensureAdditiveSchema(prisma: PrismaClient): Promise<void> {
  if (additiveSchemaEnsured) return;
  await prisma.$executeRawUnsafe(`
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
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "DailyCollectionSummary_pkey" PRIMARY KEY ("id")
    );
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "DailyCollectionSummary_collectionDate_key"
    ON "DailyCollectionSummary"("collectionDate");
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "DailyCollectionSummary_collectionDate_idx"
    ON "DailyCollectionSummary"("collectionDate");
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TYPE "ApprovalStatus" ADD VALUE IF NOT EXISTS 'CORRECTION_REQUESTED';
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TYPE "HandoverStatus" ADD VALUE IF NOT EXISTS 'DRAFT';
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "upiReference" TEXT;
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "upiRecipient" TEXT;
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "correctionNote" TEXT;
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "correctionRequestedAt" TIMESTAMP(3);
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "Payment_idempotencyKey_key"
    ON "Payment"("idempotencyKey");
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "DailyHandover" ADD COLUMN IF NOT EXISTS "actualCashHanded" DECIMAL(12,2);
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "DailyHandover" ADD COLUMN IF NOT EXISTS "cashDifference" DECIMAL(12,2);
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "DailyHandover" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "DailyHandover_idempotencyKey_key"
    ON "DailyHandover"("idempotencyKey");
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "Payment" ADD COLUMN IF NOT EXISTS "handoverId" TEXT;
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "Payment_handoverId_idx"
    ON "Payment"("handoverId");
  `);
  additiveSchemaEnsured = true;
}

export class DatabaseUnavailableError extends Error {
  code: 'NOT_CONFIGURED' | 'MIGRATION_REQUIRED' | 'CONNECTION_FAILED';

  constructor(
    message: string,
    code: 'NOT_CONFIGURED' | 'MIGRATION_REQUIRED' | 'CONNECTION_FAILED' = 'CONNECTION_FAILED',
  ) {
    super(message);
    this.name = 'DatabaseUnavailableError';
    this.code = code;
  }
}

export function classifyPrismaError(err: unknown): {
  status: number;
  code: string;
  message: string;
} {
  if (err instanceof DatabaseUnavailableError) {
    return {
      status: 503,
      code: err.code,
      message: err.message,
    };
  }

  const anyErr = err as { code?: string; message?: string; name?: string };
  const msg = anyErr?.message || '';

  if (anyErr?.code === 'P2021' || anyErr?.code === 'P2022' || msg.includes('does not exist in the current database')) {
    return {
      status: 503,
      code: 'MIGRATION_REQUIRED',
      message:
        'PostgreSQL connected, but database tables are not initialized yet. Apply the initial migration to create the schema.',
    };
  }

  if (
    anyErr?.name === 'PrismaClientInitializationError' ||
    anyErr?.code === 'P1001' ||
    anyErr?.code === 'P1000' ||
    anyErr?.code === 'P1002' ||
    anyErr?.code === 'P1003' ||
    msg.includes("Can't reach database server") ||
    msg.includes('Connection terminated')
  ) {
    return {
      status: 503,
      code: 'CONNECTION_FAILED',
      message:
        'Cannot reach the PostgreSQL database. Check your Neon DATABASE_URL secret and ensure the database is active.',
    };
  }

  if (anyErr?.code === 'P2002') {
    return {
      status: 409,
      code: 'DUPLICATE_RECORD',
      message: 'A record with this unique value already exists.',
    };
  }

  if (anyErr?.code === 'P2025') {
    return {
      status: 404,
      code: 'NOT_FOUND',
      message: 'Requested record was not found.',
    };
  }

  return {
    status: 500,
    code: 'INTERNAL_ERROR',
    message: 'An unexpected server error occurred while processing the request.',
  };
}
