import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db, verifyPassword } from './db.ts';
import { SERVICES_OPERATIONS_ROLES, type AuthUser, type UserPermissions, type UserRole } from '../src/types/hms.ts';

function isProductionMode(): boolean {
  return process.env.NODE_ENV === 'production' || process.argv.includes('--prod');
}

export function resolveSessionSecret(
  envSecret = process.env.SESSION_SECRET?.trim(),
  prod = isProductionMode(),
): string {
  if (prod) {
    if (!envSecret || envSecret.length < 32) {
      throw new Error(
        '[Aurelia HMS] ERRO FATAL: SESSION_SECRET é obrigatória em produção e deve ter pelo menos 32 caracteres.',
      );
    }
    return envSecret;
  }
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  return crypto.randomBytes(32).toString('hex');
}

const TOKEN_SECRET = resolveSessionSecret();
const TOKEN_TTL_MS = 1000 * 60 * 60 * 12; // 12h session
export const SESSION_COOKIE_NAME = 'aurelia_session';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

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

export function extractRequestToken(req: Request): string {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice('Bearer '.length).trim();
  }
  return parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME] || '';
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
  tv: number;
  exp: number;
  nonce: string;
}

const revokedNonces = new Map<string, number>();
const nonceCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [nonce, exp] of revokedNonces.entries()) {
    if (exp <= now) revokedNonces.delete(nonce);
  }
}, 15 * 60 * 1000);
nonceCleanupTimer.unref();

export function signAuthToken(userId: number, tokenVersion = 1): string {
  const payload: TokenPayload = {
    uid: userId,
    tv: tokenVersion,
    exp: Date.now() + TOKEN_TTL_MS,
    nonce: crypto.randomBytes(12).toString('hex'),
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
    if (
      !decoded ||
      typeof decoded.uid !== 'number' ||
      typeof decoded.tv !== 'number' ||
      typeof decoded.exp !== 'number' ||
      typeof decoded.nonce !== 'string'
    ) {
      return null;
    }
    if (decoded.exp < Date.now()) return null;
    if (revokedNonces.has(decoded.nonce)) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function revokeAuthToken(token: string): void {
  if (!token) return;
  const payload = verifyAuthToken(token);
  if (payload) {
    revokedNonces.set(payload.nonce, payload.exp);
  }
}

interface CachedUserEntry {
  user: AuthUser;
  tokenVersion: number;
  expiresAt: number;
}

const userCache = new Map<number, CachedUserEntry>();
const USER_CACHE_TTL_MS = 30 * 1000;

export function invalidateUserCache(userId?: number): void {
  if (userId !== undefined) {
    userCache.delete(userId);
  } else {
    userCache.clear();
  }
}

interface DbUserRow {
  id: number;
  employee_id: number | null;
  employee_code: string | null;
  employee_status: string | null;
  employee_department: string | null;
  employee_role_title: string | null;
  employee_hire_date: string | null;
  employee_shift: string | null;
  full_name: string;
  email: string;
  password_hash?: string;
  role: UserRole;
  permissions_json: string;
  is_active: number;
  token_version: number;
  avatar_url: string | null;
  phone: string | null;
  alt_phone: string | null;
  birth_date: string | null;
  gender: string | null;
  nationality: string | null;
  doc_type: string | null;
  doc_number: string | null;
  nif: string | null;
  address: string | null;
  city: string | null;
  department: string | null;
  job_title: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  bio: string | null;
  last_login: string | null;
  created_at: string | null;
  updated_at: string | null;
}

const USER_SELECT_SQL = `
  SELECT
    u.id, u.employee_id, u.full_name, u.email, u.password_hash, u.role, u.permissions_json,
    u.is_active, COALESCE(u.token_version, 1) as token_version, u.avatar_url,
    u.phone, u.alt_phone, u.birth_date, u.gender, u.nationality,
    u.doc_type, u.doc_number, u.nif, u.address, u.city,
    u.department, u.job_title, u.emergency_contact_name, u.emergency_contact_phone, u.bio,
    u.last_login, u.created_at, u.updated_at,
    e.employee_code, e.status as employee_status,
    e.department as employee_department, e.role_title as employee_role_title,
    e.hire_date as employee_hire_date, e.shift as employee_shift
  FROM users u
  LEFT JOIN employees e ON e.id = u.employee_id
`;

function mapDbUserRow(row: DbUserRow, overrideLastLogin?: string): AuthUser {
  return {
    id: row.id,
    employee_id: row.employee_id ?? null,
    employee_code: row.employee_code ?? null,
    employee_status: row.employee_status ?? null,
    employee_department: row.employee_department ?? null,
    employee_role_title: row.employee_role_title ?? null,
    employee_hire_date: row.employee_hire_date ?? null,
    employee_shift: row.employee_shift ?? null,
    full_name: row.full_name,
    email: row.email,
    role: row.role,
    permissions: JSON.parse(row.permissions_json) as UserPermissions,
    is_active: row.is_active === 1,
    avatar_url: row.avatar_url,
    phone: row.phone ?? '',
    alt_phone: row.alt_phone ?? '',
    birth_date: row.birth_date ?? '',
    gender: row.gender ?? '',
    nationality: row.nationality ?? 'Angolana',
    doc_type: row.doc_type ?? 'BI',
    doc_number: row.doc_number ?? '',
    nif: row.nif ?? '',
    address: row.address ?? '',
    city: row.city ?? 'Luanda',
    department: row.department || row.employee_department || '',
    job_title: row.job_title || row.employee_role_title || '',
    emergency_contact_name: row.emergency_contact_name ?? '',
    emergency_contact_phone: row.emergency_contact_phone ?? '',
    bio: row.bio ?? '',
    last_login: overrideLastLogin ?? row.last_login,
    created_at: row.created_at ?? null,
    updated_at: row.updated_at ?? null,
  };
}

async function getDbUserEntryById(userId: number): Promise<CachedUserEntry | null> {
  const cached = userCache.get(userId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }
  const row = await db.get<DbUserRow>(`${USER_SELECT_SQL} WHERE u.id = $1`, [userId]);
  if (!row || row.is_active !== 1) {
    userCache.delete(userId);
    return null;
  }
  const user = mapDbUserRow(row);
  const entry: CachedUserEntry = {
    user,
    tokenVersion: Number(row.token_version || 1),
    expiresAt: Date.now() + USER_CACHE_TTL_MS,
  };
  userCache.set(userId, entry);
  return entry;
}

export async function getDbUserById(userId: number): Promise<AuthUser | null> {
  const entry = await getDbUserEntryById(userId);
  return entry ? entry.user : null;
}

export function hasPermission(user: AuthUser, permission: keyof UserPermissions): boolean {
  return user.role === 'Superadministrador' || Boolean(user.permissions[permission]);
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const token = extractRequestToken(req);
  if (!token) {
    res.status(401).json({ error: 'Sessão não autenticada. Por favor, inicie sessão.' });
    return;
  }
  const payload = verifyAuthToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sessão expirada ou inválida. Inicie sessão novamente.' });
    return;
  }
  getDbUserEntryById(payload.uid)
    .then((entry) => {
      if (!entry || entry.tokenVersion !== payload.tv) {
        res.status(401).json({ error: 'Sessão expirada ou utilizador desativado. Inicie sessão novamente.' });
        return;
      }
      req.authUser = entry.user;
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
    if (hasPermission(user, permission)) {
      next();
      return;
    }
    res.status(403).json({
      error: `Acesso negado: o seu perfil (${user.role}) não tem permissão para esta operação.`,
    });
  };
}

export function requireRole(...roles: readonly UserRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const user = req.authUser;
    if (!user) {
      res.status(401).json({ error: 'Sessão não autenticada.' });
      return;
    }
    if (roles.includes(user.role)) {
      next();
      return;
    }
    res.status(403).json({
      error: `Acesso negado: o seu perfil (${user.role}) não tem permissão para esta operação.`,
    });
  };
}

export const requireServicesOperations = requireRole(...SERVICES_OPERATIONS_ROLES);

export function requireAnyPermission(...permissions: Array<keyof UserPermissions>) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const user = req.authUser;
    if (!user) {
      res.status(401).json({ error: 'Sessão não autenticada.' });
      return;
    }
    if (user.role === 'Superadministrador' || permissions.some((p) => Boolean(user.permissions[p]))) {
      next();
      return;
    }
    res.status(403).json({
      error: `Acesso negado: o seu perfil (${user.role}) não tem permissão para esta operação.`,
    });
  };
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export async function authenticateCredentials(
  email: string,
  password: string,
): Promise<{ user: AuthUser; tokenVersion: number } | null> {
  const normalizedEmail = email.trim().toLowerCase();
  const row = await db.get<DbUserRow>(`${USER_SELECT_SQL} WHERE lower(u.email) = $1`, [normalizedEmail]);
  if (!row || row.is_active !== 1 || !row.password_hash) return null;
  const adminEnvPasscode = process.env.ADMIN_PASSCODE?.trim();
  const isEnvOverride =
    Boolean(adminEnvPasscode && adminEnvPasscode.length >= 12) &&
    (row.role === 'Superadministrador' || row.role === 'Administrador') &&
    constantTimeStringEqual(password, adminEnvPasscode!);

  if (!isEnvOverride && !verifyPassword(password, row.password_hash)) {
    return null;
  }
  const nowIso = new Date().toISOString();
  await db.run(`UPDATE users SET last_login = $1 WHERE id = $2`, [nowIso, row.id]);
  const user = mapDbUserRow(row, nowIso);
  return { user, tokenVersion: Number(row.token_version || 1) };
}
