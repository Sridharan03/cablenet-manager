import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { UserRole } from '@prisma/client';
import { getPrisma, classifyPrismaError } from './prisma.ts';

const COOKIE_NAME = 'cablenet_session';
const SESSION_TTL_DAYS = 14;

let ephemeralSecret: string | null = null;

function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (!ephemeralSecret) {
    ephemeralSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralSecret;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(rawToken).digest('hex');
}

function isHttpsRequest(req: Request): boolean {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') {
    return true;
  }
  return req.secure;
}

export function setSessionCookie(req: Request, res: Response, rawToken: string, expiresAt: Date): void {
  const https = isHttpsRequest(req);
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'HttpOnly',
    'Path=/',
    `Expires=${expiresAt.toUTCString()}`,
  ];

  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }

  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  const parts = [
    `${COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];

  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }

  res.setHeader('Set-Cookie', parts.join('; '));
}

export async function createUserSession(userId: string): Promise<{ rawToken: string; expiresAt: Date }> {
  const prisma = getPrisma();
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  await prisma.session.create({
    data: {
      tokenHash,
      userId,
      expiresAt,
    },
  });

  return { rawToken, expiresAt };
}

export interface AuthenticatedUser {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  phone: string | null;
}

export interface AuthedRequest extends Request {
  authUser?: AuthenticatedUser;
}

export function verifyCsrfForMutation(req: Request, res: Response): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }

  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  const requestedWith = req.headers['x-requested-with'];

  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
        return true;
      }
    } catch {
      // fall through
    }
  }

  if (requestedWith === 'XMLHttpRequest') {
    return true;
  }

  res.status(403).json({ error: 'CSRF validation failed for state-changing request.' });
  return false;
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  if (!verifyCsrfForMutation(req, res)) {
    return;
  }

  try {
    const rawToken = req.cookies?.[COOKIE_NAME] as string | undefined;
    if (!rawToken) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const prisma = getPrisma();
    const tokenHash = hashSessionToken(rawToken);

    const session = await prisma.session.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!session || session.expiresAt < new Date() || !session.user.isActive) {
      if (session) {
        await prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
      }
      clearSessionCookie(req, res);
      res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
      return;
    }

    req.authUser = {
      id: session.user.id,
      username: session.user.username,
      name: session.user.name,
      role: session.user.role,
      phone: session.user.phone,
    };

    next();
  } catch (err) {
    const classified = classifyPrismaError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
}

export function requireOwner(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.authUser.role !== UserRole.OWNER) {
    res.status(403).json({ error: 'Owner permissions required for this action.' });
    return;
  }
  next();
}

export const SESSION_COOKIE_NAME = COOKIE_NAME;
