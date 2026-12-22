import { execFile } from 'child_process';
import path from 'path';
import { promisify } from 'util';
import { Router } from 'express';
import { z } from 'zod';
import { UserRole } from '@prisma/client';
import {
  clearSessionCookie,
  createUserSession,
  hashPassword,
  hashSessionToken,
  requireAuth,
  requireOwner,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  verifyCsrfForMutation,
  verifyPassword,
  type AuthedRequest,
} from '../auth.ts';
import {
  classifyPrismaError,
  ensureAdditiveSchema,
  getPrisma,
  isDatabaseConfigured,
  isSchemaInitialized,
} from '../prisma.ts';

const execFileAsync = promisify(execFile);
const router = Router();

const DEFAULT_TEMPLATES = [
  {
    key: 'PAYMENT_REMINDER',
    title: 'Payment Reminder',
    body: 'Hello {name} ({code}), this is a friendly reminder from Cablenet Manager regarding your {service} subscription. Your current pending amount is ₹{pending}. Please make the payment at your earliest convenience. Thank you!',
  },
  {
    key: 'PAYMENT_CONFIRMATION',
    title: 'Payment Confirmation',
    body: 'Hello {name} ({code}), we have received your payment of ₹{amount} on {date} (Receipt: {receipt}). Your remaining pending balance is ₹{pending}. Thank you for choosing Cablenet!',
  },
  {
    key: 'OVERDUE_PAYMENT',
    title: 'Overdue Payment',
    body: 'Hello {name} ({code}), your {service} payment of ₹{pending} is overdue since {dueDate}. Kindly clear the dues to avoid service interruption. Contact 8907358175 for assistance.',
  },
  {
    key: 'DUE_WITHIN_3_DAYS',
    title: 'Due Within 3 Days',
    body: 'Hello {name} ({code}), your {service} renewal payment of ₹{monthlyCharge} is due on {dueDate}. Total pending balance: ₹{pending}. Thank you!',
  },
];

router.get('/status', async (req, res) => {
  if (!isDatabaseConfigured()) {
    res.json({
      dbReady: false,
      dbCode: 'NOT_CONFIGURED',
      dbMessage: 'DATABASE_URL is not configured in AI Studio Secrets.',
      hasOwner: false,
      user: null,
    });
    return;
  }

  try {
    const prisma = getPrisma();
    const initialized = await isSchemaInitialized(prisma);
    if (!initialized) {
      res.json({
        dbReady: false,
        dbCode: 'MIGRATION_REQUIRED',
        dbMessage:
          'Neon PostgreSQL is connected, and tables are ready to be initialized with the safe initial migration.',
        hasOwner: false,
        user: null,
      });
      return;
    }

    await ensureAdditiveSchema(prisma);

    const ownerCount = await prisma.user.count({
      where: { role: UserRole.OWNER },
    });

    let currentUser = null;
    const rawToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    if (rawToken) {
      const tokenHash = hashSessionToken(rawToken);
      const session = await prisma.session.findUnique({
        where: { tokenHash },
        include: { user: true },
      });
      if (session && session.expiresAt >= new Date() && session.user.isActive) {
        currentUser = {
          id: session.user.id,
          username: session.user.username,
          name: session.user.name,
          role: session.user.role,
          phone: session.user.phone,
        };
      }
    }

    res.json({
      dbReady: true,
      dbCode: 'CONNECTED',
      dbMessage: 'Connected to PostgreSQL.',
      hasOwner: ownerCount > 0,
      user: currentUser,
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.json({
      dbReady: false,
      dbCode: classified.code,
      dbMessage: classified.message,
      hasOwner: false,
      user: null,
    });
  }
});

router.post('/migrate', async (req, res) => {
  if (!verifyCsrfForMutation(req, res)) return;

  if (!isDatabaseConfigured()) {
    res.status(503).json({
      error: 'DATABASE_URL is not configured in AI Studio Secrets.',
    });
    return;
  }

  try {
    const prisma = getPrisma();
    const alreadyInitialized = await isSchemaInitialized(prisma);
    if (alreadyInitialized) {
      res.json({ ok: true, alreadyInitialized: true });
      return;
    }

    const prismaBin = path.resolve(process.cwd(), 'node_modules/.bin/prisma');
    await execFileAsync(prismaBin, ['migrate', 'deploy'], {
      cwd: process.cwd(),
      timeout: 60000,
      env: process.env,
    });

    const verified = await isSchemaInitialized(prisma);
    if (!verified) {
      res.status(500).json({ error: 'Migration completed, but schema verification failed.' });
      return;
    }

    res.json({ ok: true });
  } catch (err) {
    const classified = classifyPrismaError(err);
    const anyErr = err as { stderr?: string; message?: string };
    const detail = anyErr?.stderr || anyErr?.message || classified.message;
    console.error('Safe migration failed:', detail);
    res.status(500).json({
      error:
        'Database migration failed. Please check that both DATABASE_URL and DIRECT_URL are valid Neon connection strings.',
    });
  }
});

const setupOwnerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters'),
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(40)
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Username can only contain letters, numbers, dots, underscores, or hyphens'),
  phone: z.string().trim().max(20).optional(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

router.post('/setup-owner', async (req, res) => {
  if (!verifyCsrfForMutation(req, res)) return;

  const parsed = setupOwnerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid input.' });
    return;
  }

  try {
    const prisma = getPrisma();
    const result = await prisma.$transaction(async (tx) => {
      const existingOwner = await tx.user.count({ where: { role: UserRole.OWNER } });
      if (existingOwner > 0) {
        return { alreadyClaimed: true as const };
      }

      const owner = await tx.user.create({
        data: {
          username: parsed.data.username.toLowerCase(),
          name: parsed.data.name,
          role: UserRole.OWNER,
          phone: parsed.data.phone || null,
          passwordHash: hashPassword(parsed.data.password),
          isActive: true,
        },
      });

      for (const tpl of DEFAULT_TEMPLATES) {
        await tx.whatsappTemplate.upsert({
          where: { key: tpl.key },
          update: {},
          create: tpl,
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: owner.id,
          action: 'OWNER_ACCOUNT_INITIALIZED',
          entityType: 'User',
          entityId: owner.id,
          summary: `Owner account "${owner.username}" created during initial setup.`,
        },
      });

      return { alreadyClaimed: false as const, owner };
    });

    if (result.alreadyClaimed) {
      res.status(403).json({ error: 'Owner account is already initialized. Please sign in.' });
      return;
    }

    const { rawToken, expiresAt } = await createUserSession(result.owner.id);
    setSessionCookie(req, res, rawToken, expiresAt);

    res.status(201).json({
      user: {
        id: result.owner.id,
        username: result.owner.username,
        name: result.owner.name,
        role: result.owner.role,
        phone: result.owner.phone,
      },
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const loginSchema = z.object({
  username: z.string().trim().min(1, 'Username is required'),
  password: z.string().min(1, 'Password is required'),
});

router.post('/login', async (req, res) => {
  if (!verifyCsrfForMutation(req, res)) return;

  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credentials.' });
    return;
  }

  try {
    const prisma = getPrisma();
    const user = await prisma.user.findUnique({
      where: { username: parsed.data.username.toLowerCase() },
    });

    if (!user || !user.isActive || !verifyPassword(parsed.data.password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    const { rawToken, expiresAt } = await createUserSession(user.id);
    setSessionCookie(req, res, rawToken, expiresAt);

    await prisma.auditLog.create({
      data: {
        actorId: user.id,
        action: 'USER_LOGIN',
        entityType: 'User',
        entityId: user.id,
        summary: `${user.role} "${user.username}" signed in.`,
      },
    });

    res.json({
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
        phone: user.phone,
      },
    });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

router.post('/logout', async (req, res) => {
  if (!verifyCsrfForMutation(req, res)) return;

  try {
    const rawToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    if (rawToken && isDatabaseConfigured()) {
      const prisma = getPrisma();
      const tokenHash = hashSessionToken(rawToken);
      await prisma.session.deleteMany({ where: { tokenHash } }).catch(() => undefined);
    }
  } finally {
    clearSessionCookie(req, res);
  }
  res.json({ ok: true });
});

router.get('/users', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const prisma = getPrisma();
    if (req.authUser!.role === UserRole.OWNER) {
      const users = await prisma.user.findMany({
        orderBy: [{ role: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          username: true,
          name: true,
          role: true,
          phone: true,
          isActive: true,
          createdAt: true,
        },
      });
      res.json({ users });
      return;
    }

    const workers = await prisma.user.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        username: true,
        name: true,
        role: true,
        phone: true,
        isActive: true,
      },
    });
    res.json({ users: workers });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const createUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3)
    .max(40)
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Username can only contain letters, numbers, dots, underscores, or hyphens'),
  name: z.string().trim().min(2),
  role: z.enum(['OWNER', 'WORKER']),
  phone: z.string().trim().max(20).optional().nullable(),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

router.post('/users', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user data.' });
    return;
  }

  try {
    const prisma = getPrisma();
    const user = await prisma.user.create({
      data: {
        username: parsed.data.username.toLowerCase(),
        name: parsed.data.name,
        role: parsed.data.role as UserRole,
        phone: parsed.data.phone || null,
        passwordHash: hashPassword(parsed.data.password),
        isActive: true,
      },
      select: {
        id: true,
        username: true,
        name: true,
        role: true,
        phone: true,
        isActive: true,
        createdAt: true,
      },
    });

    await prisma.auditLog.create({
      data: {
        actorId: req.authUser!.id,
        action: 'USER_CREATED',
        entityType: 'User',
        entityId: user.id,
        summary: `Created ${user.role} account "${user.username}" (${user.name}).`,
      },
    });

    res.status(201).json({ user });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

const updateUserSchema = z.object({
  name: z.string().trim().min(2).optional(),
  phone: z.string().trim().max(20).nullable().optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(6).optional(),
});

router.patch('/users/:id', requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update data.' });
    return;
  }

  const targetId = String(req.params.id);

  try {
    const prisma = getPrisma();
    const data: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) data.name = parsed.data.name;
    if (parsed.data.phone !== undefined) data.phone = parsed.data.phone || null;
    if (parsed.data.isActive !== undefined) {
      if (targetId === req.authUser!.id && !parsed.data.isActive) {
        res.status(400).json({ error: 'You cannot deactivate your own owner account.' });
        return;
      }
      data.isActive = parsed.data.isActive;
    }
    if (parsed.data.password) {
      data.passwordHash = hashPassword(parsed.data.password);
    }

    const updated = await prisma.user.update({
      where: { id: targetId },
      data,
      select: {
        id: true,
        username: true,
        name: true,
        role: true,
        phone: true,
        isActive: true,
        createdAt: true,
      },
    });

    await prisma.auditLog.create({
      data: {
        actorId: req.authUser!.id,
        action: 'USER_UPDATED',
        entityType: 'User',
        entityId: updated.id,
        summary: `Updated account "${updated.username}".`,
      },
    });

    res.json({ user: updated });
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

export default router;
