import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db, verifyPassword } from './db.ts';
import type { AuthUser, UserPermissions, UserRole } from '../src/types/hms.ts';

function resolveSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (process.env.NODE_ENV === 'production' || process.argv.includes('--prod')) {
    console.warn(
      '[Aurelia HMS] AVISO: SESSION_SECRET não definida (ou < 16 caracteres). As sessões serão invalidadas ao reiniciar; defina SESSION_SECRET no ambiente.',
    );
  }
  return crypto.randomBytes(32).toString('hex');
}

const TOKEN_SECRET = resolveSessionSecret();
const TOKEN_TTL_MS = 1000 * 60 * 60 * 12; // 12h session
export const SESSION_COOKIE_NAME = 'aurelia_session';

function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  return typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https';
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
    maxAge: TOKEN_TTL_MS,
  });
}

export function clearSessionCookie(req: Request, res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
  });
}

export interface AuthRequest extends Request {
  authUser?: AuthUser;
}

export function asyncHandler(
  fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void> | void,
) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

interface TokenPayload {
  uid: number;
  exp: number;
  nonce: string;
}

export function signAuthToken(userId: number): string {
  const payload: TokenPayload = {
    uid: userId,
    exp: Date.now() + TOKEN_TTL_MS,
    nonce: crypto.randomBytes(8).toString('hex'),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyAuthToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', TOKEN_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!decoded || typeof decoded.uid !== 'number' || typeof decoded.exp !== 'number') {
      return null;
    }
    if (decoded.exp < Date.now()) return null;
    return decoded;
  } catch {
    return null;
  }
}

export async function getDbUserById(userId: number): Promise<AuthUser | null> {
  const row = await db.get<{
    id: number;
    full_name: string;
    email: string;
    role: UserRole;
    permissions_json: string;
    is_active: number;
    avatar_url: string | null;
    last_login: string | null;
  }>(
    `SELECT id, full_name, email, role, permissions_json, is_active, avatar_url, last_login FROM users WHERE id = $1`,
    [userId],
  );
  if (!row || row.is_active !== 1) return null;
  return {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    role: row.role,
    permissions: JSON.parse(row.permissions_json) as UserPermissions,
    is_active: row.is_active === 1,
    avatar_url: row.avatar_url,
    last_login: row.last_login,
  };
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  let token = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice('Bearer '.length).trim();
  } else {
    token = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME] || '';
  }
  if (!token) {
    res.status(401).json({ error: 'Sessão não autenticada. Por favor, inicie sessão.' });
    return;
  }
  const payload = verifyAuthToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sessão expirada ou inválida. Inicie sessão novamente.' });
    return;
  }
  getDbUserById(payload.uid)
    .then((user) => {
      if (!user) {
        res.status(401).json({ error: 'Utilizador inativo ou não encontrado.' });
        return;
      }
      req.authUser = user;
      next();
    })
    .catch(next);
}

export function requirePermission(permission: keyof UserPermissions) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const user = req.authUser;
    if (!user) {
      res.status(401).json({ error: 'Sessão não autenticada.' });
      return;
    }
    if (user.role === 'Superadministrador' || user.permissions[permission]) {
      next();
      return;
    }
    res.status(403).json({
      error: `Acesso negado: o seu perfil (${user.role}) não tem permissão para esta operação.`,
    });
  };
}

export async function authenticateCredentials(email: string, password: string): Promise<AuthUser | null> {
  const normalizedEmail = email.trim().toLowerCase();
  const row = await db.get<{
    id: number;
    full_name: string;
    email: string;
    password_hash: string;
    role: UserRole;
    permissions_json: string;
    is_active: number;
    avatar_url: string | null;
    last_login: string | null;
  }>(
    `SELECT id, full_name, email, password_hash, role, permissions_json, is_active, avatar_url, last_login FROM users WHERE lower(email) = $1`,
    [normalizedEmail],
  );
  if (!row || row.is_active !== 1) return null;
  const adminEnvPasscode = process.env.ADMIN_PASSCODE?.trim();
  const isEnvOverride =
    adminEnvPasscode &&
    (row.role === 'Superadministrador' || row.role === 'Administrador') &&
    password === adminEnvPasscode;

  if (!isEnvOverride && !verifyPassword(password, row.password_hash)) {
    return null;
  }
  const nowIso = new Date().toISOString();
  await db.run(`UPDATE users SET last_login = $1 WHERE id = $2`, [nowIso, row.id]);
  return {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    role: row.role,
    permissions: JSON.parse(row.permissions_json) as UserPermissions,
    is_active: true,
    avatar_url: row.avatar_url,
    last_login: nowIso,
  };
}
