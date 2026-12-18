import crypto from 'node:crypto';
import type { Express } from 'express';
import {
  asyncHandler,
  authenticateCredentials,
  clearSessionCookie,
  extractRequestToken,
  getDbUserById,
  HttpError,
  invalidateUserCache,
  requireAuth,
  requirePermission,
  revokeAuthToken,
  setSessionCookie,
  signAuthToken,
  type AuthRequest,
} from './auth.ts';
import {
  isIsoDateString,
  parseNonNegativeNumber,
  parsePositiveIntId,
  parsePositiveNumber,
} from './validation.ts';
import {
  db,
  hashPassword,
  logAudit,
  luandaDateOffset,
  luandaToday,
  ROLE_DEFAULT_PERMISSIONS,
  seedInitialHotelData,
  verifyPassword,
  withTransaction,
  type DbExecutor,
} from './db.ts';
import { dispatchReservationEmail, type ReservationEmailEvent } from './emailService.ts';
import {
  ensureRegistrationCardForStay,
  findDuplicateGuest,
  recordReservationHistory,
  resolveOrCreateGuestForReservation,
  syncReservationGuests,
  syncStayGuests,
} from './hotelIntegration.ts';
import { getStorageProvider, parseStorageRef } from './storage/index.ts';
import { hasServicesOperationsAccess, type NotificationItem, type UserPermissions, type UserRole } from '../src/types/hms.ts';

const SERVICES_OPERATIONS_MODULES = new Set([
  'billing',
  'finance',
  'stock',
  'employees',
  'housekeeping',
  'maintenance',
]);

function sanitizeUrl(url: string | undefined, fallback = ''): string {
  if (!url) return fallback;
  const trimmed = url.trim();
  if (trimmed.startsWith('/')) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return fallback;
}

function sanitizeImageDataOrUrl(url: string | undefined, fallback = ''): string {
  if (!url) return fallback;
  const trimmed = url.trim();
  if (trimmed.startsWith('/')) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^storage:\/\/(public|private)\/[a-zA-Z0-9._/-]+$/.test(trimmed)) return trimmed;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) return trimmed;
  return fallback;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function diffNights(checkIn: string, checkOut: string): number {
  const a = new Date(`${checkIn}T00:00:00Z`).getTime();
  const b = new Date(`${checkOut}T00:00:00Z`).getTime();
  const days = Math.round((b - a) / 86400000);
  return Math.max(1, days);
}

export async function nextFormattedDocNumber(
  docType: 'Fatura' | 'Recibo' | 'Nota de Pagamento',
  executor: DbExecutor = db,
): Promise<string> {
  const settings = await executor.get<{
    invoice_prefix: string;
    receipt_prefix: string;
    note_prefix: string;
    next_doc_number: number;
  }>(
    `UPDATE hotel_settings
     SET next_doc_number = next_doc_number + 1
     WHERE id = 1
     RETURNING invoice_prefix, receipt_prefix, note_prefix, next_doc_number - 1 AS next_doc_number`,
  );
  if (!settings) {
    throw new Error('Configurações do hotel não encontradas.');
  }
  const prefix =
    docType === 'Fatura'
      ? settings.invoice_prefix
      : docType === 'Recibo'
        ? settings.receipt_prefix
        : settings.note_prefix;
  const year = luandaToday().slice(0, 4);
  const seq = String(settings.next_doc_number).padStart(4, '0');
  return `${prefix} ${year}/${seq}`;
}

export function registerCoreRoutes(app: Express): void {
  // ---------------- AUTH ROUTES ----------------
  app.get(
    '/api/auth/status',
    asyncHandler(async (_req, res) => {
      const countRow = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM users`);
      const settings = await db.get<{ hotel_name: string; logo_url: string | null; currency: string; timezone: string }>(
        `SELECT hotel_name, logo_url, currency, timezone FROM hotel_settings WHERE id = 1`,
      );
      const rawLogo = typeof settings?.logo_url === 'string' ? settings.logo_url.trim() : '';
      let publicLogo = '';
      if (rawLogo.startsWith('storage://public/')) {
        const parsed = parseStorageRef(rawLogo);
        if (parsed && parsed.visibility === 'public') {
          try {
            publicLogo = await getStorageProvider().getFileUrl('public', parsed.key);
          } catch {
            publicLogo = `/api/storage/public/${parsed.key}`;
          }
        }
      } else if (rawLogo && !rawLogo.startsWith('storage://private/')) {
        publicLogo = sanitizeImageDataOrUrl(rawLogo, '');
      }
      res.json({
        needsSetup: (countRow?.c ?? 0) === 0,
        hotelName: settings?.hotel_name || 'Aurelia HMS',
        logoUrl: publicLogo,
        currency: settings?.currency || 'AOA',
        timezone: settings?.timezone || 'Africa/Luanda',
      });
    }),
  );

  app.post(
    '/api/auth/setup',
    asyncHandler(async (req, res) => {
      const { full_name, email, password, setup_token } = req.body as {
        full_name?: string;
        email?: string;
        password?: string;
        setup_token?: string;
      };
      const expectedSetupToken = process.env.SETUP_TOKEN?.trim();
      if (expectedSetupToken && setup_token !== expectedSetupToken) {
        res.status(403).json({ error: 'Token de configuração inicial inválido.' });
        return;
      }
      if (!full_name?.trim() || !email?.trim() || !password || password.length < 6) {
        res.status(400).json({ error: 'Preencha o nome completo, email válido e palavra-passe (mínimo 6 caracteres).' });
        return;
      }

      const userId = await withTransaction(async (tx) => {
        await tx.run(`LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE`);
        const countRow = await tx.get<{ c: number }>(`SELECT COUNT(*) as c FROM users`);
        if ((countRow?.c ?? 0) > 0) {
          throw new HttpError(409, 'A conta Superadministrador inicial já foi configurada.');
        }
        const perms = ROLE_DEFAULT_PERMISSIONS.Superadministrador;
        const inserted = await tx.get<{ id: number }>(
          `INSERT INTO users (full_name, email, password_hash, role, permissions_json, is_active, token_version, avatar_url)
           VALUES ($1, $2, $3, $4, $5, 1, 1, $6) RETURNING id`,
          [
            full_name.trim(),
            email.trim().toLowerCase(),
            hashPassword(password),
            'Superadministrador',
            JSON.stringify(perms),
            '',
          ],
        );
        return Number(inserted!.id);
      });

      await seedInitialHotelData();
      const user = (await getDbUserById(userId))!;
      const token = signAuthToken(userId, 1);
      setSessionCookie(req, res, token);
      await logAudit(user, 'Configuração Inicial', 'Utilizadores', userId, 'Criação do Superadministrador inicial');
      res.status(201).json({ token, user });
    }),
  );

  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      const { email, password } = req.body as { email?: string; password?: string };
      if (!email?.trim() || !password) {
        res.status(400).json({ error: 'Informe o email e a palavra-passe.' });
        return;
      }
      const auth = await authenticateCredentials(email, password);
      if (!auth) {
        res.status(401).json({ error: 'Credenciais inválidas ou conta desativada.' });
        return;
      }
      const token = signAuthToken(auth.user.id, auth.tokenVersion);
      setSessionCookie(req, res, token);
      await logAudit(auth.user, 'Início de Sessão', 'Autenticação', auth.user.id, `Sessão iniciada por ${auth.user.email}`);
      res.json({ token, user: auth.user });
    }),
  );

  app.post('/api/auth/logout', (req, res) => {
    revokeAuthToken(extractRequestToken(req));
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
    res.json({ user: req.authUser });
  });

  app.put(
    '/api/auth/profile',
    requireAuth,
    asyncHandler(async (req: AuthRequest, res) => {
      const b = req.body as Record<string, unknown>;
      const fullName = typeof b.full_name === 'string' ? b.full_name.trim() : '';
      const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
      if (!fullName || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Informe um nome completo e um e-mail válido.' });
        return;
      }

      const birthDate = typeof b.birth_date === 'string' ? b.birth_date.trim() : '';
      if (birthDate && !isIsoDateString(birthDate)) {
        res.status(400).json({ error: 'Data de nascimento inválida (use o formato AAAA-MM-DD).' });
        return;
      }

      const duplicate = await db.get<{ id: number }>(
        `SELECT id FROM users WHERE lower(email) = $1 AND id <> $2`,
        [email, req.authUser!.id],
      );
      if (duplicate) {
        res.status(409).json({ error: 'Já existe outra conta de utilizador registada com este e-mail.' });
        return;
      }

      const avatarUrl = sanitizeImageDataOrUrl(typeof b.avatar_url === 'string' ? b.avatar_url : '');
      const phone = typeof b.phone === 'string' ? b.phone.trim() : '';
      const altPhone = typeof b.alt_phone === 'string' ? b.alt_phone.trim() : '';
      const gender = typeof b.gender === 'string' ? b.gender.trim() : '';
      const nationality = typeof b.nationality === 'string' && b.nationality.trim() ? b.nationality.trim() : 'Angolana';
      const docType = typeof b.doc_type === 'string' && b.doc_type.trim() ? b.doc_type.trim() : 'BI';
      const docNumber = typeof b.doc_number === 'string' ? b.doc_number.trim() : '';
      const nif = typeof b.nif === 'string' ? b.nif.trim() : '';
      const address = typeof b.address === 'string' ? b.address.trim() : '';
      const city = typeof b.city === 'string' && b.city.trim() ? b.city.trim() : 'Luanda';
      const department = typeof b.department === 'string' ? b.department.trim() : '';
      const jobTitle = typeof b.job_title === 'string' ? b.job_title.trim() : '';
      const emergencyName = typeof b.emergency_contact_name === 'string' ? b.emergency_contact_name.trim() : '';
      const emergencyPhone = typeof b.emergency_contact_phone === 'string' ? b.emergency_contact_phone.trim() : '';
      const bio = typeof b.bio === 'string' ? b.bio.trim() : '';
      const nowIso = new Date().toISOString();

      await withTransaction(async (tx) => {
        const updated = await tx.get<{ employee_id: number | null }>(
          `UPDATE users SET
            full_name = $1, email = $2, avatar_url = $3, phone = $4, alt_phone = $5,
            birth_date = $6, gender = $7, nationality = $8, doc_type = $9, doc_number = $10,
            nif = $11, address = $12, city = $13, department = $14, job_title = $15,
            emergency_contact_name = $16, emergency_contact_phone = $17, bio = $18, updated_at = $19
           WHERE id = $20
           RETURNING employee_id`,
          [
            fullName,
            email,
            avatarUrl,
            phone,
            altPhone,
            birthDate,
            gender,
            nationality,
            docType,
            docNumber,
            nif,
            address,
            city,
            department,
            jobTitle,
            emergencyName,
            emergencyPhone,
            bio,
            nowIso,
            req.authUser!.id,
          ],
        );

        if (updated?.employee_id) {
          await tx.run(
            `UPDATE employees SET
              full_name = $1,
              email = $2,
              photo_url = $3,
              phone = CASE WHEN $4 <> '' THEN $4 ELSE phone END,
              alt_phone = $5,
              birth_date = $6,
              gender = $7,
              nationality = $8,
              doc_type = $9,
              doc_number = $10,
              nif = $11,
              address = $12,
              city = $13,
              emergency_contact_name = $14,
              emergency_contact_phone = $15
             WHERE id = $16`,
            [
              fullName,
              email,
              avatarUrl,
              phone,
              altPhone,
              birthDate,
              gender,
              nationality,
              docType,
              docNumber,
              nif,
              address,
              city,
              emergencyName,
              emergencyPhone,
              updated.employee_id,
            ],
          );
        }
      });

      invalidateUserCache(req.authUser!.id);
      const user = (await getDbUserById(req.authUser!.id))!;
      await logAudit(user, 'Editar Perfil', 'Perfil', user.id, `Perfil atualizado por ${user.full_name} (${user.email})`);
      res.json({ user });
    }),
  );

  app.post(
    '/api/auth/recover-request',
    asyncHandler(async (req, res) => {
      const { email } = req.body as { email?: string };
      if (!email?.trim()) {
        res.status(400).json({ error: 'Informe o email da conta.' });
        return;
      }
      const userRow = await db.get<{ id: number; full_name: string; role: string }>(
        `SELECT id, full_name, role FROM users WHERE lower(email) = $1 AND is_active = 1`,
        [email.trim().toLowerCase()],
      );
      if (userRow) {
        await logAudit(
          userRow,
          'Pedido de Recuperação',
          'Autenticação',
          userRow.id,
          `Solicitou código de recuperação ao Administrador (${email.trim().toLowerCase()})`,
        );
      }
      res.json({
        message:
          'Pedido registado no registo de auditoria. Solicite o código de 6 dígitos ao Administrador do sistema em Utilizadores & Permissões.',
      });
    }),
  );

  app.post(
    '/api/auth/recover-reset',
    asyncHandler(async (req, res) => {
      const { email, code, newPassword } = req.body as {
        email?: string;
        code?: string;
        newPassword?: string;
      };
      if (!email?.trim() || !code?.trim() || !newPassword || newPassword.length < 6) {
        res.status(400).json({ error: 'Preencha email, código de 6 dígitos e nova palavra-passe (mín. 6 caracteres).' });
        return;
      }
      const userRow = await db.get<{ id: number; full_name: string; role: string }>(
        `SELECT id, full_name, role FROM users WHERE lower(email) = $1 AND is_active = 1`,
        [email.trim().toLowerCase()],
      );
      if (!userRow) {
        res.status(400).json({ error: 'Código inválido ou expirado.' });
        return;
      }
      const codeHash = crypto.createHash('sha256').update(code.trim()).digest('hex');
      const resetRow = await db.get<{ id: number; expires_at: string }>(
        `SELECT id, expires_at FROM password_resets WHERE user_id = $1 AND code_hash = $2 AND used = 0 ORDER BY id DESC LIMIT 1`,
        [userRow.id, codeHash],
      );

      if (!resetRow || new Date(resetRow.expires_at).getTime() < Date.now()) {
        res.status(400).json({ error: 'Código inválido ou expirado.' });
        return;
      }
      await withTransaction(async (tx) => {
        await tx.run(
          `UPDATE users SET password_hash = $1, token_version = COALESCE(token_version, 1) + 1 WHERE id = $2`,
          [hashPassword(newPassword), userRow.id],
        );
        await tx.run(`UPDATE password_resets SET used = 1 WHERE id = $1`, [resetRow.id]);
      });
      invalidateUserCache(userRow.id);
      await logAudit(userRow, 'Redefinição de Senha', 'Autenticação', userRow.id, 'Palavra-passe redefinida com sucesso');
      res.json({ message: 'Palavra-passe atualizada com sucesso. Pode iniciar sessão.' });
    }),
  );

  app.post(
    '/api/auth/change-password',
    requireAuth,
    asyncHandler(async (req: AuthRequest, res) => {
      const { currentPassword, newPassword } = req.body as {
        currentPassword?: string;
        newPassword?: string;
      };
      if (!currentPassword || !newPassword || newPassword.length < 6) {
        res.status(400).json({ error: 'Informe a senha atual e a nova senha (mín. 6 caracteres).' });
        return;
      }
      const row = await db.get<{ password_hash: string }>(`SELECT password_hash FROM users WHERE id = $1`, [
        req.authUser!.id,
      ]);
      if (!row || !verifyPassword(currentPassword, row.password_hash)) {
        res.status(400).json({ error: 'A palavra-passe atual está incorreta.' });
        return;
      }
      const updated = await db.get<{ token_version: number }>(
        `UPDATE users SET password_hash = $1, token_version = COALESCE(token_version, 1) + 1 WHERE id = $2 RETURNING token_version`,
        [hashPassword(newPassword), req.authUser!.id],
      );
      invalidateUserCache(req.authUser!.id);
      const newToken = signAuthToken(req.authUser!.id, Number(updated?.token_version || 1));
      setSessionCookie(req, res, newToken);
      await logAudit(req.authUser!, 'Alteração de Senha', 'Autenticação', req.authUser!.id, 'Senha alterada pelo próprio utilizador');
      res.json({ message: 'Palavra-passe atualizada com sucesso.', token: newToken });
    }),
  );

  // ---------------- NOTIFICATIONS & DASHBOARD ----------------
  async function buildNotifications(): Promise<NotificationItem[]> {
    const today = luandaToday();
    const mmdd = today.slice(5); // MM-DD
    const alerts: NotificationItem[] = [];

    const [
      checkInsToday,
      checkOutsToday,
      recentRes,
      pendingOnlineRows,
      pendingInvoices,
      overdueBills,
      maintRooms,
      lowStock,
      cleaningTasks,
      birthdays,
    ] = await Promise.all([
      db.all<{ code: string; full_name: string; room_number: string }>(
        `SELECT r.code, COALESCE(g.full_name, r.online_guest_name) as full_name, rm.number as room_number FROM reservations r
         LEFT JOIN guests g ON g.id = r.guest_id JOIN rooms rm ON rm.id = r.room_id
         WHERE r.check_in_date = $1 AND r.status IN ('Pendente', 'Confirmada')`,
        [today],
      ),
      db.all<{ code: string; full_name: string; room_number: string }>(
        `SELECT COALESCE(r.code, s.stay_code) as code, g.full_name, rm.number as room_number
         FROM stays s
         LEFT JOIN reservations r ON r.id = s.reservation_id
         JOIN guests g ON g.id = s.primary_guest_id
         JOIN rooms rm ON rm.id = s.room_id
         WHERE s.expected_check_out_date <= $1 AND s.status = 'Ativa'`,
        [today],
      ),
      db.all<{ code: string; status: string; full_name: string; created_at: string }>(
        `SELECT r.code, r.status, COALESCE(g.full_name, r.online_guest_name) as full_name, r.created_at FROM reservations r
         LEFT JOIN guests g ON g.id = r.guest_id WHERE r.status IN ('Pendente', 'Cancelada') ORDER BY r.id DESC LIMIT 4`,
      ),
      db.all<{ code: string; full_name: string; room_number: string; check_in_date: string; created_at: string }>(
        `SELECT r.code, COALESCE(g.full_name, r.online_guest_name) as full_name, rm.number as room_number, r.check_in_date, r.created_at
         FROM reservations r
         LEFT JOIN guests g ON g.id = r.guest_id
         JOIN rooms rm ON rm.id = r.room_id
         WHERE r.status = 'Pendente' AND (r.channel = 'Online' OR r.booking_source = 'Site Público')
         ORDER BY r.id DESC LIMIT 10`,
      ),
      db.all<{ doc_number: string; total_amount: number; paid_amount: number; issue_date: string }>(
        `SELECT doc_number, total_amount, paid_amount, issue_date FROM invoices WHERE status IN ('Pendente', 'Parcial') ORDER BY id DESC LIMIT 5`,
      ),
      db.all<{ id: number; description: string; amount: number; due_date: string }>(
        `SELECT id, description, amount, due_date FROM financial_transactions WHERE status = 'Atrasado' OR (status = 'Pendente' AND due_date < $1)`,
        [today],
      ),
      db.all<{ id: number; number: string; notes: string }>(
        `SELECT id, number, notes FROM rooms WHERE status = 'Em manutenção'`,
      ),
      db.all<{ id: number; name: string; quantity: number; min_stock: number; unit: string }>(
        `SELECT id, name, quantity, min_stock, unit FROM stock_items WHERE quantity <= min_stock`,
      ),
      db.all<{ id: number; room_number: string; task_type: string; priority: string }>(
        `SELECT h.id, rm.number as room_number, h.task_type, h.priority FROM housekeeping_tasks h
         JOIN rooms rm ON rm.id = h.room_id WHERE h.status IN ('Pendente', 'Em Limpeza')`,
      ),
      db.all<{ id: number; full_name: string; birth_date: string }>(
        `SELECT id, full_name, birth_date FROM guests WHERE substr(birth_date, 6, 5) = $1`,
        [mmdd],
      ),
    ]);

    for (const c of checkInsToday) {
      alerts.push({
        id: `checkin-${c.code}`,
        category: 'Check-ins Previstos',
        severity: 'info',
        title: `Check-in previsto hoje: ${c.full_name}`,
        description: `Reserva ${c.code} · Quarto ${c.room_number}`,
        targetModule: 'reception',
        timestamp: today,
      });
    }

    for (const c of checkOutsToday) {
      alerts.push({
        id: `checkout-${c.code}`,
        category: 'Check-outs Previstos',
        severity: 'warning',
        title: `Check-out previsto: ${c.full_name}`,
        description: `Reserva ${c.code} · Quarto ${c.room_number}`,
        targetModule: 'reception',
        timestamp: today,
      });
    }

    if (pendingOnlineRows.length > 0) {
      alerts.push({
        id: `online-pending-summary-${pendingOnlineRows.length}`,
        category: 'Reservas Online Pendentes',
        severity: 'warning',
        title: `${pendingOnlineRows.length} pedido(s) de reserva online aguardam aprovação`,
        description: pendingOnlineRows
          .slice(0, 3)
          .map((p) => `${p.code} (${p.full_name})`)
          .join(' · '),
        targetModule: 'reservations',
        timestamp: pendingOnlineRows[0].created_at,
      });
    }

    for (const r of recentRes) {
      alerts.push({
        id: `res-${r.code}`,
        category: r.status === 'Cancelada' ? 'Cancelamentos' : 'Novas Reservas',
        severity: r.status === 'Cancelada' ? 'warning' : 'info',
        title: r.status === 'Cancelada' ? `Reserva cancelada: ${r.code}` : `Reserva pendente: ${r.code}`,
        description: `Hóspede ${r.full_name}`,
        targetModule: 'reservations',
        timestamp: r.created_at,
      });
    }

    for (const inv of pendingInvoices) {
      alerts.push({
        id: `inv-${inv.doc_number}`,
        category: 'Pagamentos Pendentes',
        severity: 'warning',
        title: `Fatura ${inv.doc_number} com saldo pendente`,
        description: `Por liquidar: ${Math.max(0, inv.total_amount - inv.paid_amount).toLocaleString('pt-PT')} AOA`,
        targetModule: 'billing',
        timestamp: inv.issue_date,
      });
    }

    for (const b of overdueBills) {
      alerts.push({
        id: `overdue-${b.id}`,
        category: 'Contas em Atraso',
        severity: 'critical',
        title: `Conta em atraso: ${b.description}`,
        description: `Vencimento ${b.due_date} · ${b.amount.toLocaleString('pt-PT')} AOA`,
        targetModule: 'finance',
        timestamp: b.due_date,
      });
    }

    for (const m of maintRooms) {
      alerts.push({
        id: `maint-room-${m.id}`,
        category: 'Quartos em Manutenção',
        severity: 'warning',
        title: `Quarto ${m.number} indisponível (Manutenção)`,
        description: m.notes || 'Intervenção técnica em curso',
        targetModule: 'maintenance',
        timestamp: today,
      });
    }

    for (const s of lowStock) {
      alerts.push({
        id: `stock-${s.id}`,
        category: 'Stock Baixo',
        severity: 'critical',
        title: `Stock baixo: ${s.name}`,
        description: `Atual: ${s.quantity} ${s.unit} (Mínimo: ${s.min_stock} ${s.unit})`,
        targetModule: 'stock',
        timestamp: today,
      });
    }

    for (const t of cleaningTasks) {
      alerts.push({
        id: `clean-${t.id}`,
        category: 'Tarefas de Limpeza',
        severity: t.priority === 'Urgente' ? 'warning' : 'info',
        title: `${t.task_type} — Quarto ${t.room_number}`,
        description: `Prioridade ${t.priority}`,
        targetModule: 'housekeeping',
        timestamp: today,
      });
    }

    for (const g of birthdays) {
      alerts.push({
        id: `bday-${g.id}`,
        category: 'Aniversários de Hóspedes',
        severity: 'info',
        title: `Aniversário hoje: ${g.full_name}`,
        description: 'Oportunidade de enviar cortesia ou felicitações VIP',
        targetModule: 'guests',
        timestamp: today,
      });
    }

    return alerts;
  }

  async function buildNotificationsForRole(role: UserRole): Promise<NotificationItem[]> {
    const allAlerts = await buildNotifications();
    if (hasServicesOperationsAccess(role)) {
      return allAlerts;
    }
    return allAlerts.filter((al) => !SERVICES_OPERATIONS_MODULES.has(al.targetModule));
  }

  app.get(
    '/api/notifications',
    requireAuth,
    asyncHandler(async (req: AuthRequest, res) => {
      res.json({ notifications: await buildNotificationsForRole(req.authUser!.role) });
    }),
  );

  app.get(
    '/api/dashboard',
    requireAuth,
    asyncHandler(async (req: AuthRequest, res) => {
      const today = luandaToday();
      const yesterday = new Date(new Date(`${today}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
      const monthPrefix = today.slice(0, 7);
      const yearPrefix = today.slice(0, 4);

      const now = new Date();
      const monthsMeta = Array.from({ length: 6 }, (_, idx) => {
        const i = 5 - idx;
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
        const ym = d.toISOString().slice(0, 7);
        const nextMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
        const label = new Intl.DateTimeFormat('pt-PT', { month: 'short', timeZone: 'UTC' }).format(d);
        return {
          i,
          ym,
          monthStart: `${ym}-01`,
          monthEnd: nextMonth.toISOString().slice(0, 10),
          daysInMonth: Math.round((nextMonth.getTime() - d.getTime()) / 86400000),
          label: label.charAt(0).toUpperCase() + label.slice(1).replace('.', ''),
        };
      });
      const windowStartYm = monthsMeta[0].ym;
      const windowStartDate = monthsMeta[0].monthStart;
      const windowEndDate = monthsMeta[5].monthEnd;

      const [
        rooms,
        resCounts,
        finTotals,
        activeStayRates,
        guestStats,
        monthlyFinRows,
        windowReservations,
        categoryPerformance,
        paymentMethods,
        recentActivities,
        alerts,
      ] = await Promise.all([
        db.all<{ status: string; price_per_night: number }>(`SELECT status, price_per_night FROM rooms`),
        db.get<{
          today_check_ins: number;
          yesterday_check_ins: number;
          today_check_outs: number;
          yesterday_check_outs: number;
          future_reservations: number;
          cancelled_reservations: number;
          today_cancelled: number;
          yesterday_cancelled: number;
        }>(
          `SELECT
             COUNT(*) FILTER (WHERE check_in_date = $1 AND status NOT IN ('Cancelada', 'No-show')) as today_check_ins,
             COUNT(*) FILTER (WHERE check_in_date = $2 AND status NOT IN ('Cancelada', 'No-show')) as yesterday_check_ins,
             COUNT(*) FILTER (WHERE check_out_date = $1 AND status IN ('Em hospedagem','Concluída')) as today_check_outs,
             COUNT(*) FILTER (WHERE check_out_date = $2 AND status IN ('Em hospedagem','Concluída')) as yesterday_check_outs,
             COUNT(*) FILTER (WHERE check_in_date > $1 AND status IN ('Pendente','Confirmada')) as future_reservations,
             COUNT(*) FILTER (WHERE status = 'Cancelada') as cancelled_reservations,
             COUNT(*) FILTER (WHERE status = 'Cancelada' AND substr(COALESCE(updated_at, created_at), 1, 10) = $1) as today_cancelled,
             COUNT(*) FILTER (WHERE status = 'Cancelada' AND substr(COALESCE(updated_at, created_at), 1, 10) = $2) as yesterday_cancelled
           FROM reservations`,
          [today, yesterday],
        ),
        db.get<{
          daily_revenue: number;
          monthly_revenue: number;
          annual_revenue: number;
          total_expenses: number;
        }>(
          `SELECT
             COALESCE(SUM(amount) FILTER (WHERE type = 'Receita' AND status = 'Pago' AND COALESCE(paid_date, due_date) = $1), 0) as daily_revenue,
             COALESCE(SUM(amount) FILTER (WHERE type = 'Receita' AND status = 'Pago' AND substr(COALESCE(paid_date, due_date), 1, 7) = $2), 0) as monthly_revenue,
             COALESCE(SUM(amount) FILTER (WHERE type = 'Receita' AND status = 'Pago' AND substr(COALESCE(paid_date, due_date), 1, 4) = $3), 0) as annual_revenue,
             COALESCE(SUM(amount) FILTER (WHERE type = 'Despesa' AND status = 'Pago' AND substr(COALESCE(paid_date, due_date), 1, 4) = $3), 0) as total_expenses
           FROM financial_transactions`,
          [today, monthPrefix, yearPrefix],
        ),
        db.all<{ nightly_rate: number; adults: number; children: number }>(
          `SELECT nightly_rate, adults, children FROM stays WHERE status = 'Ativa'`,
        ),
        db.get<{ total_guests: number; active_stay_guests: number }>(
          `SELECT
             (SELECT COUNT(*) FROM guests) as total_guests,
             (SELECT COUNT(DISTINCT sg.guest_id) FROM stay_guests sg JOIN stays s ON s.id = sg.stay_id WHERE s.status = 'Ativa') as active_stay_guests`,
        ),
        db.all<{ ym: string; type: string; total: number }>(
          `SELECT substr(COALESCE(paid_date, due_date), 1, 7) as ym, type, COALESCE(SUM(amount), 0) as total
           FROM financial_transactions
           WHERE status = 'Pago' AND substr(COALESCE(paid_date, due_date), 1, 7) >= $1
           GROUP BY ym, type`,
          [windowStartYm],
        ),
        db.all<{ check_in_date: string; check_out_date: string; status: string }>(
          `SELECT check_in_date, check_out_date, status FROM reservations
           WHERE check_in_date < $1 AND check_out_date > $2`,
          [windowEndDate, windowStartDate],
        ),
        db.all<{ category: string; rooms: number; occupied: number; revenue: number }>(
          `SELECT rc.name as category,
                  COUNT(DISTINCT r.id) as rooms,
                  COUNT(DISTINCT CASE WHEN r.status = 'Ocupado' THEN r.id END) as occupied,
                  COALESCE(SUM(CASE WHEN res.status IN ('Em hospedagem','Concluída') THEN res.total_room_amount ELSE 0 END), 0) as revenue
           FROM room_categories rc
           LEFT JOIN rooms r ON r.category_id = rc.id
           LEFT JOIN reservations res ON res.room_id = r.id
           GROUP BY rc.id`,
        ),
        db.all<{ method: string; total: number; count: number }>(
          `SELECT method, COALESCE(SUM(amount), 0) as total, COUNT(*) as count FROM payments GROUP BY method ORDER BY total DESC`,
        ),
        db.all<Record<string, unknown>>(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 8`),
        buildNotificationsForRole(req.authUser!.role),
      ]);

      const totalRooms = rooms.length;
      const availableRooms = rooms.filter((r) => r.status === 'Disponível').length;
      const occupiedRooms = rooms.filter((r) => r.status === 'Ocupado').length;
      const reservedRooms = rooms.filter((r) => r.status === 'Reservado').length;
      const maintenanceRooms = rooms.filter((r) => r.status === 'Em manutenção').length;
      const cleaningRooms = rooms.filter((r) => r.status === 'Em limpeza').length;
      const occupancyRate = totalRooms > 0 ? Number(((occupiedRooms / totalRooms) * 100).toFixed(1)) : 0;

      const todayCheckIns = resCounts?.today_check_ins ?? 0;
      const yesterdayCheckIns = resCounts?.yesterday_check_ins ?? 0;
      const todayCheckOuts = resCounts?.today_check_outs ?? 0;
      const yesterdayCheckOuts = resCounts?.yesterday_check_outs ?? 0;
      const futureReservations = resCounts?.future_reservations ?? 0;
      const cancelledReservations = resCounts?.cancelled_reservations ?? 0;
      const todayCancelled = resCounts?.today_cancelled ?? 0;
      const yesterdayCancelled = resCounts?.yesterday_cancelled ?? 0;

      const calcDeltaPct = (curr: number, prev: number) => {
        if (prev === 0) return curr > 0 ? 100 : 0;
        return Number((((curr - prev) / prev) * 100).toFixed(1));
      };

      const dailyRevenue = finTotals?.daily_revenue ?? 0;
      const monthlyRevenue = finTotals?.monthly_revenue ?? 0;
      const annualRevenue = finTotals?.annual_revenue ?? 0;
      const totalExpenses = finTotals?.total_expenses ?? 0;
      const netProfit = annualRevenue - totalExpenses;

      const stayHeadcount = activeStayRates.reduce((acc, s) => acc + (Number(s.adults) || 0) + (Number(s.children) || 0), 0);
      const activeGuests = Math.max(stayHeadcount, guestStats?.active_stay_guests ?? 0);
      const totalGuests = guestStats?.total_guests ?? 0;

      const adr =
        activeStayRates.length > 0
          ? Math.round(activeStayRates.reduce((acc, r) => acc + r.nightly_rate, 0) / activeStayRates.length)
          : rooms.length > 0
            ? Math.round(rooms.reduce((acc, r) => acc + r.price_per_night, 0) / rooms.length)
            : 0;
      const revpar = totalRooms > 0 ? Math.round((adr * occupiedRooms) / totalRooms) : 0;

      const finMap = new Map<string, { rev: number; exp: number }>();
      for (const row of monthlyFinRows) {
        const entry = finMap.get(row.ym) || { rev: 0, exp: 0 };
        if (row.type === 'Receita') entry.rev = Number(row.total);
        else if (row.type === 'Despesa') entry.exp = Number(row.total);
        finMap.set(row.ym, entry);
      }

      const monthlySeries = monthsMeta.map((m) => {
        const fin = finMap.get(m.ym) || { rev: 0, exp: 0 };
        const bks = windowReservations.filter(
          (r) => r.status !== 'Cancelada' && r.check_in_date.slice(0, 7) === m.ym,
        ).length;
        let occ = occupancyRate;
        if (m.i > 0) {
          const occupiedNights = windowReservations
            .filter(
              (r) =>
                (r.status === 'Confirmada' || r.status === 'Em hospedagem' || r.status === 'Concluída') &&
                r.check_in_date < m.monthEnd &&
                r.check_out_date > m.monthStart,
            )
            .reduce((acc, r) => {
              const s = r.check_in_date > m.monthStart ? r.check_in_date : m.monthStart;
              const e = r.check_out_date < m.monthEnd ? r.check_out_date : m.monthEnd;
              return acc + diffNights(s, e);
            }, 0);
          occ = totalRooms > 0 ? Math.min(100, Math.round((occupiedNights / (totalRooms * m.daysInMonth)) * 100)) : 0;
        }
        return {
          month: m.label,
          revenue: fin.rev,
          expenses: fin.exp,
          bookings: bks,
          occupancy: occ,
        };
      });

      const currMonth = monthlySeries[monthlySeries.length - 1];
      const prevMonth = monthlySeries[monthlySeries.length - 2];
      const newReservations = currMonth?.bookings ?? 0;
      const newReservationsDelta = calcDeltaPct(newReservations, prevMonth?.bookings ?? 0);
      const occupancyDelta = prevMonth ? Number((occupancyRate - prevMonth.occupancy).toFixed(1)) : 0;
      const currMonthNet = (currMonth?.revenue ?? 0) - (currMonth?.expenses ?? 0);
      const prevMonthNet = (prevMonth?.revenue ?? 0) - (prevMonth?.expenses ?? 0);
      const netProfitDelta = calcDeltaPct(currMonthNet, prevMonthNet);
      const activeGuestsDelta = calcDeltaPct(todayCheckIns, yesterdayCheckIns);

      res.json({
        kpis: {
          totalRooms,
          availableRooms,
          occupiedRooms,
          reservedRooms,
          maintenanceRooms,
          cleaningRooms,
          occupancyRate,
          occupancyDelta,
          newReservations,
          newReservationsDelta,
          activeGuests,
          activeGuestsDelta,
          totalGuests,
          todayCheckIns,
          todayCheckInsDelta: calcDeltaPct(todayCheckIns, yesterdayCheckIns),
          todayCheckOuts,
          todayCheckOutsDelta: calcDeltaPct(todayCheckOuts, yesterdayCheckOuts),
          futureReservations,
          futureReservationsDelta: calcDeltaPct(newReservations, prevMonth?.bookings ?? 0),
          cancelledReservations,
          cancelledReservationsDelta: calcDeltaPct(todayCancelled, yesterdayCancelled),
          dailyRevenue,
          monthlyRevenue,
          annualRevenue,
          totalExpenses,
          netProfit,
          netProfitDelta,
          revpar,
          adr,
        },
        charts: {
          monthlySeries,
          categoryPerformance,
          paymentMethods,
        },
        recentActivities,
        alerts: alerts.slice(0, 8),
      });
    }),
  );

  // ---------------- ROOMS & CATEGORIES ----------------
  app.get(
    '/api/room-categories',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const rows = await db.all<Record<string, unknown>>(`SELECT * FROM room_categories ORDER BY base_price ASC`);
      res.json({
        categories: rows.map((r) => ({
          ...r,
          amenities: parseJson<string[]>(r.amenities_json as string, []),
          included_services: parseJson<string[]>(r.included_services_json as string, []),
          gallery: parseJson<string[]>(r.gallery_json as string, []),
        })),
      });
    }),
  );

  app.post(
    '/api/room-categories',
    requireAuth,
    requirePermission('settings'),
    asyncHandler(async (req: AuthRequest, res) => {
      const {
        name,
        description,
        base_price,
        max_capacity,
        default_beds,
        amenities,
        image_url,
        area_sqm,
        bed_type,
        included_services,
        gallery,
        conditions,
      } = req.body;
      if (!name?.trim() || base_price === undefined || base_price === null) {
        res.status(400).json({ error: 'Nome da categoria e preço base são obrigatórios.' });
        return;
      }
      const price = parsePositiveNumber(base_price, 'Preço base');
      const maxCap = Math.max(1, Math.round(parseNonNegativeNumber(max_capacity, 'Capacidade máxima', 2)));
      const defBeds = Math.max(1, Math.round(parseNonNegativeNumber(default_beds, 'Camas padrão', 1)));
      const areaSqm = Math.max(10, parseNonNegativeNumber(area_sqm, 'Área (m²)', 28));
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO room_categories (name, description, base_price, max_capacity, default_beds, amenities_json, image_url, area_sqm, bed_type, included_services_json, gallery_json, conditions)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [
          name.trim(),
          description || '',
          price,
          maxCap,
          defBeds,
          JSON.stringify(amenities || []),
          image_url || '/src/assets/images/room_standard_1797092823439.jpg',
          areaSqm,
          typeof bed_type === 'string' && bed_type.trim() ? bed_type.trim() : 'Cama Queen',
          JSON.stringify(Array.isArray(included_services) ? included_services : []),
          JSON.stringify(Array.isArray(gallery) ? gallery : []),
          typeof conditions === 'string' ? conditions.trim() : '',
        ],
      );
      const id = Number(inserted!.id);
      await logAudit(req.authUser!, 'Criar Categoria', 'Quartos', id, `Categoria ${name} criada`);
      res.status(201).json({ id });
    }),
  );

  app.put(
    '/api/room-categories/:id',
    requireAuth,
    requirePermission('settings'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID da categoria');
      const {
        name,
        description,
        base_price,
        max_capacity,
        default_beds,
        amenities,
        image_url,
        area_sqm,
        bed_type,
        included_services,
        gallery,
        conditions,
      } = req.body;
      if (!name?.trim() || base_price === undefined || base_price === null) {
        res.status(400).json({ error: 'Nome da categoria e preço base são obrigatórios.' });
        return;
      }
      const price = parsePositiveNumber(base_price, 'Preço base');
      const maxCap = Math.max(1, Math.round(parseNonNegativeNumber(max_capacity, 'Capacidade máxima', 2)));
      const defBeds = Math.max(1, Math.round(parseNonNegativeNumber(default_beds, 'Camas padrão', 1)));
      const areaSqm = area_sqm !== undefined ? Math.max(10, parseNonNegativeNumber(area_sqm, 'Área (m²)', 28)) : null;
      const result = await db.run(
        `UPDATE room_categories SET
          name=$1,
          description=CASE WHEN $2::text IS NOT NULL THEN $2 ELSE description END,
          base_price=$3,
          max_capacity=$4,
          default_beds=$5,
          amenities_json=CASE WHEN $6::text IS NOT NULL THEN $6 ELSE amenities_json END,
          image_url=COALESCE($7, image_url),
          area_sqm=COALESCE($8, area_sqm),
          bed_type=COALESCE(NULLIF($9, ''), bed_type),
          included_services_json=CASE WHEN $10::text IS NOT NULL THEN $10 ELSE included_services_json END,
          gallery_json=CASE WHEN $11::text IS NOT NULL THEN $11 ELSE gallery_json END,
          conditions=CASE WHEN $12::text IS NOT NULL THEN $12 ELSE conditions END
         WHERE id=$13`,
        [
          name.trim(),
          description !== undefined ? String(description || '') : null,
          price,
          maxCap,
          defBeds,
          amenities !== undefined ? JSON.stringify(Array.isArray(amenities) ? amenities : []) : null,
          image_url || null,
          areaSqm,
          typeof bed_type === 'string' ? bed_type.trim() : '',
          included_services !== undefined ? JSON.stringify(Array.isArray(included_services) ? included_services : []) : null,
          gallery !== undefined ? JSON.stringify(Array.isArray(gallery) ? gallery : []) : null,
          conditions !== undefined ? String(conditions || '') : null,
          id,
        ],
      );
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Categoria não encontrada.' });
        return;
      }
      await logAudit(req.authUser!, 'Editar Categoria', 'Quartos', id, `Categoria ${name.trim()} atualizada`);
      res.json({ ok: true });
    }),
  );

  app.delete(
    '/api/room-categories/:id',
    requireAuth,
    requirePermission('settings'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID da categoria');
      const inUse = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM rooms WHERE category_id = $1`, [id]);
      if ((inUse?.c ?? 0) > 0) {
        res.status(409).json({ error: 'Não é possível eliminar uma categoria associada a quartos existentes.' });
        return;
      }
      const result = await db.run(`DELETE FROM room_categories WHERE id = $1`, [id]);
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Categoria não encontrada.' });
        return;
      }
      await logAudit(req.authUser!, 'Eliminar Categoria', 'Quartos', id, `Categoria #${id} eliminada`);
      res.json({ ok: true });
    }),
  );

  app.get(
    '/api/rooms',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const rows = await db.all<Record<string, unknown>>(
        `SELECT r.*, rc.name as category_name FROM rooms r JOIN room_categories rc ON rc.id = r.category_id ORDER BY r.floor ASC, r.number ASC`,
      );
      res.json({
        rooms: rows.map((r) => ({
          ...r,
          features: parseJson<string[]>(r.features_json as string, []),
          gallery: parseJson<string[]>(r.gallery_json as string, []),
        })),
      });
    }),
  );

  app.get(
    '/api/rooms/available',
    requireAuth,
    asyncHandler(async (req, res) => {
      const { checkIn, checkOut, categoryId } = req.query as {
        checkIn?: string;
        checkOut?: string;
        categoryId?: string;
      };
      if (!checkIn || !checkOut) {
        res.status(400).json({ error: 'Informe checkIn e checkOut.' });
        return;
      }
      let sql = `
        SELECT r.*, rc.name as category_name FROM rooms r
        JOIN room_categories rc ON rc.id = r.category_id
        WHERE r.status NOT IN ('Em manutenção', 'Bloqueado')
        AND r.id NOT IN (
          SELECT DISTINCT room_id FROM maintenance_tickets
          WHERE room_id IS NOT NULL AND status IN ('Aberto', 'Em Progresso')
        )
        AND r.id NOT IN (
          SELECT room_id FROM reservations
          WHERE status IN ('Pendente', 'Confirmada', 'Em hospedagem')
          AND check_in_date < $1 AND check_out_date > $2
        )
        AND r.id NOT IN (
          SELECT room_id FROM stays
          WHERE status = 'Ativa'
          AND substr(check_in_at, 1, 10) < $1 AND expected_check_out_date > $2
        )
      `;
      const params: (string | number)[] = [checkOut, checkIn];
      if (categoryId && Number(categoryId) > 0) {
        sql += ` AND r.category_id = $3`;
        params.push(Number(categoryId));
      }
      sql += ` ORDER BY r.number ASC`;
      const rows = await db.all<Record<string, unknown>>(sql, params);
      res.json({
        rooms: rows.map((r) => ({
          ...r,
          features: parseJson<string[]>(r.features_json as string, []),
        })),
      });
    }),
  );

  app.get(
    '/api/rooms/:id/history',
    requireAuth,
    asyncHandler(async (req, res) => {
      const roomId = parsePositiveIntId(req.params.id, 'ID do quarto');
      const history = await db.all(
        `SELECT r.*, COALESCE(g.full_name, r.online_guest_name) as guest_name
         FROM reservations r
         LEFT JOIN guests g ON g.id = r.guest_id
         WHERE r.room_id = $1
         ORDER BY r.check_in_date DESC LIMIT 30`,
        [roomId],
      );
      res.json({ history });
    }),
  );

  app.post(
    '/api/rooms',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const {
        number,
        category_id,
        floor,
        location_wing,
        capacity,
        beds,
        price_per_night,
        status,
        features,
        photo_url,
        notes,
        area_sqm,
        bed_type,
        public_description,
        gallery,
      } = req.body;
      if (!number?.trim() || !category_id || price_per_night === undefined || price_per_night === null) {
        res.status(400).json({ error: 'Número do quarto, categoria e preço por noite são obrigatórios.' });
        return;
      }
      const catId = parsePositiveIntId(category_id, 'Categoria');
      const pricePerNight = parsePositiveNumber(price_per_night, 'Preço por noite');
      const existing = await db.get(`SELECT id FROM rooms WHERE number = $1`, [number.trim()]);
      if (existing) {
        res.status(409).json({ error: `Já existe um quarto com o número ${number}.` });
        return;
      }
      const categoryExists = await db.get(`SELECT id FROM room_categories WHERE id = $1`, [catId]);
      if (!categoryExists) {
        res.status(400).json({ error: 'Categoria de quarto inválida. Crie primeiro uma categoria em Configurações.' });
        return;
      }
      const areaVal =
        area_sqm !== undefined && area_sqm !== null && area_sqm !== ''
          ? Math.max(8, parseNonNegativeNumber(area_sqm, 'Área (m²)', 28))
          : null;
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO rooms (number, category_id, floor, location_wing, capacity, beds, price_per_night, status, features_json, photo_url, notes, area_sqm, bed_type, public_description, gallery_json)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
        [
          number.trim(),
          catId,
          Math.max(0, Math.round(parseNonNegativeNumber(floor, 'Andar', 1))),
          location_wing || 'Ala Principal',
          Math.max(1, Math.round(parseNonNegativeNumber(capacity, 'Capacidade', 2))),
          Math.max(1, Math.round(parseNonNegativeNumber(beds, 'Camas', 1))),
          pricePerNight,
          status || 'Disponível',
          JSON.stringify(features || []),
          sanitizeImageDataOrUrl(photo_url, ''),
          notes || '',
          areaVal,
          typeof bed_type === 'string' ? bed_type.trim() : '',
          typeof public_description === 'string' ? public_description.trim() : '',
          JSON.stringify(Array.isArray(gallery) ? gallery : []),
        ],
      );
      const id = Number(inserted!.id);
      await logAudit(req.authUser!, 'Criar Quarto', 'Quartos', id, `Quarto ${number} registado`);
      res.status(201).json({ id });
    }),
  );

  app.put(
    '/api/rooms/:id',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do quarto');
      const {
        number,
        category_id,
        floor,
        location_wing,
        capacity,
        beds,
        price_per_night,
        status,
        features,
        photo_url,
        notes,
        area_sqm,
        bed_type,
        public_description,
        gallery,
      } = req.body;
      if (!number?.trim() || !category_id || price_per_night === undefined || price_per_night === null) {
        res.status(400).json({ error: 'Número do quarto, categoria e preço por noite são obrigatórios.' });
        return;
      }
      const catId = parsePositiveIntId(category_id, 'Categoria');
      const pricePerNight = parsePositiveNumber(price_per_night, 'Preço por noite');
      const conflict = await db.get(`SELECT id FROM rooms WHERE number = $1 AND id != $2`, [String(number).trim(), id]);
      if (conflict) {
        res.status(409).json({ error: `Outro quarto já utiliza o número ${number}.` });
        return;
      }
      const areaVal =
        area_sqm !== undefined && area_sqm !== null && area_sqm !== ''
          ? Math.max(8, parseNonNegativeNumber(area_sqm, 'Área (m²)', 28))
          : null;
      const result = await db.run(
        `UPDATE rooms SET
          number = $1, category_id = $2, floor = $3, location_wing = $4, capacity = $5, beds = $6,
          price_per_night = $7, status = $8, features_json = $9, photo_url = $10, notes = $11,
          area_sqm = COALESCE($12, area_sqm),
          bed_type = COALESCE($13, bed_type),
          public_description = COALESCE($14, public_description),
          gallery_json = COALESCE($15, gallery_json),
          updated_at = $16
         WHERE id = $17`,
        [
          String(number).trim(),
          catId,
          Math.max(0, Math.round(parseNonNegativeNumber(floor, 'Andar', 1))),
          location_wing || 'Ala Principal',
          Math.max(1, Math.round(parseNonNegativeNumber(capacity, 'Capacidade', 2))),
          Math.max(1, Math.round(parseNonNegativeNumber(beds, 'Camas', 1))),
          pricePerNight,
          status || 'Disponível',
          JSON.stringify(features || []),
          sanitizeImageDataOrUrl(photo_url, ''),
          notes || '',
          areaVal,
          bed_type !== undefined ? String(bed_type || '').trim() : null,
          public_description !== undefined ? String(public_description || '').trim() : null,
          gallery !== undefined ? JSON.stringify(Array.isArray(gallery) ? gallery : []) : null,
          new Date().toISOString(),
          id,
        ],
      );
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Quarto não encontrado.' });
        return;
      }
      await logAudit(req.authUser!, 'Editar Quarto', 'Quartos', id, `Quarto ${number} atualizado (${status})`);
      res.json({ ok: true });
    }),
  );

  app.delete(
    '/api/rooms/:id',
    requireAuth,
    requirePermission('delete'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do quarto');
      const activeRes = await db.get(
        `SELECT id FROM reservations WHERE room_id = $1 AND status IN ('Pendente','Confirmada','Em hospedagem')`,
        [id],
      );
      const activeStay = await db.get(`SELECT id FROM stays WHERE room_id = $1 AND status = 'Ativa'`, [id]);
      if (activeRes || activeStay) {
        res.status(409).json({ error: 'Não é possível eliminar um quarto com reservas ativas ou hospedagem em curso.' });
        return;
      }
      const anyRes = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM reservations WHERE room_id = $1`, [id]);
      const anyStay = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM stays WHERE room_id = $1`, [id]);
      if ((anyRes?.c ?? 0) > 0 || (anyStay?.c ?? 0) > 0) {
        res.status(409).json({ error: 'Este quarto possui histórico de reservas ou estadias. Altere o estado para "Bloqueado" em vez de eliminar.' });
        return;
      }
      await db.run(`DELETE FROM rooms WHERE id = $1`, [id]);
      await logAudit(req.authUser!, 'Eliminar Quarto', 'Quartos', id, `Quarto #${id} eliminado`);
      res.json({ ok: true });
    }),
  );

  // ---------------- GUESTS ----------------
  app.get(
    '/api/guests',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const rows = await db.all(
        `SELECT g.*,
                g.id as guest_id,
                GREATEST(COALESCE(r_agg.total_res, 0), COALESCE(s_agg.total_stays, 0)) as total_stays,
                COALESCE(p_agg.total_spent, 0) as total_spent
         FROM guests g
         LEFT JOIN (
           SELECT rg.guest_id, COUNT(DISTINCT rg.reservation_id) as total_res
           FROM reservation_guests rg
           JOIN reservations r ON r.id = rg.reservation_id
           WHERE r.status NOT IN ('Cancelada', 'No-show')
           GROUP BY rg.guest_id
         ) r_agg ON r_agg.guest_id = g.id
         LEFT JOIN (
           SELECT sg.guest_id, COUNT(DISTINCT sg.stay_id) as total_stays
           FROM stay_guests sg
           GROUP BY sg.guest_id
         ) s_agg ON s_agg.guest_id = g.id
         LEFT JOIN (
           SELECT guest_id, SUM(amount) as total_spent
           FROM payments
           GROUP BY guest_id
         ) p_agg ON p_agg.guest_id = g.id
         ORDER BY g.id DESC`,
      );
      res.json({ guests: rows });
    }),
  );

  app.get(
    '/api/guests/lookup',
    requireAuth,
    asyncHandler(async (req, res) => {
      const { doc_number, q } = req.query as { doc_number?: string; q?: string };
      if (doc_number?.trim()) {
        const norm = doc_number.trim().replace(/\s+/g, '').toUpperCase();
        const match = await db.get(
          `SELECT *, id as guest_id FROM guests WHERE upper(regexp_replace(trim(doc_number), '\s+', '', 'g')) = $1 LIMIT 1`,
          [norm],
        );
        res.json({ guest: match || null, guests: match ? [match] : [] });
        return;
      }
      const search = (q || '').trim();
      if (!search) {
        const recent = await db.all(`SELECT *, id as guest_id FROM guests ORDER BY id DESC LIMIT 20`);
        res.json({ guest: null, guests: recent });
        return;
      }
      const like = `%${search.toLowerCase()}%`;
      const rows = await db.all(
        `SELECT *, id as guest_id FROM guests
         WHERE lower(full_name) LIKE $1
            OR lower(doc_number) LIKE $1
            OR lower(phone) LIKE $1
            OR lower(email) LIKE $1
            OR lower(guest_uid) LIKE $1
         ORDER BY id DESC LIMIT 25`,
        [like],
      );
      res.json({ guest: rows[0] || null, guests: rows });
    }),
  );

  app.get(
    '/api/guests/:id/details',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do hóspede');
      const guest = await db.get(`SELECT *, id as guest_id FROM guests WHERE id = $1`, [id]);
      if (!guest) {
        res.status(404).json({ error: 'Hóspede não encontrado.' });
        return;
      }
      const [reservations, stays, registrationCards, payments] = await Promise.all([
        db.all(
          `SELECT DISTINCT r.*, rm.number as room_number, rc.name as category_name,
                  rg.is_primary as is_primary_guest, rg.role as guest_role,
                  s.id as stay_id, s.stay_code
           FROM reservations r
           JOIN rooms rm ON rm.id = r.room_id
           JOIN room_categories rc ON rc.id = rm.category_id
           LEFT JOIN reservation_guests rg ON rg.reservation_id = r.id AND rg.guest_id = $1
           LEFT JOIN stays s ON s.reservation_id = r.id
           WHERE r.guest_id = $1 OR rg.guest_id = $1
           ORDER BY r.check_in_date DESC, r.id DESC`,
          [id],
        ),
        db.all(
          `SELECT DISTINCT s.*, rm.number as room_number, rc.name as category_name,
                  r.code as reservation_code,
                  sg.is_primary as is_primary_guest, sg.role as guest_role,
                  c.id as reg_card_id, c.reg_number
           FROM stays s
           JOIN rooms rm ON rm.id = s.room_id
           JOIN room_categories rc ON rc.id = rm.category_id
           LEFT JOIN reservations r ON r.id = s.reservation_id
           LEFT JOIN stay_guests sg ON sg.stay_id = s.id AND sg.guest_id = $1
           LEFT JOIN guest_registration_cards c ON c.stay_id = s.id
           WHERE s.primary_guest_id = $1 OR sg.guest_id = $1
           ORDER BY s.id DESC`,
          [id],
        ),
        db.all(
          `SELECT c.id, c.reg_number, c.guest_id, c.reservation_id, c.stay_id,
                  c.room_number, c.checkin_datetime, c.checkout_datetime, c.created_at,
                  r.code as reservation_code, s.stay_code
           FROM guest_registration_cards c
           LEFT JOIN reservations r ON r.id = c.reservation_id
           LEFT JOIN stays s ON s.id = c.stay_id
           WHERE c.guest_id = $1
              OR EXISTS (SELECT 1 FROM stay_guests sg WHERE sg.stay_id = c.stay_id AND sg.guest_id = $1)
           ORDER BY c.id DESC`,
          [id],
        ),
        db.all(
          `SELECT p.*, i.doc_number as invoice_number FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id WHERE p.guest_id = $1 ORDER BY p.payment_date DESC`,
          [id],
        ),
      ]);
      res.json({ guest, reservations, stays, registration_cards: registrationCards, payments });
    }),
  );

  app.post(
    '/api/guests',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const b = req.body;
      if (!b.full_name?.trim() || !b.doc_number?.trim() || !b.phone?.trim()) {
        res.status(400).json({ error: 'Nome completo, número do documento e contacto telefónico são obrigatórios.' });
        return;
      }
      const duplicate = await findDuplicateGuest(db, {
        doc_number: b.doc_number,
        email: b.email,
      });
      if (duplicate) {
        res.status(409).json({
          error:
            duplicate.reason === 'doc_number'
              ? `Já existe um hóspede cadastrado com este documento (${duplicate.doc_type}: ${duplicate.doc_number} — ${duplicate.full_name}, ID ${duplicate.guest_uid}).`
              : `Já existe um hóspede cadastrado com este e-mail (${duplicate.email} — ${duplicate.full_name}, ID ${duplicate.guest_uid}).`,
          existing_guest: { ...duplicate, guest_id: duplicate.id },
        });
        return;
      }

      const inserted = await db.get<{ id: number; guest_uid: string }>(
        `INSERT INTO guests (full_name, photo_url, gender, birth_date, nationality, doc_type, doc_number, phone, whatsapp, email, address, country, city, preferences, notes, is_vip)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id, guest_uid`,
        [
          b.full_name.trim(),
          sanitizeImageDataOrUrl(b.photo_url, ''),
          b.gender || '',
          b.birth_date || '',
          b.nationality || 'Angolana',
          b.doc_type || 'BI',
          b.doc_number.trim(),
          b.phone.trim(),
          b.whatsapp || b.phone.trim(),
          b.email || '',
          b.address || '',
          b.country || 'Angola',
          b.city || 'Luanda',
          b.preferences || '',
          b.notes || '',
          b.is_vip ? 1 : 0,
        ],
      );
      const id = Number(inserted!.id);
      await logAudit(req.authUser!, 'Criar Hóspede', 'Hóspedes', id, `Hóspede ${b.full_name} (${inserted!.guest_uid}) registado`);
      res.status(201).json({ id, guest_id: id, guest_uid: inserted!.guest_uid });
    }),
  );

  app.put(
    '/api/guests/:id',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do hóspede');
      const b = req.body;
      if (!b.full_name?.trim() || !b.doc_number?.trim() || !b.phone?.trim()) {
        res.status(400).json({ error: 'Nome completo, número do documento e contacto telefónico são obrigatórios.' });
        return;
      }
      const duplicate = await findDuplicateGuest(db, {
        doc_number: b.doc_number,
        email: b.email,
        excludeId: id,
      });
      if (duplicate) {
        res.status(409).json({
          error:
            duplicate.reason === 'doc_number'
              ? `Outro hóspede já utiliza este número de documento (${duplicate.full_name}, ID ${duplicate.guest_uid}).`
              : `Outro hóspede já utiliza este e-mail (${duplicate.full_name}, ID ${duplicate.guest_uid}).`,
          existing_guest: { ...duplicate, guest_id: duplicate.id },
        });
        return;
      }

      const result = await db.run(
        `UPDATE guests SET full_name=$1, photo_url=$2, gender=$3, birth_date=$4, nationality=$5, doc_type=$6, doc_number=$7, phone=$8, whatsapp=$9, email=$10, address=$11, country=$12, city=$13, preferences=$14, notes=$15, is_vip=$16 WHERE id=$17`,
        [
          b.full_name.trim(),
          sanitizeImageDataOrUrl(b.photo_url, ''),
          b.gender || '',
          b.birth_date || '',
          b.nationality || 'Angolana',
          b.doc_type || 'BI',
          b.doc_number.trim(),
          b.phone.trim(),
          b.whatsapp || '',
          b.email || '',
          b.address || '',
          b.country || 'Angola',
          b.city || '',
          b.preferences || '',
          b.notes || '',
          b.is_vip ? 1 : 0,
          id,
        ],
      );
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Hóspede não encontrado.' });
        return;
      }
      await logAudit(req.authUser!, 'Editar Hóspede', 'Hóspedes', id, `Dados de ${b.full_name} atualizados`);
      res.json({ ok: true });
    }),
  );

  app.delete(
    '/api/guests/:id',
    requireAuth,
    requirePermission('delete'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do hóspede');
      const hasRes = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM reservations WHERE guest_id = $1`, [id]);
      const hasResGuest = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM reservation_guests WHERE guest_id = $1`, [id]);
      const hasStay = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM stay_guests WHERE guest_id = $1`, [id]);
      if ((hasRes?.c ?? 0) > 0 || (hasResGuest?.c ?? 0) > 0 || (hasStay?.c ?? 0) > 0) {
        res.status(409).json({ error: 'Não é possível eliminar hóspedes com histórico de reservas ou hospedagens.' });
        return;
      }
      await db.run(`DELETE FROM guests WHERE id = $1`, [id]);
      await logAudit(req.authUser!, 'Eliminar Hóspede', 'Hóspedes', id, `Hóspede #${id} eliminado`);
      res.json({ ok: true });
    }),
  );

  // ---------------- RESERVATIONS & RECEPTION ----------------
  async function loadReservationEmailContext(
    reservationId: number,
  ): Promise<{
    reservationId: number;
    code: string;
    recipientEmail: string;
    recipientName: string;
    hotelName: string;
    hotelPhone: string;
    hotelEmail: string;
    roomLabel: string;
    checkInDate: string;
    checkOutDate: string;
    nights: number;
    totalAmountFormatted: string;
  } | null> {
    const row = await db.get<Record<string, unknown>>(
      `SELECT r.id, r.code, r.check_in_date, r.check_out_date, r.total_room_amount,
              rm.number as room_number, rc.name as category_name,
              COALESCE(g.full_name, r.online_guest_name) as guest_name,
              COALESCE(NULLIF(trim(g.email), ''), r.online_guest_email) as guest_email
       FROM reservations r
       JOIN rooms rm ON rm.id = r.room_id
       JOIN room_categories rc ON rc.id = rm.category_id
       LEFT JOIN guests g ON g.id = r.guest_id
       WHERE r.id = $1`,
      [reservationId],
    );
    if (!row) return null;
    const settings = await db.get<{
      hotel_name: string;
      phone: string;
      email: string;
      currency: string;
      exchange_rates_json: string;
    }>(`SELECT hotel_name, phone, email, currency, exchange_rates_json FROM hotel_settings WHERE id = 1`);
    const currency = settings?.currency || 'AOA';
    const rates = parseJson<Record<string, number>>(settings?.exchange_rates_json, { AOA: 1 });
    const rate = rates[currency] ?? 1;
    const converted = Number(row.total_room_amount || 0) * rate;
    const totalFormatted =
      currency === 'AOA'
        ? `${new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(Math.round(converted))} AOA`
        : new Intl.NumberFormat('pt-PT', { style: 'currency', currency }).format(converted);

    return {
      reservationId: Number(row.id),
      code: String(row.code),
      recipientEmail: String(row.guest_email || ''),
      recipientName: String(row.guest_name || ''),
      hotelName: settings?.hotel_name || 'Hotel',
      hotelPhone: settings?.phone || '',
      hotelEmail: settings?.email || '',
      roomLabel: `Quarto ${row.room_number} (${row.category_name})`,
      checkInDate: String(row.check_in_date),
      checkOutDate: String(row.check_out_date),
      nights: diffNights(String(row.check_in_date), String(row.check_out_date)),
      totalAmountFormatted: totalFormatted,
    };
  }

  app.get(
    '/api/reservations',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const rows = await db.all<Record<string, unknown>>(
        `SELECT r.*,
                g.guest_uid,
                COALESCE(g.full_name, r.online_guest_name) as guest_name,
                COALESCE(NULLIF(trim(g.phone), ''), r.online_guest_phone) as guest_phone,
                COALESCE(NULLIF(trim(g.email), ''), r.online_guest_email) as guest_email,
                COALESCE(NULLIF(trim(g.doc_type), ''), r.online_guest_doc_type) as guest_doc_type,
                COALESCE(NULLIF(trim(g.doc_number), ''), r.online_guest_doc_number) as guest_doc,
                COALESCE(NULLIF(trim(g.nationality), ''), r.online_guest_nationality) as guest_nationality,
                COALESCE(NULLIF(trim(g.address), ''), r.online_guest_address) as guest_address,
                rm.number as room_number, rc.name as category_name,
                s.id as stay_id, s.stay_code, s.status as stay_status,
                c.id as reg_card_id, c.reg_number,
                COALESCE((SELECT SUM(total_amount) FROM room_charges ch WHERE ch.reservation_id = r.id OR (s.id IS NOT NULL AND ch.stay_id = s.id)), 0) as charges_total
         FROM reservations r
         LEFT JOIN guests g ON g.id = r.guest_id
         JOIN rooms rm ON rm.id = r.room_id
         JOIN room_categories rc ON rc.id = rm.category_id
         LEFT JOIN stays s ON s.reservation_id = r.id
         LEFT JOIN guest_registration_cards c ON c.reservation_id = r.id OR (s.id IS NOT NULL AND c.stay_id = s.id)
         ORDER BY CASE WHEN r.status = 'Pendente' THEN 0 ELSE 1 END, r.check_in_date DESC, r.id DESC`,
      );
      const resIds = rows.map((r) => Number(r.id));
      const rgRows =
        resIds.length > 0
          ? await db.all<Record<string, unknown>>(
              `SELECT rg.reservation_id, rg.is_primary, rg.role, g.id, g.guest_uid, g.full_name, g.doc_type, g.doc_number, g.phone
               FROM reservation_guests rg
               JOIN guests g ON g.id = rg.guest_id
               WHERE rg.reservation_id = ANY($1::int[])
               ORDER BY rg.is_primary DESC, rg.id ASC`,
              [resIds],
            )
          : [];
      const guestsByRes = new Map<number, Array<Record<string, unknown>>>();
      for (const rg of rgRows) {
        const rid = Number(rg.reservation_id);
        const list = guestsByRes.get(rid) || [];
        list.push(rg);
        guestsByRes.set(rid, list);
      }
      const pendingOnlineCount = rows.filter(
        (r) => r.status === 'Pendente' && (r.channel === 'Online' || r.booking_source === 'Site Público'),
      ).length;
      res.json({
        reservations: rows.map((r) => ({
          ...r,
          companions: parseJson<string[]>(r.companions_json as string, []),
          linked_guests: guestsByRes.get(Number(r.id)) || [],
        })),
        pending_online_count: pendingOnlineCount,
      });
    }),
  );

  app.get(
    '/api/reservations/:id/history',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID da reserva');
      const [history, notifications] = await Promise.all([
        db.all<Record<string, unknown>>(
          `SELECT * FROM reservation_history WHERE reservation_id = $1 ORDER BY id DESC`,
          [id],
        ),
        db.all<Record<string, unknown>>(
          `SELECT * FROM reservation_notifications WHERE reservation_id = $1 ORDER BY id DESC`,
          [id],
        ),
      ]);
      res.json({ history, notifications });
    }),
  );

  app.get(
    '/api/reservations/:id/folio',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID da reserva');
      const reservation = await db.get<Record<string, unknown>>(
        `SELECT r.*,
                g.guest_uid,
                COALESCE(g.full_name, r.online_guest_name) as guest_name,
                COALESCE(NULLIF(trim(g.doc_type), ''), r.online_guest_doc_type) as doc_type,
                COALESCE(NULLIF(trim(g.doc_number), ''), r.online_guest_doc_number) as doc_number,
                COALESCE(NULLIF(trim(g.phone), ''), r.online_guest_phone) as phone,
                COALESCE(NULLIF(trim(g.email), ''), r.online_guest_email) as email,
                rm.number as room_number, rc.name as category_name
         FROM reservations r
         LEFT JOIN guests g ON g.id = r.guest_id
         JOIN rooms rm ON rm.id = r.room_id
         JOIN room_categories rc ON rc.id = rm.category_id
         WHERE r.id = $1`,
        [id],
      );
      if (!reservation) {
        res.status(404).json({ error: 'Reserva não encontrada.' });
        return;
      }
      const [stay, linkedGuests, regCard, history, notifications] = await Promise.all([
        db.get<Record<string, unknown>>(`SELECT * FROM stays WHERE reservation_id = $1 LIMIT 1`, [id]),
        db.all<Record<string, unknown>>(
          `SELECT rg.is_primary, rg.role, g.id, g.guest_uid, g.full_name, g.doc_type, g.doc_number, g.phone
           FROM reservation_guests rg JOIN guests g ON g.id = rg.guest_id
           WHERE rg.reservation_id = $1 ORDER BY rg.is_primary DESC, rg.id ASC`,
          [id],
        ),
        db.get<Record<string, unknown>>(
          `SELECT id, reg_number, checkin_datetime, checkout_datetime FROM guest_registration_cards WHERE reservation_id = $1 LIMIT 1`,
          [id],
        ),
        db.all<Record<string, unknown>>(
          `SELECT * FROM reservation_history WHERE reservation_id = $1 ORDER BY id DESC`,
          [id],
        ),
        db.all<Record<string, unknown>>(
          `SELECT * FROM reservation_notifications WHERE reservation_id = $1 ORDER BY id DESC`,
          [id],
        ),
      ]);
      const stayId = stay ? Number(stay.id) : null;
      const charges = await db.all(
        `SELECT * FROM room_charges WHERE reservation_id = $1 OR ($2::int IS NOT NULL AND stay_id = $2) ORDER BY id ASC`,
        [id, stayId],
      );
      const invoices = await db.all(
        `SELECT * FROM invoices WHERE reservation_id = $1 OR ($2::int IS NOT NULL AND stay_id = $2) ORDER BY id DESC`,
        [id, stayId],
      );
      const payments = await db.all(
        `SELECT * FROM payments WHERE reservation_id = $1 OR ($2::int IS NOT NULL AND stay_id = $2) ORDER BY id DESC`,
        [id, stayId],
      );
      res.json({
        reservation: {
          ...reservation,
          companions: parseJson<string[]>(reservation.companions_json as string, []),
          linked_guests: linkedGuests,
        },
        stay: stay || null,
        registration_card: regCard || null,
        charges,
        invoices,
        payments,
        history,
        notifications,
      });
    }),
  );

  app.post(
    '/api/reservations',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const b = req.body;
      if (!b.guest_id || !b.room_id || !b.check_in_date || !b.check_out_date) {
        res.status(400).json({ error: 'Hóspede, quarto e datas de entrada/saída são obrigatórios.' });
        return;
      }
      const guestId = parsePositiveIntId(b.guest_id, 'ID do hóspede');
      const roomId = parsePositiveIntId(b.room_id, 'ID do quarto');
      if (!isIsoDateString(b.check_in_date) || !isIsoDateString(b.check_out_date) || b.check_out_date <= b.check_in_date) {
        res.status(400).json({ error: 'As datas de entrada e saída devem ser válidas e a saída posterior à entrada.' });
        return;
      }

      const additionalGuestIds: number[] = Array.isArray(b.additional_guest_ids)
        ? b.additional_guest_ids.map((v: unknown) => parsePositiveIntId(v, 'ID do hóspede acompanhante'))
        : [];
      const discount = parseNonNegativeNumber(b.discount_amount, 'Desconto', 0);
      const depositPaid = parseNonNegativeNumber(b.deposit_paid, 'Sinal pago', 0);
      const adults = Math.max(1, Math.round(parseNonNegativeNumber(b.adults, 'Adultos', 1)));
      const children = Math.max(0, Math.round(parseNonNegativeNumber(b.children, 'Crianças', 0)));
      const nights = diffNights(b.check_in_date, b.check_out_date);
      const year = luandaToday().slice(0, 4);
      const status = b.status === 'Pendente' ? 'Pendente' : 'Confirmada';

      const { resId, code, roomNumber } = await withTransaction(async (tx) => {
        const room = await tx.get<{ id: number; number: string; price_per_night: number; status: string }>(
          `SELECT * FROM rooms WHERE id = $1 FOR UPDATE`,
          [roomId],
        );
        if (!room) {
          throw new HttpError(404, 'Quarto não encontrado.');
        }
        if (room.status === 'Em manutenção' || room.status === 'Bloqueado') {
          throw new HttpError(409, `O Quarto ${room.number} encontra-se atualmente "${room.status}".`);
        }
        const guestExists = await tx.get<{ id: number }>(`SELECT id FROM guests WHERE id = $1`, [guestId]);
        if (!guestExists) {
          throw new HttpError(404, 'Hóspede não encontrado.');
        }
        const overlap = await tx.get<{ code: string; check_in_date: string; check_out_date: string }>(
          `SELECT code, check_in_date, check_out_date FROM reservations
           WHERE room_id = $1 AND status IN ('Pendente', 'Confirmada', 'Em hospedagem')
           AND check_in_date < $2 AND check_out_date > $3 LIMIT 1`,
          [roomId, b.check_out_date, b.check_in_date],
        );
        if (overlap) {
          throw new HttpError(
            409,
            `Conflito de disponibilidade: Quarto ${room.number} já tem a reserva ${overlap.code} (${overlap.check_in_date} a ${overlap.check_out_date}).`,
          );
        }
        const stayOverlap = await tx.get<{ stay_code: string; expected_check_out_date: string }>(
          `SELECT stay_code, expected_check_out_date FROM stays
           WHERE room_id = $1 AND status = 'Ativa'
           AND substr(check_in_at, 1, 10) < $2 AND expected_check_out_date > $3 LIMIT 1`,
          [roomId, b.check_out_date, b.check_in_date],
        );
        if (stayOverlap) {
          throw new HttpError(
            409,
            `Conflito de disponibilidade: Quarto ${room.number} tem hospedagem ativa ${stayOverlap.stay_code} até ${stayOverlap.expected_check_out_date}.`,
          );
        }

        const nightlyRate = parseNonNegativeNumber(b.nightly_rate, 'Tarifa por noite', room.price_per_night);
        const totalRoom = Math.max(0, nights * nightlyRate - discount);

        const seqRow = await tx.get<{ next_id: number }>(`SELECT nextval('reservation_code_seq') as next_id`);
        const nextNum = Number(seqRow?.next_id ?? 1);
        const generatedCode = `RES-${year}-${String(nextNum).padStart(4, '0')}`;
        const inserted = await tx.get<{ id: number }>(
          `INSERT INTO reservations (code, guest_id, room_id, channel, check_in_date, check_out_date, adults, children, companions_json, status, nightly_rate, discount_amount, deposit_paid, total_room_amount, notes, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
          [
            generatedCode,
            guestId,
            roomId,
            b.channel || 'Presencial',
            b.check_in_date,
            b.check_out_date,
            adults,
            children,
            JSON.stringify(b.companions || []),
            status,
            nightlyRate,
            discount,
            depositPaid,
            totalRoom,
            b.notes || '',
            req.authUser!.full_name,
          ],
        );
        const createdId = Number(inserted!.id);
        await syncReservationGuests(tx, createdId, guestId, additionalGuestIds);

        if (room.status === 'Disponível' && b.check_in_date <= luandaDateOffset(2)) {
          await tx.run(`UPDATE rooms SET status = 'Reservado', updated_at = $1 WHERE id = $2`, [
            new Date().toISOString(),
            room.id,
          ]);
        }
        if (depositPaid > 0) {
          const docNum = await nextFormattedDocNumber('Nota de Pagamento', tx);
          const invRes = await tx.get<{ id: number }>(
            `INSERT INTO invoices (doc_number, doc_type, reservation_id, guest_id, issue_date, due_date, subtotal, discount_amount, tax_rate, tax_amount, total_amount, paid_amount, status, items_json, notes, created_by)
             VALUES ($1, 'Nota de Pagamento', $2, $3, $4, $5, $6, 0, 0, 0, $7, $8, 'Pago', $9, $10, $11) RETURNING id`,
            [
              docNum,
              createdId,
              guestId,
              luandaToday(),
              luandaToday(),
              depositPaid,
              depositPaid,
              depositPaid,
              JSON.stringify([
                {
                  description: `Sinal de Reserva ${generatedCode} (Quarto ${room.number})`,
                  quantity: 1,
                  unit_price: depositPaid,
                  total: depositPaid,
                },
              ]),
              `Sinal registado na criação da reserva ${generatedCode}`,
              req.authUser!.full_name,
            ],
          );
          await tx.run(
            `INSERT INTO payments (invoice_id, reservation_id, guest_id, amount, method, reference, payment_date, notes, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              Number(invRes!.id),
              createdId,
              guestId,
              depositPaid,
              b.payment_method || 'Multicaixa',
              generatedCode,
              luandaToday(),
              'Sinal de reserva',
              req.authUser!.full_name,
            ],
          );
          await tx.run(
            `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, reference_type, reference_id, created_by)
             VALUES ('Receita', 'Hospedagem', $1, $2, $3, $4, 'Pago', $5, 'reservation', $6, $7)`,
            [
              `Sinal reserva ${generatedCode} - Quarto ${room.number}`,
              depositPaid,
              luandaToday(),
              luandaToday(),
              b.payment_method || 'Multicaixa',
              createdId,
              req.authUser!.full_name,
            ],
          );
        }
        return { resId: createdId, code: generatedCode, roomNumber: room.number };
      });

      await logAudit(req.authUser!, 'Criar Reserva', 'Reservas', resId, `Reserva ${code} criada no Quarto ${roomNumber}`);
      res.status(201).json({ id: resId, code });
    }),
  );

  app.put(
    '/api/reservations/:id',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID da reserva');
      const b = req.body;
      if (!isIsoDateString(b.check_in_date) || !isIsoDateString(b.check_out_date) || b.check_out_date <= b.check_in_date) {
        res.status(400).json({ error: 'As datas de entrada e saída devem ser válidas e a saída posterior à entrada.' });
        return;
      }
      const hasGuestId = b.guest_id !== undefined && b.guest_id !== null && b.guest_id !== '' && Number(b.guest_id) > 0;
      const guestId = hasGuestId ? parsePositiveIntId(b.guest_id, 'ID do hóspede') : null;
      const targetRoomId = parsePositiveIntId(b.room_id, 'ID do quarto');
      const additionalGuestIds: number[] | null = Array.isArray(b.additional_guest_ids)
        ? b.additional_guest_ids.map((v: unknown) => parsePositiveIntId(v, 'ID do hóspede acompanhante'))
        : null;
      const nightlyRate = parseNonNegativeNumber(b.nightly_rate, 'Tarifa por noite');
      const discount = parseNonNegativeNumber(b.discount_amount, 'Desconto', 0);
      const adults = Math.max(1, Math.round(parseNonNegativeNumber(b.adults, 'Adultos', 1)));
      const children = Math.max(0, Math.round(parseNonNegativeNumber(b.children, 'Crianças', 0)));
      const nights = diffNights(b.check_in_date, b.check_out_date);
      const totalRoom = Math.max(0, nights * nightlyRate - discount);
      const nowIso = new Date().toISOString();

      await withTransaction(async (tx) => {
        const existing = await tx.get<{
          id: number;
          room_id: number;
          guest_id: number | null;
          status: string;
          check_in_date: string;
          check_out_date: string;
          online_guest_name: string;
          online_guest_phone: string;
          online_guest_email: string;
          online_guest_doc_type: string;
          online_guest_doc_number: string;
          online_guest_nationality: string;
          online_guest_address: string;
        }>(
          `SELECT id, room_id, guest_id, status, check_in_date, check_out_date,
                  online_guest_name, online_guest_phone, online_guest_email,
                  online_guest_doc_type, online_guest_doc_number, online_guest_nationality, online_guest_address
           FROM reservations WHERE id = $1 FOR UPDATE`,
          [id],
        );
        if (!existing) {
          throw new HttpError(404, 'Reserva não encontrada.');
        }
        const effectiveGuestId = guestId ?? existing.guest_id ?? null;
        if (!effectiveGuestId && !existing.online_guest_name && !b.online_guest_name) {
          throw new HttpError(400, 'Associe um hóspede ou mantenha os dados do solicitante online.');
        }
        const targetRoom = await tx.get<{ id: number; number: string; status: string }>(
          `SELECT id, number, status FROM rooms WHERE id = $1 FOR UPDATE`,
          [targetRoomId],
        );
        if (!targetRoom) {
          throw new HttpError(404, 'Quarto selecionado não encontrado.');
        }
        if (targetRoom.status === 'Em manutenção' || targetRoom.status === 'Bloqueado') {
          throw new HttpError(409, `Quarto ${targetRoom.number} está indisponível (${targetRoom.status}).`);
        }
        const openMaint = await tx.get<{ id: number }>(
          `SELECT id FROM maintenance_tickets WHERE room_id = $1 AND status IN ('Aberto', 'Em Progresso') LIMIT 1`,
          [targetRoomId],
        );
        if (openMaint) {
          throw new HttpError(409, `Quarto ${targetRoom.number} possui ordem de manutenção em aberto.`);
        }
        const overlap = await tx.get<{ code: string; check_in_date: string; check_out_date: string }>(
          `SELECT code, check_in_date, check_out_date FROM reservations
           WHERE room_id = $1 AND id != $2 AND status IN ('Pendente', 'Confirmada', 'Em hospedagem')
           AND check_in_date < $3 AND check_out_date > $4 LIMIT 1`,
          [targetRoomId, id, b.check_out_date, b.check_in_date],
        );
        if (overlap) {
          throw new HttpError(
            409,
            `Conflito de disponibilidade com reserva ${overlap.code} (${overlap.check_in_date} a ${overlap.check_out_date}).`,
          );
        }
        const stayOverlap = await tx.get<{ stay_code: string; expected_check_out_date: string }>(
          `SELECT stay_code, expected_check_out_date FROM stays
           WHERE room_id = $1 AND (reservation_id IS NULL OR reservation_id != $2) AND status = 'Ativa'
           AND substr(check_in_at, 1, 10) < $3 AND expected_check_out_date > $4 LIMIT 1`,
          [targetRoomId, id, b.check_out_date, b.check_in_date],
        );
        if (stayOverlap) {
          throw new HttpError(
            409,
            `Conflito de disponibilidade com hospedagem ativa ${stayOverlap.stay_code} até ${stayOverlap.expected_check_out_date}.`,
          );
        }

        const nextStatus = b.status || existing.status;
        await tx.run(
          `UPDATE reservations SET
             guest_id=$1, room_id=$2, channel=$3, check_in_date=$4, check_out_date=$5,
             adults=$6, children=$7, companions_json=$8, status=$9, nightly_rate=$10,
             discount_amount=$11, total_room_amount=$12, notes=$13,
             online_guest_name=$14, online_guest_phone=$15, online_guest_email=$16,
             online_guest_doc_type=$17, online_guest_doc_number=$18, online_guest_nationality=$19,
             online_guest_address=$20, updated_at=$21
           WHERE id=$22`,
          [
            effectiveGuestId,
            targetRoomId,
            b.channel,
            b.check_in_date,
            b.check_out_date,
            adults,
            children,
            JSON.stringify(b.companions || []),
            nextStatus,
            nightlyRate,
            discount,
            totalRoom,
            b.notes || '',
            typeof b.online_guest_name === 'string' ? b.online_guest_name.trim() : existing.online_guest_name,
            typeof b.online_guest_phone === 'string' ? b.online_guest_phone.trim() : existing.online_guest_phone,
            typeof b.online_guest_email === 'string' ? b.online_guest_email.trim().toLowerCase() : existing.online_guest_email,
            typeof b.online_guest_doc_type === 'string' ? b.online_guest_doc_type.trim() : existing.online_guest_doc_type,
            typeof b.online_guest_doc_number === 'string' ? b.online_guest_doc_number.trim() : existing.online_guest_doc_number,
            typeof b.online_guest_nationality === 'string' ? b.online_guest_nationality.trim() : existing.online_guest_nationality,
            typeof b.online_guest_address === 'string' ? b.online_guest_address.trim() : existing.online_guest_address,
            nowIso,
            id,
          ],
        );
        if (effectiveGuestId) {
          if (additionalGuestIds !== null) {
            await syncReservationGuests(tx, id, effectiveGuestId, additionalGuestIds);
          } else {
            const curCompanions = await tx.all<{ guest_id: number }>(
              `SELECT guest_id FROM reservation_guests WHERE reservation_id = $1 AND is_primary = FALSE`,
              [id],
            );
            await syncReservationGuests(tx, id, effectiveGuestId, curCompanions.map((c) => c.guest_id));
          }
        }

        if (existing.room_id !== targetRoomId) {
          const otherActive = await tx.get<{ id: number }>(
            `SELECT id FROM reservations WHERE room_id = $1 AND id != $2 AND status IN ('Confirmada', 'Pendente') AND check_in_date <= $3 LIMIT 1`,
            [existing.room_id, id, luandaDateOffset(2)],
          );
          if (!otherActive) {
            await tx.run(`UPDATE rooms SET status = 'Disponível', updated_at = $1 WHERE id = $2 AND status = 'Reservado'`, [
              nowIso,
              existing.room_id,
            ]);
          }
          if (targetRoom.status === 'Disponível' && b.check_in_date <= luandaDateOffset(2) && !['Cancelada', 'Recusada', 'No-show'].includes(nextStatus)) {
            await tx.run(`UPDATE rooms SET status = 'Reservado', updated_at = $1 WHERE id = $2`, [nowIso, targetRoomId]);
          }
        }

        await recordReservationHistory(tx, {
          reservationId: id,
          action: 'Editada',
          previousStatus: existing.status,
          newStatus: nextStatus,
          details: `Reserva atualizada: Quarto ${targetRoom.number}, ${b.check_in_date} a ${b.check_out_date}.`,
          actorType: 'Funcionário',
          actorId: req.authUser!.id,
          actorName: req.authUser!.full_name,
        });
      });
      await logAudit(req.authUser!, 'Editar Reserva', 'Reservas', id, `Reserva #${id} atualizada`);
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/reservations/:id/action',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID da reserva');
      const { action, reason } = req.body as {
        action: 'confirm' | 'reject' | 'cancel' | 'no_show' | 'send_confirmation';
        reason?: string;
      };
      if (!['confirm', 'reject', 'cancel', 'no_show', 'send_confirmation'].includes(action)) {
        res.status(400).json({ error: 'Ação de reserva inválida.' });
        return;
      }

      const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
      if (action === 'reject' && trimmedReason.length < 3) {
        res.status(400).json({ error: 'Informe o motivo da recusa da reserva (mínimo 3 caracteres).' });
        return;
      }

      const nowIso = new Date().toISOString();

      if (action === 'confirm') {
        const confirmOut = await withTransaction(async (tx) => {
          const resRow = await tx.get<{
            id: number;
            code: string;
            guest_id: number | null;
            room_id: number;
            check_in_date: string;
            check_out_date: string;
            status: string;
            online_guest_name: string;
            online_guest_nationality: string;
            online_guest_doc_type: string;
            online_guest_doc_number: string;
            online_guest_phone: string;
            online_guest_email: string;
            online_guest_address: string;
            online_guest_country: string;
            online_guest_city: string;
            special_requests: string;
          }>(`SELECT * FROM reservations WHERE id = $1 FOR UPDATE`, [id]);

          if (!resRow) {
            throw new HttpError(404, 'Reserva não encontrada.');
          }
          if (resRow.status === 'Confirmada') {
            return {
              code: resRow.code,
              alreadyConfirmed: true,
              guestId: resRow.guest_id,
              guestUid: '',
              guestAction: 'already_linked' as const,
            };
          }
          if (['Recusada', 'Cancelada', 'No-show', 'Em hospedagem', 'Concluída'].includes(resRow.status)) {
            throw new HttpError(409, `Não é possível confirmar uma reserva no estado "${resRow.status}".`);
          }

          const room = await tx.get<{ id: number; number: string; status: string }>(
            `SELECT id, number, status FROM rooms WHERE id = $1 FOR UPDATE`,
            [resRow.room_id],
          );
          if (!room) {
            throw new HttpError(404, 'Quarto associado à reserva não encontrado.');
          }
          if (room.status === 'Em manutenção' || room.status === 'Bloqueado') {
            throw new HttpError(409, `O Quarto ${room.number} encontra-se atualmente "${room.status}".`);
          }
          const openMaint = await tx.get<{ id: number }>(
            `SELECT id FROM maintenance_tickets WHERE room_id = $1 AND status IN ('Aberto', 'Em Progresso') LIMIT 1`,
            [resRow.room_id],
          );
          if (openMaint) {
            throw new HttpError(409, `O Quarto ${room.number} possui ordem de manutenção em aberto.`);
          }

          const overlap = await tx.get<{ code: string; check_in_date: string; check_out_date: string }>(
            `SELECT code, check_in_date, check_out_date FROM reservations
             WHERE room_id = $1 AND id != $2 AND status IN ('Confirmada', 'Em hospedagem')
             AND check_in_date < $3 AND check_out_date > $4 LIMIT 1`,
            [resRow.room_id, id, resRow.check_out_date, resRow.check_in_date],
          );
          if (overlap) {
            throw new HttpError(
              409,
              `Conflito de disponibilidade: Quarto ${room.number} já possui a reserva confirmada ${overlap.code} (${overlap.check_in_date} a ${overlap.check_out_date}).`,
            );
          }

          const stayOverlap = await tx.get<{ stay_code: string; expected_check_out_date: string }>(
            `SELECT stay_code, expected_check_out_date FROM stays
             WHERE room_id = $1 AND status = 'Ativa'
             AND substr(check_in_at, 1, 10) < $2 AND expected_check_out_date > $3 LIMIT 1`,
            [resRow.room_id, resRow.check_out_date, resRow.check_in_date],
          );
          if (stayOverlap) {
            throw new HttpError(
              409,
              `Conflito de disponibilidade: Quarto ${room.number} tem hospedagem ativa ${stayOverlap.stay_code} até ${stayOverlap.expected_check_out_date}.`,
            );
          }

          const guestSync = await resolveOrCreateGuestForReservation(tx, resRow);

          await tx.run(
            `UPDATE reservations
             SET status = 'Confirmada', confirmed_at = $1, reviewed_by = $2, reviewed_at = $3, updated_at = $4
             WHERE id = $5`,
            [nowIso, req.authUser!.full_name, nowIso, nowIso, id],
          );

          if (room.status === 'Disponível' && resRow.check_in_date <= luandaDateOffset(2)) {
            await tx.run(`UPDATE rooms SET status = 'Reservado', updated_at = $1 WHERE id = $2`, [nowIso, room.id]);
          }

          const guestDetail =
            guestSync.action === 'reused_existing'
              ? `Hóspede existente reutilizado (${guestSync.guestUid}, correspondência por ${guestSync.matchedBy}).`
              : guestSync.action === 'created_new'
                ? `Novo hóspede criado automaticamente (${guestSync.guestUid}, origem: Reserva Online).`
                : `Hóspede associado (${guestSync.guestUid}).`;

          await recordReservationHistory(tx, {
            reservationId: id,
            action: 'Confirmada',
            previousStatus: resRow.status,
            newStatus: 'Confirmada',
            details: `Reserva confirmada no Quarto ${room.number}. ${guestDetail}`,
            actorType: 'Funcionário',
            actorId: req.authUser!.id,
            actorName: req.authUser!.full_name,
          });

          return {
            code: resRow.code,
            alreadyConfirmed: false,
            guestId: guestSync.guestId,
            guestUid: guestSync.guestUid,
            guestAction: guestSync.action,
          };
        });

        let emailNotification: { status: string; sent: boolean; message: string } | null = null;
        if (!confirmOut.alreadyConfirmed) {
          const emailCtx = await loadReservationEmailContext(id);
          if (emailCtx && emailCtx.recipientEmail) {
            const dispatch = await dispatchReservationEmail('booking_confirmed', emailCtx);
            if (dispatch.sent) {
              await db.run(`UPDATE reservations SET confirmation_sent_at = $1 WHERE id = $2`, [nowIso, id]);
            }
            emailNotification = {
              status: dispatch.status,
              sent: dispatch.sent,
              message: dispatch.sent ? `Confirmação enviada para ${emailCtx.recipientEmail}.` : dispatch.errorMessage,
            };
          }
          await logAudit(
            req.authUser!,
            'Confirmar Reserva',
            'Reservas',
            id,
            `Reserva ${confirmOut.code} confirmada (${confirmOut.guestAction})`,
          );
        }

        res.json({
          ok: true,
          guest_id: confirmOut.guestId,
          guest_uid: confirmOut.guestUid,
          guest_action: confirmOut.guestAction,
          email_notification: emailNotification,
        });
        return;
      }

      if (action === 'reject' || action === 'cancel' || action === 'no_show') {
        const nextStatus = action === 'reject' ? 'Recusada' : action === 'no_show' ? 'No-show' : 'Cancelada';
        const resMeta = await withTransaction(async (tx) => {
          const resRow = await tx.get<{ id: number; code: string; room_id: number; status: string }>(
            `SELECT id, code, room_id, status FROM reservations WHERE id = $1 FOR UPDATE`,
            [id],
          );
          if (!resRow) {
            throw new HttpError(404, 'Reserva não encontrada.');
          }
          if (resRow.status === 'Em hospedagem' || resRow.status === 'Concluída') {
            throw new HttpError(409, 'Não é possível alterar uma reserva já em hospedagem ou concluída.');
          }
          if (action === 'reject' && resRow.status !== 'Pendente') {
            throw new HttpError(409, 'Apenas reservas pendentes podem ser recusadas. Utilize Cancelar para reservas confirmadas.');
          }

          await tx.run(
            `UPDATE reservations
             SET status = $1,
                 rejection_reason = CASE WHEN $2 = 'Recusada' THEN $3 ELSE rejection_reason END,
                 rejected_at = CASE WHEN $2 = 'Recusada' THEN $4 ELSE rejected_at END,
                 cancellation_reason = CASE WHEN $2 = 'Cancelada' THEN $3 ELSE cancellation_reason END,
                 cancelled_at = CASE WHEN $2 = 'Cancelada' THEN $4 ELSE cancelled_at END,
                 reviewed_by = $5,
                 reviewed_at = $4,
                 updated_at = $4
             WHERE id = $6`,
            [nextStatus, nextStatus, trimmedReason, nowIso, req.authUser!.full_name, id],
          );

          const otherActive = await tx.get<{ id: number }>(
            `SELECT id FROM reservations WHERE room_id = $1 AND id != $2 AND status IN ('Confirmada', 'Pendente') AND check_in_date <= $3 LIMIT 1`,
            [resRow.room_id, id, luandaDateOffset(2)],
          );
          if (!otherActive) {
            await tx.run(`UPDATE rooms SET status = 'Disponível', updated_at = $1 WHERE id = $2 AND status = 'Reservado'`, [
              nowIso,
              resRow.room_id,
            ]);
          }

          await recordReservationHistory(tx, {
            reservationId: id,
            action: nextStatus,
            previousStatus: resRow.status,
            newStatus: nextStatus,
            reason: trimmedReason,
            details: trimmedReason ? `Motivo: ${trimmedReason}` : `Estado alterado para ${nextStatus}.`,
            actorType: 'Funcionário',
            actorId: req.authUser!.id,
            actorName: req.authUser!.full_name,
          });

          return resRow;
        });

        let emailNotification: { status: string; sent: boolean; message: string } | null = null;
        if (action === 'reject' || action === 'cancel') {
          const emailCtx = await loadReservationEmailContext(id);
          if (emailCtx && emailCtx.recipientEmail) {
            const evt: ReservationEmailEvent = action === 'reject' ? 'booking_rejected' : 'booking_cancelled';
            const dispatch = await dispatchReservationEmail(evt, { ...emailCtx, reason: trimmedReason });
            emailNotification = {
              status: dispatch.status,
              sent: dispatch.sent,
              message: dispatch.sent ? `Notificação enviada para ${emailCtx.recipientEmail}.` : dispatch.errorMessage,
            };
          }
        }

        await logAudit(
          req.authUser!,
          action === 'reject' ? 'Recusar Reserva' : action === 'no_show' ? 'Registar No-show' : 'Cancelar Reserva',
          'Reservas',
          id,
          `Reserva ${resMeta.code} marcada como ${nextStatus}${trimmedReason ? ` (${trimmedReason})` : ''}`,
        );
        res.json({ ok: true, email_notification: emailNotification });
        return;
      }

      // action === 'send_confirmation'
      const emailCtx = await loadReservationEmailContext(id);
      if (!emailCtx) {
        res.status(404).json({ error: 'Reserva não encontrada.' });
        return;
      }
      const dispatch = await dispatchReservationEmail('booking_confirmed', emailCtx);
      if (dispatch.sent) {
        await db.run(`UPDATE reservations SET confirmation_sent_at = $1 WHERE id = $2`, [nowIso, id]);
        await logAudit(
          req.authUser!,
          'Enviar Confirmação',
          'Reservas',
          id,
          `Confirmação enviada por e-mail para ${emailCtx.recipientEmail} (${emailCtx.code})`,
        );
      } else {
        await logAudit(
          req.authUser!,
          'Tentativa Envio Confirmação',
          'Reservas',
          id,
          `Envio não concluído (${dispatch.status}): ${dispatch.errorMessage}`,
        );
      }
      res.json({
        ok: dispatch.sent,
        email_notification: {
          status: dispatch.status,
          sent: dispatch.sent,
          message: dispatch.sent ? `E-mail enviado para ${emailCtx.recipientEmail}.` : dispatch.errorMessage,
        },
      });
    }),
  );

  // ---------------- STAYS (HOSPEDAGENS) ----------------
  app.get(
    '/api/stays',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const rows = await db.all<Record<string, unknown>>(
        `SELECT s.*,
                g.guest_uid as primary_guest_uid,
                g.full_name as primary_guest_name,
                g.doc_type as primary_guest_doc_type,
                g.doc_number as primary_guest_doc,
                g.phone as primary_guest_phone,
                g.nationality as primary_guest_nationality,
                rm.number as room_number,
                rc.name as category_name,
                r.code as reservation_code,
                c.id as reg_card_id,
                c.reg_number,
                COALESCE((SELECT SUM(total_amount) FROM room_charges ch WHERE ch.stay_id = s.id OR (s.reservation_id IS NOT NULL AND ch.reservation_id = s.reservation_id)), 0) as charges_total
         FROM stays s
         JOIN guests g ON g.id = s.primary_guest_id
         JOIN rooms rm ON rm.id = s.room_id
         JOIN room_categories rc ON rc.id = rm.category_id
         LEFT JOIN reservations r ON r.id = s.reservation_id
         LEFT JOIN guest_registration_cards c ON c.stay_id = s.id
         ORDER BY CASE WHEN s.status = 'Ativa' THEN 0 ELSE 1 END, s.id DESC`,
      );
      const stayIds = rows.map((s) => Number(s.id));
      const sgRows =
        stayIds.length > 0
          ? await db.all<Record<string, unknown>>(
              `SELECT sg.stay_id, sg.is_primary, sg.role, g.id, g.guest_uid, g.full_name, g.doc_type, g.doc_number, g.phone
               FROM stay_guests sg
               JOIN guests g ON g.id = sg.guest_id
               WHERE sg.stay_id = ANY($1::int[])
               ORDER BY sg.is_primary DESC, sg.id ASC`,
              [stayIds],
            )
          : [];
      const guestsByStay = new Map<number, Array<Record<string, unknown>>>();
      for (const sg of sgRows) {
        const sid = Number(sg.stay_id);
        const list = guestsByStay.get(sid) || [];
        list.push(sg);
        guestsByStay.set(sid, list);
      }
      res.json({
        stays: rows.map((s) => ({
          ...s,
          stay_guests: guestsByStay.get(Number(s.id)) || [],
        })),
      });
    }),
  );

  app.get(
    '/api/stays/:id/folio',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID da hospedagem');
      const stay = await db.get<Record<string, unknown>>(
        `SELECT s.*, g.guest_uid as primary_guest_uid, g.full_name as primary_guest_name, g.doc_type, g.doc_number, g.phone, g.email,
                rm.number as room_number, rc.name as category_name, r.code as reservation_code
         FROM stays s
         JOIN guests g ON g.id = s.primary_guest_id
         JOIN rooms rm ON rm.id = s.room_id
         JOIN room_categories rc ON rc.id = rm.category_id
         LEFT JOIN reservations r ON r.id = s.reservation_id
         WHERE s.id = $1`,
        [id],
      );
      if (!stay) {
        res.status(404).json({ error: 'Hospedagem não encontrada.' });
        return;
      }
      const resId = stay.reservation_id ? Number(stay.reservation_id) : null;
      const [guests, regCard, charges, invoices, payments] = await Promise.all([
        db.all(
          `SELECT sg.is_primary, sg.role, g.id, g.guest_uid, g.full_name, g.doc_type, g.doc_number, g.phone
           FROM stay_guests sg JOIN guests g ON g.id = sg.guest_id
           WHERE sg.stay_id = $1 ORDER BY sg.is_primary DESC, sg.id ASC`,
          [id],
        ),
        db.get(
          `SELECT id, reg_number, checkin_datetime, checkout_datetime FROM guest_registration_cards WHERE stay_id = $1 LIMIT 1`,
          [id],
        ),
        db.all(
          `SELECT * FROM room_charges WHERE stay_id = $1 OR ($2::int IS NOT NULL AND reservation_id = $2) ORDER BY id ASC`,
          [id, resId],
        ),
        db.all(
          `SELECT * FROM invoices WHERE stay_id = $1 OR ($2::int IS NOT NULL AND reservation_id = $2) ORDER BY id DESC`,
          [id, resId],
        ),
        db.all(
          `SELECT * FROM payments WHERE stay_id = $1 OR ($2::int IS NOT NULL AND reservation_id = $2) ORDER BY id DESC`,
          [id, resId],
        ),
      ]);
      res.json({ stay, guests, registration_card: regCard || null, charges, invoices, payments });
    }),
  );

  // CHECK-IN (Cenário A: com reserva | Cenário B: walk-in direto sem reserva)
  app.post(
    '/api/reception/checkin',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const {
        reservation_id,
        guest_id,
        room_id,
        expected_check_out_date,
        adults,
        children,
        additional_guest_ids,
        doc_type,
        doc_number,
        nationality,
        phone,
        email,
        companions,
        nightly_rate,
        discount_amount,
        deposit_now,
        payment_method,
        notes,
      } = req.body;

      const hasReservation = reservation_id !== undefined && reservation_id !== null && reservation_id !== '';
      const depNow = parseNonNegativeNumber(deposit_now, 'Sinal no check-in', 0);
      const extraGuestIds: number[] = Array.isArray(additional_guest_ids)
        ? additional_guest_ids.map((v: unknown) => parsePositiveIntId(v, 'ID do hóspede acompanhante'))
        : [];
      const today = luandaToday();
      const nowIso = new Date().toISOString();

      const result = await withTransaction(async (tx) => {
        if (hasReservation) {
          const reservationId = parsePositiveIntId(reservation_id, 'ID da reserva');
          await tx.run(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`checkin:res:${reservationId}`]);

          const resRow = await tx.get<{
            id: number;
            code: string;
            guest_id: number | null;
            room_id: number;
            check_in_date: string;
            check_out_date: string;
            adults: number;
            children: number;
            companions_json: string;
            status: string;
            nightly_rate: number;
            discount_amount: number;
            deposit_paid: number;
            total_room_amount: number;
            notes: string;
            online_guest_name: string;
            online_guest_nationality: string;
            online_guest_doc_type: string;
            online_guest_doc_number: string;
            online_guest_phone: string;
            online_guest_email: string;
            online_guest_address: string;
            online_guest_country: string;
            online_guest_city: string;
            special_requests: string;
          }>(`SELECT * FROM reservations WHERE id = $1 FOR UPDATE`, [reservationId]);
          if (!resRow) {
            throw new HttpError(404, 'Reserva não encontrada.');
          }
          if (
            resRow.status === 'Em hospedagem' ||
            resRow.status === 'Concluída' ||
            resRow.status === 'Recusada' ||
            resRow.status === 'Cancelada' ||
            resRow.status === 'No-show'
          ) {
            throw new HttpError(409, `Reserva ${resRow.code} está no estado "${resRow.status}".`);
          }
          const existingStay = await tx.get<{ id: number }>(
            `SELECT id FROM stays WHERE reservation_id = $1 LIMIT 1`,
            [reservationId],
          );
          if (existingStay) {
            throw new HttpError(409, `Já existe uma hospedagem registada para a reserva ${resRow.code}.`);
          }

          let primaryGuestId = resRow.guest_id ? Number(resRow.guest_id) : null;
          if (!primaryGuestId) {
            const resolved = await resolveOrCreateGuestForReservation(tx, resRow);
            primaryGuestId = resolved.guestId;
          }

          const targetRoomId = room_id ? parsePositiveIntId(room_id, 'ID do quarto') : resRow.room_id;
          const room = await tx.get<{
            id: number;
            number: string;
            status: string;
            capacity: number;
            price_per_night: number;
            category_name: string;
          }>(
            `SELECT rm.*, rc.name as category_name FROM rooms rm JOIN room_categories rc ON rc.id = rm.category_id WHERE rm.id = $1 FOR UPDATE OF rm`,
            [targetRoomId],
          );
          if (!room) {
            throw new HttpError(404, 'Quarto atribuído não encontrado.');
          }
          if (room.status === 'Ocupado' || room.status === 'Em manutenção' || room.status === 'Bloqueado') {
            throw new HttpError(409, `O Quarto ${room.number} está "${room.status}" e não pode receber check-in.`);
          }
          const activeRoomStay = await tx.get<{ stay_code: string }>(
            `SELECT stay_code FROM stays WHERE room_id = $1 AND status = 'Ativa' LIMIT 1`,
            [targetRoomId],
          );
          if (activeRoomStay) {
            throw new HttpError(409, `O Quarto ${room.number} já tem a hospedagem ativa ${activeRoomStay.stay_code}.`);
          }
          const openMaint = await tx.get<{ id: number }>(
            `SELECT id FROM maintenance_tickets WHERE room_id = $1 AND status IN ('Aberto', 'Em Progresso') LIMIT 1`,
            [targetRoomId],
          );
          if (openMaint) {
            throw new HttpError(409, `O Quarto ${room.number} possui ordem de manutenção em aberto.`);
          }

          if (targetRoomId !== resRow.room_id) {
            const overlap = await tx.get<{ code: string; check_in_date: string; check_out_date: string }>(
              `SELECT code, check_in_date, check_out_date FROM reservations
               WHERE room_id = $1 AND id != $2 AND status IN ('Pendente', 'Confirmada', 'Em hospedagem')
               AND check_in_date < $3 AND check_out_date > $4 LIMIT 1`,
              [targetRoomId, resRow.id, resRow.check_out_date, resRow.check_in_date],
            );
            if (overlap) {
              throw new HttpError(
                409,
                `O Quarto ${room.number} tem conflito com a reserva ${overlap.code} (${overlap.check_in_date} a ${overlap.check_out_date}).`,
              );
            }
          }

          if (doc_number) {
            const dup = await findDuplicateGuest(tx, { doc_number: String(doc_number), excludeId: primaryGuestId });
            if (dup) {
              throw new HttpError(
                409,
                `O número de documento informado já pertence ao hóspede ${dup.full_name} (${dup.guest_uid}).`,
              );
            }
            await tx.run(
              `UPDATE guests SET doc_type = $1, doc_number = $2, nationality = COALESCE($3, nationality), phone = COALESCE(NULLIF($4, ''), phone), email = COALESCE(NULLIF($5, ''), email) WHERE id = $6`,
              [doc_type || 'BI', String(doc_number).trim(), nationality || null, phone || '', email || '', primaryGuestId],
            );
          }

          const companionsJson = companions !== undefined ? JSON.stringify(companions) : resRow.companions_json || '[]';
          const stayAdults = adults !== undefined ? Math.max(1, Number(adults)) : resRow.adults;
          const stayChildren = children !== undefined ? Math.max(0, Number(children)) : resRow.children;
          const totalDeposit = Number(resRow.deposit_paid || 0) + depNow;

          await tx.run(
            `UPDATE reservations SET room_id = $1, status = 'Em hospedagem', actual_check_in = $2, adults = $3, children = $4, companions_json = $5, deposit_paid = deposit_paid + $6, notes = COALESCE($7, notes), updated_at = $8 WHERE id = $9`,
            [targetRoomId, nowIso, stayAdults, stayChildren, companionsJson, depNow, notes ?? null, nowIso, resRow.id],
          );
          if (targetRoomId !== resRow.room_id) {
            await tx.run(`UPDATE rooms SET status = 'Disponível', updated_at = $1 WHERE id = $2 AND status = 'Reservado'`, [
              nowIso,
              resRow.room_id,
            ]);
          }
          await tx.run(`UPDATE rooms SET status = 'Ocupado', updated_at = $1 WHERE id = $2`, [nowIso, targetRoomId]);

          const existingResGuests = await tx.all<{ guest_id: number }>(
            `SELECT guest_id FROM reservation_guests WHERE reservation_id = $1 AND is_primary = FALSE`,
            [resRow.id],
          );
          const mergedExtraGuests =
            extraGuestIds.length > 0 ? extraGuestIds : existingResGuests.map((g) => g.guest_id);

          if (extraGuestIds.length > 0) {
            await syncReservationGuests(tx, resRow.id, primaryGuestId, extraGuestIds);
          }

          const seqRow = await tx.get<{ next_id: number }>(`SELECT nextval('stay_code_seq') as next_id`);
          const stayCode = `EST-${today.slice(0, 4)}-${String(Number(seqRow?.next_id ?? 1)).padStart(4, '0')}`;
          const stayInserted = await tx.get<{ id: number }>(
            `INSERT INTO stays (
              stay_code, reservation_id, primary_guest_id, room_id, status,
              check_in_at, expected_check_out_date, adults, children,
              nightly_rate, discount_amount, deposit_paid, total_room_amount, notes, created_by, created_at, updated_at
            ) VALUES ($1, $2, $3, $4, 'Ativa', $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
            [
              stayCode,
              resRow.id,
              primaryGuestId,
              targetRoomId,
              nowIso,
              resRow.check_out_date,
              stayAdults,
              stayChildren,
              resRow.nightly_rate,
              resRow.discount_amount,
              totalDeposit,
              resRow.total_room_amount,
              notes ?? resRow.notes ?? '',
              req.authUser!.full_name,
              nowIso,
              nowIso,
            ],
          );
          const stayId = Number(stayInserted!.id);
          await syncStayGuests(tx, stayId, primaryGuestId, mergedExtraGuests);

          const nights = diffNights(resRow.check_in_date, resRow.check_out_date);
          const regCard = await ensureRegistrationCardForStay(tx, {
            stayId,
            reservationId: resRow.id,
            guestId: primaryGuestId,
            roomNumber: room.number,
            categoryName: room.category_name,
            roomCapacity: room.capacity,
            adults: stayAdults,
            children: stayChildren,
            checkInAtIso: nowIso,
            expectedCheckOutDate: resRow.check_out_date,
            nights,
            nightlyRate: resRow.nightly_rate,
            paymentMethod: payment_method,
            receptionistName: req.authUser!.full_name,
          });

          await recordReservationHistory(tx, {
            reservationId: resRow.id,
            action: 'Check-in Realizado',
            previousStatus: resRow.status,
            newStatus: 'Em hospedagem',
            details: `Check-in realizado no Quarto ${room.number} (${stayCode}) com ficha ${String(regCard.reg_number || '')}.`,
            actorType: 'Funcionário',
            actorId: req.authUser!.id,
            actorName: req.authUser!.full_name,
          });

          if (depNow > 0) {
            const docNum = await nextFormattedDocNumber('Recibo', tx);
            const invRes = await tx.get<{ id: number }>(
              `INSERT INTO invoices (doc_number, doc_type, reservation_id, stay_id, guest_id, issue_date, due_date, subtotal, discount_amount, tax_rate, tax_amount, total_amount, paid_amount, status, items_json, notes, created_by)
               VALUES ($1, 'Recibo', $2, $3, $4, $5, $6, $7, 0, 0, 0, $8, $9, 'Pago', $10, $11, $12) RETURNING id`,
              [
                docNum,
                resRow.id,
                stayId,
                primaryGuestId,
                today,
                today,
                depNow,
                depNow,
                depNow,
                JSON.stringify([
                  {
                    description: `Sinal Check-in Reserva ${resRow.code} - Quarto ${room.number}`,
                    quantity: 1,
                    unit_price: depNow,
                    total: depNow,
                  },
                ]),
                'Sinal recebido no ato de check-in',
                req.authUser!.full_name,
              ],
            );
            await tx.run(
              `INSERT INTO payments (invoice_id, reservation_id, stay_id, guest_id, amount, method, reference, payment_date, notes, created_by)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
              [
                Number(invRes!.id),
                resRow.id,
                stayId,
                primaryGuestId,
                depNow,
                payment_method || 'Multicaixa',
                resRow.code,
                today,
                'Pagamento no check-in',
                req.authUser!.full_name,
              ],
            );
            await tx.run(
              `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, reference_type, reference_id, created_by)
               VALUES ('Receita', 'Hospedagem', $1, $2, $3, $4, 'Pago', $5, 'stay', $6, $7)`,
              [
                `Check-in ${resRow.code} (Quarto ${room.number})`,
                depNow,
                today,
                today,
                payment_method || 'Multicaixa',
                stayId,
                req.authUser!.full_name,
              ],
            );
          }

          return {
            resId: resRow.id,
            resCode: resRow.code,
            stayId,
            stayCode,
            roomNumber: room.number,
            regCard,
          };
        }

        // CENÁRIO B: CHECK-IN DIRETO SEM RESERVA PRÉVIA (WALK-IN)
        const primaryGuestId = parsePositiveIntId(guest_id, 'ID do hóspede');
        const targetRoomId = parsePositiveIntId(room_id, 'ID do quarto');
        const checkOutDate = expected_check_out_date || luandaDateOffset(1);
        if (!isIsoDateString(checkOutDate) || checkOutDate <= today) {
          throw new HttpError(400, 'A data prevista de saída deve ser posterior à data de hoje.');
        }

        await tx.run(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`checkin:room:${targetRoomId}`]);

        const guestRow = await tx.get<{ id: number; full_name: string }>(`SELECT id, full_name FROM guests WHERE id = $1`, [
          primaryGuestId,
        ]);
        if (!guestRow) {
          throw new HttpError(404, 'Hóspede não encontrado.');
        }
        const room = await tx.get<{
          id: number;
          number: string;
          status: string;
          capacity: number;
          price_per_night: number;
          category_name: string;
        }>(
          `SELECT rm.*, rc.name as category_name FROM rooms rm JOIN room_categories rc ON rc.id = rm.category_id WHERE rm.id = $1 FOR UPDATE OF rm`,
          [targetRoomId],
        );
        if (!room) {
          throw new HttpError(404, 'Quarto não encontrado.');
        }
        if (room.status !== 'Disponível') {
          throw new HttpError(409, `O Quarto ${room.number} está "${room.status}" e não está disponível para check-in direto.`);
        }
        const activeRoomStay = await tx.get<{ stay_code: string }>(
          `SELECT stay_code FROM stays WHERE room_id = $1 AND status = 'Ativa' LIMIT 1`,
          [targetRoomId],
        );
        if (activeRoomStay) {
          throw new HttpError(409, `O Quarto ${room.number} já tem a hospedagem ativa ${activeRoomStay.stay_code}.`);
        }
        const openMaint = await tx.get<{ id: number }>(
          `SELECT id FROM maintenance_tickets WHERE room_id = $1 AND status IN ('Aberto', 'Em Progresso') LIMIT 1`,
          [targetRoomId],
        );
        if (openMaint) {
          throw new HttpError(409, `O Quarto ${room.number} possui ordem de manutenção em aberto.`);
        }
        const overlap = await tx.get<{ code: string; check_in_date: string; check_out_date: string }>(
          `SELECT code, check_in_date, check_out_date FROM reservations
           WHERE room_id = $1 AND status IN ('Pendente', 'Confirmada', 'Em hospedagem')
           AND check_in_date < $2 AND check_out_date > $3 LIMIT 1`,
          [targetRoomId, checkOutDate, today],
        );
        if (overlap) {
          throw new HttpError(
            409,
            `Quarto ${room.number} possui reserva incompatível (${overlap.code}: ${overlap.check_in_date} a ${overlap.check_out_date}).`,
          );
        }

        if (doc_number) {
          const dup = await findDuplicateGuest(tx, { doc_number: String(doc_number), excludeId: primaryGuestId });
          if (dup) {
            throw new HttpError(
              409,
              `O número de documento informado já pertence ao hóspede ${dup.full_name} (${dup.guest_uid}).`,
            );
          }
          await tx.run(
            `UPDATE guests SET doc_type = $1, doc_number = $2, nationality = COALESCE($3, nationality), phone = COALESCE(NULLIF($4, ''), phone), email = COALESCE(NULLIF($5, ''), email) WHERE id = $6`,
            [doc_type || 'BI', String(doc_number).trim(), nationality || null, phone || '', email || '', primaryGuestId],
          );
        }

        const nights = diffNights(today, checkOutDate);
        const rate = parseNonNegativeNumber(nightly_rate, 'Tarifa por noite', room.price_per_night);
        const discount = parseNonNegativeNumber(discount_amount, 'Desconto', 0);
        const totalRoom = Math.max(0, nights * rate - discount);
        const stayAdults = Math.max(1, Math.round(parseNonNegativeNumber(adults, 'Adultos', 1)));
        const stayChildren = Math.max(0, Math.round(parseNonNegativeNumber(children, 'Crianças', 0)));

        const seqRow = await tx.get<{ next_id: number }>(`SELECT nextval('stay_code_seq') as next_id`);
        const stayCode = `EST-${today.slice(0, 4)}-${String(Number(seqRow?.next_id ?? 1)).padStart(4, '0')}`;

        await tx.run(`UPDATE rooms SET status = 'Ocupado', updated_at = $1 WHERE id = $2`, [nowIso, targetRoomId]);

        const stayInserted = await tx.get<{ id: number }>(
          `INSERT INTO stays (
            stay_code, reservation_id, primary_guest_id, room_id, status,
            check_in_at, expected_check_out_date, adults, children,
            nightly_rate, discount_amount, deposit_paid, total_room_amount, notes, created_by, created_at, updated_at
          ) VALUES ($1, NULL, $2, $3, 'Ativa', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
          [
            stayCode,
            primaryGuestId,
            targetRoomId,
            nowIso,
            checkOutDate,
            stayAdults,
            stayChildren,
            rate,
            discount,
            depNow,
            totalRoom,
            notes || 'Check-in direto (Walk-in)',
            req.authUser!.full_name,
            nowIso,
            nowIso,
          ],
        );
        const stayId = Number(stayInserted!.id);
        await syncStayGuests(tx, stayId, primaryGuestId, extraGuestIds);

        const regCard = await ensureRegistrationCardForStay(tx, {
          stayId,
          reservationId: null,
          guestId: primaryGuestId,
          roomNumber: room.number,
          categoryName: room.category_name,
          roomCapacity: room.capacity,
          adults: stayAdults,
          children: stayChildren,
          checkInAtIso: nowIso,
          expectedCheckOutDate: checkOutDate,
          nights,
          nightlyRate: rate,
          paymentMethod: payment_method,
          receptionistName: req.authUser!.full_name,
        });

        if (depNow > 0) {
          const docNum = await nextFormattedDocNumber('Recibo', tx);
          const invRes = await tx.get<{ id: number }>(
            `INSERT INTO invoices (doc_number, doc_type, reservation_id, stay_id, guest_id, issue_date, due_date, subtotal, discount_amount, tax_rate, tax_amount, total_amount, paid_amount, status, items_json, notes, created_by)
             VALUES ($1, 'Recibo', NULL, $2, $3, $4, $5, $6, 0, 0, 0, $7, $8, 'Pago', $9, $10, $11) RETURNING id`,
            [
              docNum,
              stayId,
              primaryGuestId,
              today,
              today,
              depNow,
              depNow,
              depNow,
              JSON.stringify([
                {
                  description: `Sinal Check-in Direto ${stayCode} - Quarto ${room.number}`,
                  quantity: 1,
                  unit_price: depNow,
                  total: depNow,
                },
              ]),
              'Sinal recebido no ato de check-in direto',
              req.authUser!.full_name,
            ],
          );
          await tx.run(
            `INSERT INTO payments (invoice_id, reservation_id, stay_id, guest_id, amount, method, reference, payment_date, notes, created_by)
             VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              Number(invRes!.id),
              stayId,
              primaryGuestId,
              depNow,
              payment_method || 'Multicaixa',
              stayCode,
              today,
              'Pagamento no check-in direto',
              req.authUser!.full_name,
            ],
          );
          await tx.run(
            `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, reference_type, reference_id, created_by)
             VALUES ('Receita', 'Hospedagem', $1, $2, $3, $4, 'Pago', $5, 'stay', $6, $7)`,
            [
              `Check-in direto ${stayCode} (Quarto ${room.number})`,
              depNow,
              today,
              today,
              payment_method || 'Multicaixa',
              stayId,
              req.authUser!.full_name,
            ],
          );
        }

        return {
          resId: null,
          resCode: null,
          stayId,
          stayCode,
          roomNumber: room.number,
          regCard,
        };
      });

      await logAudit(
        req.authUser!,
        'Check-in Realizado',
        'Receção',
        result.stayId,
        `Check-in ${result.stayCode}${result.resCode ? ` (${result.resCode})` : ' (Direto)'} no Quarto ${result.roomNumber} · Ficha ${String(result.regCard.reg_number || '')}`,
      );
      res.json({
        ok: true,
        stay_id: result.stayId,
        stay_code: result.stayCode,
        room_number: result.roomNumber,
        registration_card: result.regCard,
      });
    }),
  );

  // CHECK-OUT (Cenário C: suporta stay_id ou reservation_id)
  app.post(
    '/api/reception/checkout',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const {
        stay_id,
        reservation_id,
        extra_discount,
        extra_charge_desc,
        extra_charge_amount,
        payment_amount,
        payment_method,
        notes,
        send_to_housekeeping,
      } = req.body;

      if (!stay_id && !reservation_id) {
        res.status(400).json({ error: 'Informe stay_id ou reservation_id para concluir o check-out.' });
        return;
      }

      const parsedStayId = stay_id ? parsePositiveIntId(stay_id, 'ID da hospedagem') : null;
      const parsedResId = reservation_id ? parsePositiveIntId(reservation_id, 'ID da reserva') : null;
      const extraDiscount = parseNonNegativeNumber(extra_discount, 'Desconto extra', 0);
      const extraChargeAmt = parseNonNegativeNumber(extra_charge_amount, 'Taxa extra', 0);
      const paidNow = parseNonNegativeNumber(payment_amount, 'Valor do pagamento', 0);
      const today = luandaToday();

      const checkoutResult = await withTransaction(async (tx) => {
        const stayRow = parsedStayId
          ? await tx.get<{
              id: number;
              stay_code: string;
              reservation_id: number | null;
              primary_guest_id: number;
              room_id: number;
              room_number: string;
              status: string;
              check_in_at: string;
              expected_check_out_date: string;
              nightly_rate: number;
              discount_amount: number;
              deposit_paid: number;
            }>(
              `SELECT s.*, rm.number as room_number FROM stays s JOIN rooms rm ON rm.id = s.room_id WHERE s.id = $1 FOR UPDATE OF s`,
              [parsedStayId],
            )
          : await tx.get<{
              id: number;
              stay_code: string;
              reservation_id: number | null;
              primary_guest_id: number;
              room_id: number;
              room_number: string;
              status: string;
              check_in_at: string;
              expected_check_out_date: string;
              nightly_rate: number;
              discount_amount: number;
              deposit_paid: number;
            }>(
              `SELECT s.*, rm.number as room_number FROM stays s JOIN rooms rm ON rm.id = s.room_id WHERE s.reservation_id = $1 FOR UPDATE OF s`,
              [parsedResId],
            );

        if (!stayRow) {
          throw new HttpError(404, 'Hospedagem não encontrada.');
        }
        if (stayRow.status !== 'Ativa') {
          throw new HttpError(409, 'Apenas hospedagens ativas podem efetuar check-out.');
        }

        const checkInDate = stayRow.check_in_at.slice(0, 10);
        const nights = diffNights(checkInDate, stayRow.expected_check_out_date);
        const settings = await tx.get<{ tax_rate: number }>(`SELECT tax_rate FROM hotel_settings WHERE id = 1`);
        const taxRate = settings?.tax_rate ?? 14;

        if (extraChargeAmt > 0 && extra_charge_desc?.trim()) {
          await tx.run(
            `INSERT INTO room_charges (reservation_id, stay_id, room_id, source, description, quantity, unit_price, total_amount, created_by)
             VALUES ($1, $2, $3, 'Outros Serviços', $4, 1, $5, $6, $7)`,
            [
              stayRow.reservation_id,
              stayRow.id,
              stayRow.room_id,
              extra_charge_desc.trim(),
              extraChargeAmt,
              extraChargeAmt,
              req.authUser!.full_name,
            ],
          );
        }

        const charges = await tx.all<{
          description: string;
          quantity: number;
          unit_price: number;
          total_amount: number;
        }>(
          `SELECT * FROM room_charges WHERE stay_id = $1 OR ($2::int IS NOT NULL AND reservation_id = $2)`,
          [stayRow.id, stayRow.reservation_id],
        );

        const roomGross = nights * stayRow.nightly_rate;
        const totalDiscount = stayRow.discount_amount + extraDiscount;
        const chargesSum = charges.reduce((s, c) => s + c.total_amount, 0);
        const subtotal = Math.max(0, roomGross + chargesSum - totalDiscount);
        const taxAmount = Math.round(subtotal * (taxRate / 100));
        const grandTotal = subtotal + taxAmount;

        const totalPaid = Math.min(grandTotal, stayRow.deposit_paid + paidNow);
        const invStatus = totalPaid >= grandTotal ? 'Pago' : totalPaid > 0 ? 'Parcial' : 'Pendente';

        const items = [
          {
            description: `Hospedagem Quarto ${stayRow.room_number} (${nights} noite${nights > 1 ? 's' : ''})`,
            quantity: nights,
            unit_price: stayRow.nightly_rate,
            total: roomGross,
          },
          ...charges.map((c) => ({
            description: c.description,
            quantity: c.quantity,
            unit_price: c.unit_price,
            total: c.total_amount,
          })),
        ];

        const docNumber = await nextFormattedDocNumber('Fatura', tx);
        const invRes = await tx.get<{ id: number }>(
          `INSERT INTO invoices (doc_number, doc_type, reservation_id, stay_id, guest_id, issue_date, due_date, subtotal, discount_amount, tax_rate, tax_amount, total_amount, paid_amount, status, items_json, notes, created_by)
           VALUES ($1, 'Fatura', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
          [
            docNumber,
            stayRow.reservation_id,
            stayRow.id,
            stayRow.primary_guest_id,
            today,
            today,
            roomGross + chargesSum,
            totalDiscount,
            taxRate,
            taxAmount,
            grandTotal,
            totalPaid,
            invStatus,
            JSON.stringify(items),
            notes || `Fatura de encerramento da hospedagem ${stayRow.stay_code}`,
            req.authUser!.full_name,
          ],
        );
        const invoiceId = Number(invRes!.id);

        if (paidNow > 0) {
          await tx.run(
            `INSERT INTO payments (invoice_id, reservation_id, stay_id, guest_id, amount, method, reference, payment_date, notes, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              invoiceId,
              stayRow.reservation_id,
              stayRow.id,
              stayRow.primary_guest_id,
              paidNow,
              payment_method || 'Multicaixa',
              docNumber,
              today,
              `Liquidação Check-out ${stayRow.stay_code}`,
              req.authUser!.full_name,
            ],
          );
          await tx.run(
            `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, reference_type, reference_id, created_by)
             VALUES ('Receita', 'Hospedagem', $1, $2, $3, $4, 'Pago', $5, 'invoice', $6, $7)`,
            [
              `Check-out ${stayRow.stay_code} · Fatura ${docNumber}`,
              paidNow,
              today,
              today,
              payment_method || 'Multicaixa',
              invoiceId,
              req.authUser!.full_name,
            ],
          );
        }

        const nowIso = new Date().toISOString();
        await tx.run(
          `UPDATE stays SET status = 'Concluída', check_out_at = $1, discount_amount = $2, deposit_paid = $3, updated_at = $4 WHERE id = $5`,
          [nowIso, totalDiscount, totalPaid, nowIso, stayRow.id],
        );
        if (stayRow.reservation_id) {
          await tx.run(
            `UPDATE reservations SET status = 'Concluída', actual_check_out = $1, discount_amount = $2, updated_at = $3 WHERE id = $4`,
            [nowIso, totalDiscount, nowIso, stayRow.reservation_id],
          );
        }

        const outLocal = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Africa/Luanda',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(new Date(nowIso));
        const [outDatePart, outTimePart] = outLocal.split(',').map((s) => s.trim());
        const checkOutDisplay = outDatePart ? `${outDatePart.replace(/\//g, ' / ')}  ${outTimePart || '12:00'}` : nowIso;

        await tx.run(
          `UPDATE guest_registration_cards
           SET checkout_datetime = $1, key_returned = 1, checkout_verified_by = $2, updated_at = $3
           WHERE stay_id = $4`,
          [checkOutDisplay, req.authUser!.full_name, nowIso, stayRow.id],
        );

        const openMaint = await tx.get<{ id: number }>(
          `SELECT id FROM maintenance_tickets WHERE room_id = $1 AND status IN ('Aberto', 'Em Progresso') LIMIT 1`,
          [stayRow.room_id],
        );
        const nextRoomStatus = openMaint
          ? 'Em manutenção'
          : send_to_housekeeping
            ? 'Em limpeza'
            : 'Disponível';

        await tx.run(`UPDATE rooms SET status = $1, updated_at = $2 WHERE id = $3`, [
          nextRoomStatus,
          nowIso,
          stayRow.room_id,
        ]);

        if (send_to_housekeeping && !openMaint) {
          await tx.run(
            `INSERT INTO housekeeping_tasks (room_id, task_type, status, priority, scheduled_date, notes)
             VALUES ($1, 'Limpeza Check-out', 'Pendente', 'Urgente', $2, $3)`,
            [stayRow.room_id, today, `Gerada automaticamente no check-out da hospedagem ${stayRow.stay_code}.`],
          );
        }

        const createdInvoiceRow = await tx.get<Record<string, unknown>>(
          `SELECT i.*, g.full_name as guest_name, g.doc_number as guest_doc, r.code as reservation_code
           FROM invoices i
           LEFT JOIN guests g ON g.id = i.guest_id
           LEFT JOIN reservations r ON r.id = i.reservation_id
           WHERE i.id = $1`,
          [invoiceId],
        );

        return {
          invoiceId,
          docNumber,
          grandTotal,
          stayCode: stayRow.stay_code,
          stayId: stayRow.id,
          roomStatus: nextRoomStatus,
          invoice: createdInvoiceRow ? { ...createdInvoiceRow, items } : undefined,
        };
      });

      await logAudit(
        req.authUser!,
        'Check-out Concluído',
        'Receção',
        checkoutResult.stayId,
        `Check-out ${checkoutResult.stayCode} · Fatura ${checkoutResult.docNumber} (${checkoutResult.grandTotal} AOA) · Quarto -> ${checkoutResult.roomStatus}`,
      );
      res.json({
        ok: true,
        stay_id: checkoutResult.stayId,
        invoice_id: checkoutResult.invoiceId,
        doc_number: checkoutResult.docNumber,
        grand_total: checkoutResult.grandTotal,
        room_status: checkoutResult.roomStatus,
        invoice: checkoutResult.invoice,
      });
    }),
  );

  app.post(
    '/api/reception/charges',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const { reservation_id, stay_id, source, description, quantity, unit_price } = req.body;
      if (!stay_id && !reservation_id) {
        res.status(400).json({ error: 'Informe a hospedagem ou reserva ativa.' });
        return;
      }
      if (!String(description || '').trim()) {
        res.status(400).json({ error: 'Descrição do consumo é obrigatória.' });
        return;
      }

      const stayRow = stay_id
        ? await db.get<{ id: number; reservation_id: number | null; room_id: number; status: string }>(
            `SELECT id, reservation_id, room_id, status FROM stays WHERE id = $1`,
            [parsePositiveIntId(stay_id, 'ID da hospedagem')],
          )
        : await db.get<{ id: number; reservation_id: number | null; room_id: number; status: string }>(
            `SELECT id, reservation_id, room_id, status FROM stays WHERE reservation_id = $1`,
            [parsePositiveIntId(reservation_id, 'ID da reserva')],
          );

      if (!stayRow || stayRow.status !== 'Ativa') {
        res.status(400).json({ error: 'Só é possível lançar consumos em hospedagens ativas.' });
        return;
      }
      const qty = parsePositiveNumber(quantity ?? 1, 'Quantidade');
      const price = parseNonNegativeNumber(unit_price, 'Preço unitário', 0);
      const total = qty * price;
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO room_charges (reservation_id, stay_id, room_id, source, description, quantity, unit_price, total_amount, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [
          stayRow.reservation_id,
          stayRow.id,
          stayRow.room_id,
          source || 'Outros Serviços',
          String(description).trim(),
          qty,
          price,
          total,
          req.authUser!.full_name,
        ],
      );
      const id = Number(inserted!.id);
      await logAudit(req.authUser!, 'Lançar Consumo', 'Receção', id, `${String(description).trim()} (${total} AOA)`);
      res.status(201).json({ id });
    }),
  );
}
