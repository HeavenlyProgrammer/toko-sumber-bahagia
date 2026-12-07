import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { db, withTransaction, type DbClient } from './db';
import { DomainError } from './errors';
import { can, type Permission, type Role } from '../shared/rbac';

export interface SessionUser {
  id: number;
  name: string;
  email: string;
  role: Role;
  avatarUrl: string | null;
}

export interface AuthedRequest extends Request {
  user?: SessionUser;
  sessionToken?: string;
}

const SESSION_DURATION_MS = 12 * 60 * 60 * 1000; // 12 hours
const LOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const MAX_FAILED_ATTEMPTS = 5;

export function hashSecret(raw: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(raw, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(raw: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(raw, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function needsInitialSetup(): Promise<boolean> {
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
    return false;
  }
  const owner = await db.queryOne<{ id: number; password_hash: string | null }>(
    `SELECT id, password_hash FROM users WHERE role = 'OWNER' AND active = 1 ORDER BY id ASC LIMIT 1`,
  );
  if (!owner) return true;
  return !owner.password_hash;
}

export async function claimInitialOwnerPassword(
  password: string,
  supervisorPin: string,
): Promise<SessionUser> {
  if (!(await needsInitialSetup())) {
    throw new DomainError('CONFLICT', 'Akun Owner sudah diaktifkan sebelumnya.');
  }
  const owner = await db.queryOne<{
    id: number;
    name: string;
    email: string;
    role: Role;
    avatar_url: string | null;
  }>(
    `SELECT id, name, email, role, avatar_url FROM users WHERE role = 'OWNER' AND active = 1 ORDER BY id ASC LIMIT 1`,
  );
  if (!owner) {
    throw new DomainError('NOT_FOUND', 'Data Owner tidak ditemukan.');
  }
  const pwHash = hashSecret(password);
  const pinHash = hashSecret(supervisorPin);

  await withTransaction(async (tx) => {
    await tx.execute(
      `UPDATE users SET password_hash = $1, supervisor_pin_hash = $2, failed_attempts = 0, locked_until = NULL WHERE id = $3`,
      [pwHash, pinHash, owner.id],
    );
  });

  return {
    id: owner.id,
    name: owner.name,
    email: owner.email,
    role: owner.role,
    avatarUrl: owner.avatar_url,
  };
}

export async function authenticateUser(email: string, password: string): Promise<SessionUser> {
  const normalizedEmail = email.trim().toLowerCase();
  const row = await db.queryOne<{
    id: number;
    name: string;
    email: string;
    role: Role;
    password_hash: string | null;
    avatar_url: string | null;
    active: number;
    failed_attempts: number;
    locked_until: string | null;
  }>(
    `SELECT id, name, email, role, password_hash, avatar_url, active, failed_attempts, locked_until FROM users WHERE LOWER(email) = $1`,
    [normalizedEmail],
  );

  if (!row || !row.active) {
    throw new DomainError('UNAUTHORIZED', 'Email atau kata sandi salah.');
  }

  const now = Date.now();
  if (row.locked_until && new Date(row.locked_until).getTime() > now) {
    const minsLeft = Math.ceil((new Date(row.locked_until).getTime() - now) / 60000);
    throw new DomainError(
      'LOCKED',
      `Akun terkunci sementara karena terlalu banyak percobaan gagal. Coba lagi dalam ${minsLeft} menit.`,
    );
  }

  // Check ADMIN_PASSCODE override for OWNER if configured
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  const validViaEnv = Boolean(envPasscode && row.role === 'OWNER' && password === envPasscode);
  const validViaHash = verifySecret(password, row.password_hash);

  if (!validViaEnv && !validViaHash) {
    const nextAttempts = (row.failed_attempts ?? 0) + 1;
    if (nextAttempts >= MAX_FAILED_ATTEMPTS) {
      const lockUntil = new Date(now + LOCK_DURATION_MS).toISOString();
      await db.execute(
        `UPDATE users SET failed_attempts = $1, locked_until = $2 WHERE id = $3`,
        [nextAttempts, lockUntil, row.id],
      );
      throw new DomainError(
        'LOCKED',
        'Akun terkunci otomatis 15 menit setelah 5 kali percobaan gagal.',
      );
    } else {
      await db.execute(`UPDATE users SET failed_attempts = $1 WHERE id = $2`, [nextAttempts, row.id]);
      throw new DomainError(
        'UNAUTHORIZED',
        `Email atau kata sandi salah (${nextAttempts}/${MAX_FAILED_ATTEMPTS}).`,
      );
    }
  }

  await db.execute(`UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = $1`, [row.id]);

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    avatarUrl: row.avatar_url,
  };
}

export async function createSession(userId: number): Promise<{ rawToken: string; expiresAt: string }> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DURATION_MS).toISOString();
  const rawToken = crypto.randomBytes(32).toString('base64url');
  await db.execute(`DELETE FROM sessions WHERE expires_at < $1`, [now.toISOString()]);
  await db.execute(
    `INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES ($1, $2, $3, $4)`,
    [hashToken(rawToken), userId, expiresAt, now.toISOString()],
  );
  return { rawToken, expiresAt };
}

export async function getSessionUser(rawToken: string | undefined): Promise<SessionUser | null> {
  if (!rawToken) return null;
  const row = await db.queryOne<{
    id: number;
    name: string;
    email: string;
    role: Role;
    avatar_url: string | null;
  }>(
    `
      SELECT u.id, u.name, u.email, u.role, u.avatar_url
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > $2 AND u.active = 1
    `,
    [hashToken(rawToken), new Date().toISOString()],
  );

  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    avatarUrl: row.avatar_url,
  };
}

export async function revokeSession(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  await db.execute(`DELETE FROM sessions WHERE token_hash = $1`, [hashToken(rawToken)]);
}

// shortcut: counters live in this process only, fine for one server, move to the DB if scaled out.
const pinFails = new Map<number, { count: number; lockedUntil: number }>();

export async function verifySupervisorPin(
  pin: string,
  byUserId: number,
  client: DbClient = db,
): Promise<SessionUser | null> {
  const now = Date.now();
  const rec = pinFails.get(byUserId);
  if (rec && rec.lockedUntil > now) {
    throw new DomainError('LOCKED', 'Terlalu banyak PIN salah. Coba lagi dalam 15 menit.');
  }

  const supervisors = await client.query<{
    id: number;
    name: string;
    email: string;
    role: Role;
    avatar_url: string | null;
    supervisor_pin_hash: string;
  }>(
    `SELECT id, name, email, role, avatar_url, supervisor_pin_hash FROM users WHERE role IN ('OWNER', 'ADMIN') AND active = 1 AND supervisor_pin_hash IS NOT NULL`,
  );

  for (const sup of supervisors) {
    if (verifySecret(pin, sup.supervisor_pin_hash)) {
      pinFails.delete(byUserId);
      return {
        id: sup.id,
        name: sup.name,
        email: sup.email,
        role: sup.role,
        avatarUrl: sup.avatar_url,
      };
    }
  }
  const count = (rec && rec.lockedUntil === 0 ? rec.count : 0) + 1;
  pinFails.set(byUserId, {
    count,
    lockedUntil: count >= MAX_FAILED_ATTEMPTS ? now + LOCK_DURATION_MS : 0,
  });
  return null;
}

export function extractTokenFromRequest(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieToken = req.cookies?.sb_session;
  if (typeof cookieToken === 'string' && cookieToken.length > 0) {
    return cookieToken;
  }
  return undefined;
}

export function requireAuth(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const token = extractTokenFromRequest(req);
  getSessionUser(token)
    .then((user) => {
      if (!user) {
        next(
          new DomainError('UNAUTHORIZED', 'Sesi tidak valid atau telah berakhir. Silakan masuk kembali.'),
        );
        return;
      }
      req.user = user;
      req.sessionToken = token;
      next();
    })
    .catch(next);
}

export function requirePermission(permission: Permission) {
  return (req: AuthedRequest, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new DomainError('UNAUTHORIZED', 'Silakan masuk terlebih dahulu.'));
      return;
    }
    if (!can(req.user.role, permission)) {
      next(new DomainError('FORBIDDEN', 'Anda tidak memiliki izin untuk melakukan tindakan ini.'));
      return;
    }
    next();
  };
}
