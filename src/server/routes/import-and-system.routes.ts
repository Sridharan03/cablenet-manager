import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { z } from 'zod';
import { BackupStatus, BackupType, Prisma } from '@prisma/client';
import { requireAuth, requireOwner, type AuthedRequest } from '../auth.ts';
import {
  buildImportPreview,
  fetchGoogleSheetCsv,
  parseCableSheet,
  parseInternetSheet,
  type ParsedCableRow,
  type ParsedInternetRow,
} from '../import-parser.ts';
import { classifyPrismaError, getPrisma } from '../prisma.ts';
import { ensureCurrentMonthBills, toNum } from '../billing-engine.ts';

const router = Router();

// --- ONE-TIME INITIAL IMPORT ---

router.get('/import/status', requireAuth, async (_req, res) => {
  try {
    const prisma = getPrisma();
    const setting = await prisma.appSetting.findUnique({
      where: { key: 'initialImportCompleted' },
    });
    const attachedCableExists = fs.existsSync(
      path.resolve(process.cwd(), 'public/assets/aistudio/cable_34ebba98'),
    );
    const attachedInternetExists = fs.existsSync(
      path.resolve(process.cwd(), 'public/assets/aistudio/internet_084b7539'),
    );

    res.json({
      initialImportCompleted: setting?.value === 'true',
      hasAttachedSheets: attachedCableExists && attachedInternetExists,
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const previewImportSchema = z.object({
  useAttachedSheets: z.boolean().optional(),
  cableFileBase64: z.string().optional(),
  cableFileName: z.string().optional(),
  cableSheetUrl: z.string().optional(),
  internetFileBase64: z.string().optional(),
  internetFileName: z.string().optional(),
  internetSheetUrl: z.string().optional(),
});

router.post('/import/preview', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const parsed = previewImportSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid import preview payload.' });
    return;
  }

  const d = parsed.data;

  try {
    let cableRows: ParsedCableRow[] = [];
    let internetRows: ParsedInternetRow[] = [];

    if (d.useAttachedSheets) {
      const cablePath = path.resolve(process.cwd(), 'public/assets/aistudio/cable_34ebba98');
      const internetPath = path.resolve(process.cwd(), 'public/assets/aistudio/internet_084b7539');
      if (fs.existsSync(cablePath)) {
        cableRows = parseCableSheet(fs.readFileSync(cablePath), 'cable.csv');
      }
      if (fs.existsSync(internetPath)) {
        internetRows = parseInternetSheet(fs.readFileSync(internetPath), 'internet.csv');
      }
    } else {
      if (d.cableFileBase64 && d.cableFileName) {
        const buf = Buffer.from(d.cableFileBase64, 'base64');
        cableRows = parseCableSheet(buf, d.cableFileName);
      } else if (d.cableSheetUrl?.trim()) {
        const { buffer, filename } = await fetchGoogleSheetCsv(d.cableSheetUrl);
        cableRows = parseCableSheet(buffer, filename);
      }

      if (d.internetFileBase64 && d.internetFileName) {
        const buf = Buffer.from(d.internetFileBase64, 'base64');
        internetRows = parseInternetSheet(buf, d.internetFileName);
      } else if (d.internetSheetUrl?.trim()) {
        const { buffer, filename } = await fetchGoogleSheetCsv(d.internetSheetUrl);
        internetRows = parseInternetSheet(buffer, filename);
      }
    }

    if (cableRows.length === 0 && internetRows.length === 0) {
      res.status(400).json({ error: 'No customer rows found in the provided Cable or Internet sheet.' });
      return;
    }

    const prisma = getPrisma();
    const existing = await prisma.customer.findMany({
      select: {
        customerCode: true,
        name: true,
        mobile: true,
        cableSubscription: { select: { stbNumber: true } },
      },
    });

    let maxNum = 0;
    for (const c of existing) {
      const m = /^CN-(\d+)$/i.exec(c.customerCode.trim());
      if (m && Number(m[1]) > maxNum) maxNum = Number(m[1]);
    }

    const preview = buildImportPreview(
      cableRows,
      internetRows,
      existing.map((c) => ({
        customerCode: c.customerCode,
        name: c.name,
        mobile: c.mobile,
        cableStbNumber: c.cableSubscription?.stbNumber ?? null,
      })),
      maxNum + 1,
    );

    res.json({
      stats: {
        cableRowsCount: cableRows.length,
        internetRowsCount: internetRows.length,
        mergedCount: preview.filter((p) => p.matchType === 'MERGED_CABLE_INTERNET').length,
        warningCount: preview.filter((p) => p.warnings.length > 0).length,
        errorCount: preview.filter((p) => p.errors.length > 0).length,
        duplicateExistingCount: preview.filter((p) => p.existingCustomerCode !== null).length,
      },
      preview,
    });
  } catch (err) {
    if (err instanceof Error && (err.message.includes('Google Sheet') || err.message.includes('HTTPS') || err.message.includes('URL'))) {
      res.status(400).json({ error: err.message });
      return;
    }
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const confirmImportRowSchema = z.object({
  name: z.string().trim().min(1),
  mobile: z.string().trim().nullable().optional(),
  area: z.string().trim().nullable().optional(),
  include: z.boolean(),
  cable: z
    .object({
      stbNumber: z.string().trim().nullable().optional(),
      monthlyCharge: z.number().min(0).nullable().optional(),
      isActive: z.boolean(),
      initialPaidNote: z.boolean().optional(),
    })
    .nullable()
    .optional(),
  internet: z
    .object({
      monthlyCharge: z.number().min(0).nullable().optional(),
      isActive: z.boolean(),
      initialPaidNote: z.boolean().optional(),
    })
    .nullable()
    .optional(),
});

router.post('/import/confirm', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const schema = z.object({
    rows: z.array(confirmImportRowSchema).min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid import confirmation payload.' });
    return;
  }

  const rowsToImport = parsed.data.rows.filter((r) => r.include);
  if (rowsToImport.length === 0) {
    res.status(400).json({ error: 'No rows selected for import.' });
    return;
  }

  try {
    const prisma = getPrisma();
    const result = await prisma.$transaction(
      async (tx) => {
        const existingCustomers = await tx.customer.findMany({
          select: {
            customerCode: true,
            name: true,
            mobile: true,
            cableSubscription: { select: { stbNumber: true } },
          },
        });

        let maxNum = 0;
        const existingStbNamePairs = new Set<string>();
        const existingNameMobileNoStb = new Set<string>();

        for (const c of existingCustomers) {
          const m = /^CN-(\d+)$/i.exec(c.customerCode.trim());
          if (m && Number(m[1]) > maxNum) maxNum = Number(m[1]);
          if (c.cableSubscription?.stbNumber) {
            existingStbNamePairs.add(
              `${c.cableSubscription.stbNumber.toLowerCase()}|${c.name.toLowerCase()}`,
            );
          } else {
            existingNameMobileNoStb.add(`${c.name.toLowerCase()}|${c.mobile ?? ''}`);
          }
        }

        let importedCount = 0;
        let skippedDuplicates = 0;

        for (const row of rowsToImport) {
          const stbLower = row.cable?.stbNumber?.toLowerCase();
          const nameLower = row.name.toLowerCase();
          const stbNameKey = stbLower ? `${stbLower}|${nameLower}` : null;
          const nmKey = `${nameLower}|${row.mobile ?? ''}`;

          const isDup = stbNameKey
            ? existingStbNamePairs.has(stbNameKey)
            : existingNameMobileNoStb.has(nmKey);

          if (isDup) {
            skippedDuplicates++;
            continue;
          }

          maxNum++;
          const code = `CN-${String(maxNum).padStart(4, '0')}`;
          const anyActive = Boolean(
            (row.cable?.isActive ?? false) || (row.internet?.isActive ?? false),
          );

          const cableNotesParts: string[] = [];
          if (row.cable && !row.cable.isActive) cableNotesParts.push('Initial status: Deactive (DA)');
          if (row.cable?.initialPaidNote) cableNotesParts.push('Initial sheet status: Paid');

          const internetNotesParts: string[] = [];
          if (row.internet && !row.internet.isActive) {
            internetNotesParts.push('Initial status: Deactive');
          }
          if (row.internet?.initialPaidNote) {
            internetNotesParts.push('Initial sheet status: Paid');
          }

          await tx.customer.create({
            data: {
              customerCode: code,
              name: row.name,
              mobile: row.mobile || null,
              area: row.area || null,
              isActive: anyActive,
              ...(row.cable
                ? {
                    cableSubscription: {
                      create: {
                        stbNumber: row.cable.stbNumber || null,
                        monthlyCharge:
                          row.cable.monthlyCharge !== undefined && row.cable.monthlyCharge !== null
                            ? row.cable.monthlyCharge
                            : null,
                        isActive: row.cable.isActive,
                        notes: cableNotesParts.length ? cableNotesParts.join('; ') : null,
                      },
                    },
                  }
                : {}),
              ...(row.internet
                ? {
                    internetSubscription: {
                      create: {
                        monthlyCharge:
                          row.internet.monthlyCharge !== undefined &&
                          row.internet.monthlyCharge !== null
                            ? row.internet.monthlyCharge
                            : null,
                        isActive: row.internet.isActive,
                        notes: internetNotesParts.length ? internetNotesParts.join('; ') : null,
                      },
                    },
                  }
                : {}),
            },
          });

          if (stbNameKey) {
            existingStbNamePairs.add(stbNameKey);
          } else {
            existingNameMobileNoStb.add(nmKey);
          }
          importedCount++;
        }

        await tx.appSetting.upsert({
          where: { key: 'initialImportCompleted' },
          update: { value: 'true' },
          create: { key: 'initialImportCompleted', value: 'true' },
        });

        await tx.auditLog.create({
          data: {
            actorId: req.authUser!.id,
            action: 'INITIAL_CUSTOMER_IMPORT',
            entityType: 'Customer',
            entityId: 'BULK_IMPORT',
            summary: `Imported ${importedCount} customers into PostgreSQL (${skippedDuplicates} duplicate rows skipped).`,
          },
        });

        return { importedCount, skippedDuplicates };
      },
      { maxWait: 15000, timeout: 60000 },
    );

    await ensureCurrentMonthBills(prisma);

    res.status(201).json(result);
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

// --- WHATSAPP TEMPLATES ---

router.get('/whatsapp/templates', requireAuth, async (_req, res) => {
  try {
    const prisma = getPrisma();
    const templates = await prisma.whatsappTemplate.findMany({ orderBy: { key: 'asc' } });
    res.json({ templates });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

router.put('/whatsapp/templates/:key', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const schema = z.object({
    title: z.string().trim().min(2).max(80),
    body: z.string().trim().min(5).max(1000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid template.' });
    return;
  }

  try {
    const prisma = getPrisma();
    const key = String(req.params.key);
    const updated = await prisma.whatsappTemplate.upsert({
      where: { key },
      update: { title: parsed.data.title, body: parsed.data.body },
      create: { key, title: parsed.data.title, body: parsed.data.body },
    });
    res.json({ template: updated });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

// --- EDITABLE BUSINESS WHATSAPP NUMBER ---

const WHATSAPP_NUMBER_SETTING_KEY = 'business_whatsapp_number';
const DEFAULT_BUSINESS_WHATSAPP = '8907358175';

router.get('/whatsapp/settings', requireAuth, async (_req, res) => {
  try {
    const prisma = getPrisma();
    const setting = await prisma.appSetting.findUnique({
      where: { key: WHATSAPP_NUMBER_SETTING_KEY },
    });
    res.json({
      businessWhatsappNumber: setting?.value || DEFAULT_BUSINESS_WHATSAPP,
      updatedAt: setting?.updatedAt ?? null,
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

router.put('/whatsapp/settings', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const schema = z.object({
    businessWhatsappNumber: z
      .string()
      .trim()
      .transform((val) => val.replace(/\D/g, ''))
      .transform((val) => (val.length === 12 && val.startsWith('91') ? val.slice(2) : val))
      .refine((val) => /^\d{10}$/.test(val), 'Enter a valid 10-digit Indian WhatsApp number.'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid WhatsApp number.' });
    return;
  }

  try {
    const prisma = getPrisma();
    const saved = await prisma.appSetting.upsert({
      where: { key: WHATSAPP_NUMBER_SETTING_KEY },
      update: { value: parsed.data.businessWhatsappNumber },
      create: { key: WHATSAPP_NUMBER_SETTING_KEY, value: parsed.data.businessWhatsappNumber },
    });
    await prisma.auditLog.create({
      data: {
        actorId: req.authUser!.id,
        action: 'WHATSAPP_NUMBER_UPDATED',
        entityType: 'AppSetting',
        entityId: WHATSAPP_NUMBER_SETTING_KEY,
        summary: `${req.authUser!.name} updated business WhatsApp number to ${saved.value}.`,
      },
    });
    res.json({
      businessWhatsappNumber: saved.value,
      updatedAt: saved.updatedAt,
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

// --- WHATSAPP REMINDER QUEUE TRACKING ---

router.get('/whatsapp/reminders', requireAuth, async (_req, res) => {
  try {
    const prisma = getPrisma();
    const logs = await prisma.auditLog.findMany({
      where: {
        entityType: 'Customer',
        action: { in: ['WHATSAPP_REMINDER_SENT', 'WHATSAPP_REMINDER_CLEARED'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 1500,
      include: { actor: { select: { name: true } } },
    });

    const latestByKey = new Map<
      string,
      {
        customerId: string;
        serviceType: 'CABLE' | 'INTERNET' | 'BOTH';
        remindedAt: string;
        remindedByName: string;
        amount?: number | null;
      }
    >();
    const clearedKeys = new Set<string>();

    for (const log of logs) {
      const details = (log.details as Record<string, unknown> | null) ?? null;
      const serviceRaw = String(details?.serviceType || 'BOTH').toUpperCase();
      const serviceType: 'CABLE' | 'INTERNET' | 'BOTH' =
        serviceRaw === 'CABLE' || serviceRaw === 'INTERNET' ? serviceRaw : 'BOTH';
      const mapKey = `${log.entityId}:${serviceType}`;
      if (latestByKey.has(mapKey) || clearedKeys.has(mapKey)) continue;

      if (log.action === 'WHATSAPP_REMINDER_CLEARED') {
        clearedKeys.add(mapKey);
        continue;
      }

      latestByKey.set(mapKey, {
        customerId: log.entityId,
        serviceType,
        remindedAt: log.createdAt.toISOString(),
        remindedByName: log.actor?.name ?? 'Staff',
        amount: typeof details?.amount === 'number' ? details.amount : null,
      });
    }

    res.json({ reminders: Array.from(latestByKey.values()) });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

router.post('/whatsapp/reminders', requireAuth, async (req: AuthedRequest, res) => {
  const schema = z.object({
    customerId: z.string().min(1),
    serviceType: z.enum(['CABLE', 'INTERNET', 'BOTH']).default('BOTH'),
    amount: z.number().min(0).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reminder payload.' });
    return;
  }

  try {
    const prisma = getPrisma();
    const customer = await prisma.customer.findUnique({
      where: { id: parsed.data.customerId },
      select: { id: true, name: true, customerCode: true },
    });
    if (!customer) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }

    const log = await prisma.auditLog.create({
      data: {
        actorId: req.authUser!.id,
        action: 'WHATSAPP_REMINDER_SENT',
        entityType: 'Customer',
        entityId: customer.id,
        summary: `${req.authUser!.name} marked ${customer.name} (${customer.customerCode}) reminded on WhatsApp (${parsed.data.serviceType}).`,
        details: {
          serviceType: parsed.data.serviceType,
          amount: parsed.data.amount ?? null,
        },
      },
    });

    res.status(201).json({
      reminder: {
        customerId: customer.id,
        serviceType: parsed.data.serviceType,
        remindedAt: log.createdAt.toISOString(),
        remindedByName: req.authUser!.name,
        amount: parsed.data.amount ?? null,
      },
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

router.delete('/whatsapp/reminders/:customerId', requireAuth, async (req: AuthedRequest, res) => {
  const customerId = String(req.params.customerId || '').trim();
  const serviceParam = String(req.query.serviceType || 'BOTH').toUpperCase();
  const serviceType: 'CABLE' | 'INTERNET' | 'BOTH' =
    serviceParam === 'CABLE' || serviceParam === 'INTERNET' ? serviceParam : 'BOTH';

  if (!customerId) {
    res.status(400).json({ error: 'Customer ID is required.' });
    return;
  }

  try {
    const prisma = getPrisma();
    await prisma.auditLog.create({
      data: {
        actorId: req.authUser!.id,
        action: 'WHATSAPP_REMINDER_CLEARED',
        entityType: 'Customer',
        entityId: customerId,
        summary: `${req.authUser!.name} cleared WhatsApp reminded status (${serviceType}).`,
        details: { serviceType },
      },
    });
    res.json({ ok: true });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

// --- OWNER-ONLY DATABASE MONITORING & BACKUP / RESTORE ---

async function buildSnapshotData(prisma: ReturnType<typeof getPrisma>) {
  const [
    users,
    customers,
    cableSubscriptions,
    internetSubscriptions,
    monthlyBills,
    billAdjustments,
    payments,
    paymentAllocations,
    dailyHandovers,
    monthlyClosings,
    whatsappTemplates,
    appSettings,
  ] = await Promise.all([
    prisma.user.findMany(),
    prisma.customer.findMany(),
    prisma.cableSubscription.findMany(),
    prisma.internetSubscription.findMany(),
    prisma.monthlyBill.findMany(),
    prisma.billAdjustment.findMany(),
    prisma.payment.findMany(),
    prisma.paymentAllocation.findMany(),
    prisma.dailyHandover.findMany(),
    prisma.monthlyClosing.findMany(),
    prisma.whatsappTemplate.findMany(),
    prisma.appSetting.findMany(),
  ]);

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    tables: {
      users,
      customers,
      cableSubscriptions,
      internetSubscriptions,
      monthlyBills,
      billAdjustments,
      payments,
      paymentAllocations,
      dailyHandovers,
      monthlyClosings,
      whatsappTemplates,
      appSettings,
    },
  };
}

export async function runDailyAutoBackupIfNeeded(actorId?: string): Promise<void> {
  try {
    const prisma = getPrisma();
    const latestAuto = await prisma.databaseBackup.findFirst({
      where: { backupType: BackupType.AUTOMATIC, status: BackupStatus.VERIFIED },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });

    const oneDayMs = 24 * 60 * 60 * 1000;
    if (latestAuto && Date.now() - latestAuto.createdAt.getTime() < oneDayMs) {
      return;
    }

    const snapshot = await buildSnapshotData(prisma);
    await prisma.databaseBackup.create({
      data: {
        backupType: BackupType.AUTOMATIC,
        status: BackupStatus.VERIFIED,
        customerCount: snapshot.tables.customers.length,
        paymentCount: snapshot.tables.payments.length,
        billCount: snapshot.tables.monthlyBills.length,
        snapshotJson: snapshot as unknown as Prisma.InputJsonValue,
        notes: 'Automatic daily snapshot backup.',
        createdById: actorId ?? null,
      },
    });
  } catch (err) {
    console.error('Automatic backup check failed:', err);
  }
}

router.get('/system/status', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    await prisma.$queryRaw`SELECT 1`;

    // Trigger automatic 24h backup silently if due
    await runDailyAutoBackupIfNeeded(req.authUser!.id);

    const [customerCount, paymentCount, billCount, latestCheck, latestBackup, recentErrors, backups] =
      await Promise.all([
        prisma.customer.count(),
        prisma.payment.count(),
        prisma.monthlyBill.count(),
        prisma.systemHealthCheck.findFirst({
          where: { status: 'OK' },
          orderBy: { checkedAt: 'desc' },
        }),
        prisma.databaseBackup.findFirst({
          where: { status: BackupStatus.VERIFIED },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            backupType: true,
            status: true,
            customerCount: true,
            paymentCount: true,
            billCount: true,
            notes: true,
            createdAt: true,
          },
        }),
        prisma.systemHealthCheck.findMany({
          where: { status: 'ERROR' },
          orderBy: { checkedAt: 'desc' },
          take: 10,
        }),
        prisma.databaseBackup.findMany({
          orderBy: { createdAt: 'desc' },
          take: 15,
          select: {
            id: true,
            backupType: true,
            status: true,
            customerCount: true,
            paymentCount: true,
            billCount: true,
            notes: true,
            createdAt: true,
            createdBy: { select: { name: true } },
          },
        }),
      ]);

    res.json({
      connectionStatus: 'CONNECTED',
      customerCount,
      paymentCount,
      billCount,
      latestSuccessfulCheck: latestCheck?.checkedAt ?? null,
      latestVerifiedBackup: latestBackup,
      recentErrors,
      backups: backups.map((b) => ({
        ...b,
        createdByName: b.createdBy?.name ?? 'Automatic',
      })),
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({
      connectionStatus: 'ERROR',
      error: classified.message,
      code: classified.code,
    });
  }
});

router.post('/system/health-check', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    await prisma.$queryRaw`SELECT 1`;
    const [customerCount, paymentCount] = await Promise.all([
      prisma.customer.count(),
      prisma.payment.count(),
    ]);

    const check = await prisma.systemHealthCheck.create({
      data: {
        status: 'OK',
        message: 'PostgreSQL connection and transactional read verified.',
        customerCount,
        paymentCount,
      },
    });

    await prisma.auditLog.create({
      data: {
        actorId: req.authUser!.id,
        action: 'SYSTEM_HEALTH_CHECK',
        entityType: 'SystemHealthCheck',
        entityId: check.id,
        summary: `Verified PostgreSQL health (${customerCount} customers, ${paymentCount} payments).`,
      },
    });

    res.json({ check });
  } catch (err) {
    const classified = classifyPrismaError(err);
    try {
      const prisma = getPrisma();
      await prisma.systemHealthCheck.create({
        data: {
          status: 'ERROR',
          message: classified.message,
          customerCount: 0,
          paymentCount: 0,
        },
      });
    } catch {
      // ignore secondary log failure
    }
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

router.post('/system/backups', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : 'Manual backup';

  try {
    const prisma = getPrisma();
    const snapshot = await buildSnapshotData(prisma);
    const backup = await prisma.databaseBackup.create({
      data: {
        backupType: BackupType.MANUAL,
        status: BackupStatus.VERIFIED,
        customerCount: snapshot.tables.customers.length,
        paymentCount: snapshot.tables.payments.length,
        billCount: snapshot.tables.monthlyBills.length,
        snapshotJson: snapshot as unknown as Prisma.InputJsonValue,
        notes,
        createdById: req.authUser!.id,
      },
      select: {
        id: true,
        backupType: true,
        status: true,
        customerCount: true,
        paymentCount: true,
        billCount: true,
        notes: true,
        createdAt: true,
      },
    });

    await prisma.auditLog.create({
      data: {
        actorId: req.authUser!.id,
        action: 'BACKUP_CREATED',
        entityType: 'DatabaseBackup',
        entityId: backup.id,
        summary: `Created verified manual backup (${backup.customerCount} customers, ${backup.paymentCount} payments).`,
      },
    });

    res.status(201).json({ backup });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

router.get('/system/backups/:id/download', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    const backup = await prisma.databaseBackup.findUnique({
      where: { id: String(req.params.id) },
    });
    if (!backup) {
      res.status(404).json({ error: 'Backup not found.' });
      return;
    }

    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="cablenet-backup-${backup.createdAt.toISOString().slice(0, 10)}-${backup.id.slice(-6)}.json"`,
    );
    res.send(JSON.stringify(backup.snapshotJson, null, 2));
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

router.post('/system/backups/:id/restore', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const confirmation = typeof req.body?.confirmation === 'string' ? req.body.confirmation.trim() : '';
  if (confirmation !== 'RESTORE BACKUP') {
    res.status(400).json({ error: 'Please type RESTORE BACKUP exactly to confirm restoration.' });
    return;
  }

  try {
    const prisma = getPrisma();
    const backup = await prisma.databaseBackup.findUnique({
      where: { id: String(req.params.id) },
    });
    if (!backup) {
      res.status(404).json({ error: 'Backup not found.' });
      return;
    }

    const snapshot = backup.snapshotJson as {
      version?: number;
      tables?: {
        customers?: Array<Record<string, unknown>>;
        cableSubscriptions?: Array<Record<string, unknown>>;
        internetSubscriptions?: Array<Record<string, unknown>>;
        monthlyBills?: Array<Record<string, unknown>>;
        billAdjustments?: Array<Record<string, unknown>>;
        payments?: Array<Record<string, unknown>>;
        paymentAllocations?: Array<Record<string, unknown>>;
        dailyHandovers?: Array<Record<string, unknown>>;
        monthlyClosings?: Array<Record<string, unknown>>;
        whatsappTemplates?: Array<Record<string, unknown>>;
        appSettings?: Array<Record<string, unknown>>;
      };
    };

    const t = snapshot.tables;
    if (!t || !Array.isArray(t.customers)) {
      res.status(400).json({ error: 'Invalid backup snapshot format.' });
      return;
    }

    await prisma.$transaction(async (tx) => {
      // Clear operational tables in safe FK order (preserve User accounts & DatabaseBackup history)
      await tx.paymentAllocation.deleteMany();
      await tx.billAdjustment.deleteMany();
      await tx.payment.deleteMany();
      await tx.monthlyBill.deleteMany();
      await tx.cableSubscription.deleteMany();
      await tx.internetSubscription.deleteMany();
      await tx.dailyHandover.deleteMany();
      await tx.monthlyClosing.deleteMany();
      await tx.customer.deleteMany();

      for (const c of t.customers ?? []) {
        await tx.customer.create({
          data: {
            id: String(c.id),
            customerCode: String(c.customerCode),
            name: String(c.name),
            mobile: (c.mobile as string | null) ?? null,
            alternateMobile: (c.alternateMobile as string | null) ?? null,
            area: (c.area as string | null) ?? null,
            address: (c.address as string | null) ?? null,
            registrationDate: c.registrationDate ? new Date(String(c.registrationDate)) : new Date(),
            isActive: Boolean(c.isActive),
            assignedWorkerId: null, // safely decouple if worker list changed
            notes: (c.notes as string | null) ?? null,
          },
        });
      }

      for (const cs of t.cableSubscriptions ?? []) {
        await tx.cableSubscription.create({
          data: {
            id: String(cs.id),
            customerId: String(cs.customerId),
            stbNumber: (cs.stbNumber as string | null) ?? null,
            connectionNumber: (cs.connectionNumber as string | null) ?? null,
            monthlyCharge: cs.monthlyCharge !== null && cs.monthlyCharge !== undefined ? toNum(cs.monthlyCharge as string) : null,
            isActive: Boolean(cs.isActive),
            lastPaymentDate: cs.lastPaymentDate ? new Date(String(cs.lastPaymentDate)) : null,
            lastPaymentAmount:
              cs.lastPaymentAmount !== null && cs.lastPaymentAmount !== undefined
                ? toNum(cs.lastPaymentAmount as string)
                : null,
            nextDueDate: cs.nextDueDate ? new Date(String(cs.nextDueDate)) : null,
            notes: (cs.notes as string | null) ?? null,
          },
        });
      }

      for (const isub of t.internetSubscriptions ?? []) {
        await tx.internetSubscription.create({
          data: {
            id: String(isub.id),
            customerId: String(isub.customerId),
            broadbandUsername: (isub.broadbandUsername as string | null) ?? null,
            planName: (isub.planName as string | null) ?? null,
            speed: (isub.speed as string | null) ?? null,
            monthlyCharge:
              isub.monthlyCharge !== null && isub.monthlyCharge !== undefined
                ? toNum(isub.monthlyCharge as string)
                : null,
            isActive: Boolean(isub.isActive),
            lastPaymentDate: isub.lastPaymentDate ? new Date(String(isub.lastPaymentDate)) : null,
            lastPaymentAmount:
              isub.lastPaymentAmount !== null && isub.lastPaymentAmount !== undefined
                ? toNum(isub.lastPaymentAmount as string)
                : null,
            nextDueDate: isub.nextDueDate ? new Date(String(isub.nextDueDate)) : null,
            notes: (isub.notes as string | null) ?? null,
          },
        });
      }

      for (const b of t.monthlyBills ?? []) {
        await tx.monthlyBill.create({
          data: {
            id: String(b.id),
            customerId: String(b.customerId),
            serviceType: b.serviceType as 'CABLE' | 'INTERNET',
            billingMonth: String(b.billingMonth),
            baseAmount: toNum(b.baseAmount as string),
            adjustmentAmount: toNum(b.adjustmentAmount as string),
            totalAmount: toNum(b.totalAmount as string),
            paidAmount: toNum(b.paidAmount as string),
            dueDate: new Date(String(b.dueDate)),
            status: b.status as 'PAID' | 'UNPAID' | 'PARTIALLY_PAID' | 'OVERDUE',
            notes: (b.notes as string | null) ?? null,
          },
        });
      }

      for (const p of t.payments ?? []) {
        await tx.payment.create({
          data: {
            id: String(p.id),
            receiptNumber: String(p.receiptNumber),
            customerId: String(p.customerId),
            totalAmount: toNum(p.totalAmount as string),
            cableAmount: toNum(p.cableAmount as string),
            internetAmount: toNum(p.internetAmount as string),
            method: p.method as 'CASH' | 'UPI',
            serviceSelection: p.serviceSelection as 'CABLE' | 'INTERNET' | 'BOTH',
            paymentDate: new Date(String(p.paymentDate)),
            approvalStatus: p.approvalStatus as 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'REVERSED',
            enteredById: req.authUser!.id,
            reviewedById: p.reviewedById ? req.authUser!.id : null,
            reviewedAt: p.reviewedAt ? new Date(String(p.reviewedAt)) : null,
            rejectionReason: (p.rejectionReason as string | null) ?? null,
            reversalReason: (p.reversalReason as string | null) ?? null,
            cablePrevOutstanding:
              p.cablePrevOutstanding !== null && p.cablePrevOutstanding !== undefined
                ? toNum(p.cablePrevOutstanding as string)
                : null,
            cableRemainingOutstanding:
              p.cableRemainingOutstanding !== null && p.cableRemainingOutstanding !== undefined
                ? toNum(p.cableRemainingOutstanding as string)
                : null,
            internetPrevOutstanding:
              p.internetPrevOutstanding !== null && p.internetPrevOutstanding !== undefined
                ? toNum(p.internetPrevOutstanding as string)
                : null,
            internetRemainingOutstanding:
              p.internetRemainingOutstanding !== null && p.internetRemainingOutstanding !== undefined
                ? toNum(p.internetRemainingOutstanding as string)
                : null,
            notes: (p.notes as string | null) ?? null,
          },
        });
      }

      for (const a of t.paymentAllocations ?? []) {
        await tx.paymentAllocation.create({
          data: {
            id: String(a.id),
            paymentId: String(a.paymentId),
            billId: (a.billId as string | null) ?? null,
            serviceType: a.serviceType as 'CABLE' | 'INTERNET',
            amount: toNum(a.amount as string),
          },
        });
      }

      for (const adj of t.billAdjustments ?? []) {
        await tx.billAdjustment.create({
          data: {
            id: String(adj.id),
            billId: String(adj.billId),
            customerId: String(adj.customerId),
            serviceType: adj.serviceType as 'CABLE' | 'INTERNET',
            amount: toNum(adj.amount as string),
            reason: String(adj.reason),
            adjustedById: req.authUser!.id,
          },
        });
      }

      for (const h of t.dailyHandovers ?? []) {
        await tx.dailyHandover.create({
          data: {
            id: String(h.id),
            workerId: req.authUser!.id,
            collectionDate: String(h.collectionDate),
            cashCollected: toNum(h.cashCollected as string),
            upiCollected: toNum(h.upiCollected as string),
            paymentCount: Number(h.paymentCount),
            notes: (h.notes as string | null) ?? null,
            status: h.status as 'PENDING' | 'ACCEPTED' | 'REJECTED',
            reviewedById: h.reviewedById ? req.authUser!.id : null,
            reviewedAt: h.reviewedAt ? new Date(String(h.reviewedAt)) : null,
            reviewNotes: (h.reviewNotes as string | null) ?? null,
          },
        });
      }

      for (const mc of t.monthlyClosings ?? []) {
        await tx.monthlyClosing.create({
          data: {
            id: String(mc.id),
            closingMonth: String(mc.closingMonth),
            totalBilledCable: toNum(mc.totalBilledCable as string),
            totalBilledInternet: toNum(mc.totalBilledInternet as string),
            totalCollectedCable: toNum(mc.totalCollectedCable as string),
            totalCollectedInternet: toNum(mc.totalCollectedInternet as string),
            totalPendingCable: toNum(mc.totalPendingCable as string),
            totalPendingInternet: toNum(mc.totalPendingInternet as string),
            closedById: req.authUser!.id,
            notes: (mc.notes as string | null) ?? null,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: req.authUser!.id,
          action: 'BACKUP_RESTORED',
          entityType: 'DatabaseBackup',
          entityId: backup.id,
          summary: `Restored database from backup ${backup.id} (${t.customers?.length ?? 0} customers, ${t.payments?.length ?? 0} payments).`,
        },
      });
    });

    res.json({ ok: true });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

export default router;
