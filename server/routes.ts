import crypto from 'node:crypto';
import type { Express } from 'express';
import {
  asyncHandler,
  authenticateCredentials,
  clearSessionCookie,
  getDbUserById,
  requireAuth,
  requirePermission,
  setSessionCookie,
  signAuthToken,
  type AuthRequest,
} from './auth.ts';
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
import type { NotificationItem, UserPermissions, UserRole } from '../src/types/hms.ts';

function sanitizeUrl(url: string | undefined, fallback = ''): string {
  if (!url) return fallback;
  const trimmed = url.trim();
  if (trimmed.startsWith('/')) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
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
      const settings = await db.get<{ hotel_name: string; currency: string; timezone: string }>(
        `SELECT hotel_name, currency, timezone FROM hotel_settings WHERE id = 1`,
      );
      res.json({
        needsSetup: (countRow?.c ?? 0) === 0,
        hotelName: settings?.hotel_name || 'Aurelia HMS',
        currency: settings?.currency || 'AOA',
        timezone: settings?.timezone || 'Africa/Luanda',
      });
    }),
  );

  app.post(
    '/api/auth/setup',
    asyncHandler(async (req, res) => {
      const countRow = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM users`);
      if ((countRow?.c ?? 0) > 0) {
        res.status(409).json({ error: 'A conta Superadministrador inicial já foi configurada.' });
        return;
      }
      const { full_name, email, password } = req.body as {
        full_name?: string;
        email?: string;
        password?: string;
      };
      if (!full_name?.trim() || !email?.trim() || !password || password.length < 6) {
        res.status(400).json({ error: 'Preencha o nome completo, email válido e palavra-passe (mínimo 6 caracteres).' });
        return;
      }

      await seedInitialHotelData();
      const perms = ROLE_DEFAULT_PERMISSIONS.Superadministrador;
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO users (full_name, email, password_hash, role, permissions_json, is_active, avatar_url)
         VALUES ($1, $2, $3, $4, $5, 1, $6) RETURNING id`,
        [
          full_name.trim(),
          email.trim().toLowerCase(),
          hashPassword(password),
          'Superadministrador',
          JSON.stringify(perms),
          '/src/assets/images/avatar_director_1797092826807.jpg',
        ],
      );

      const userId = Number(inserted!.id);
      const user = (await getDbUserById(userId))!;
      const token = signAuthToken(userId);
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
      const user = await authenticateCredentials(email, password);
      if (!user) {
        res.status(401).json({ error: 'Credenciais inválidas ou conta desativada.' });
        return;
      }
      const token = signAuthToken(user.id);
      setSessionCookie(req, res, token);
      await logAudit(user, 'Início de Sessão', 'Autenticação', user.id, `Sessão iniciada por ${user.email}`);
      res.json({ token, user });
    }),
  );

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
    res.json({ user: req.authUser });
  });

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
        await tx.run(`UPDATE users SET password_hash = $1 WHERE id = $2`, [hashPassword(newPassword), userRow.id]);
        await tx.run(`UPDATE password_resets SET used = 1 WHERE id = $1`, [resetRow.id]);
      });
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
      await db.run(`UPDATE users SET password_hash = $1 WHERE id = $2`, [hashPassword(newPassword), req.authUser!.id]);
      await logAudit(req.authUser!, 'Alteração de Senha', 'Autenticação', req.authUser!.id, 'Senha alterada pelo próprio utilizador');
      res.json({ message: 'Palavra-passe atualizada com sucesso.' });
    }),
  );

  // ---------------- NOTIFICATIONS & DASHBOARD ----------------
  async function buildNotifications(): Promise<NotificationItem[]> {
    const today = luandaToday();
    const alerts: NotificationItem[] = [];

    const checkInsToday = await db.all<{ code: string; full_name: string; room_number: string }>(
      `SELECT r.code, g.full_name, rm.number as room_number FROM reservations r
       JOIN guests g ON g.id = r.guest_id JOIN rooms rm ON rm.id = r.room_id
       WHERE r.check_in_date = $1 AND r.status IN ('Pendente', 'Confirmada')`,
      [today],
    );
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

    const checkOutsToday = await db.all<{ code: string; full_name: string; room_number: string }>(
      `SELECT r.code, g.full_name, rm.number as room_number FROM reservations r
       JOIN guests g ON g.id = r.guest_id JOIN rooms rm ON rm.id = r.room_id
       WHERE r.check_out_date <= $1 AND r.status = 'Check-in'`,
      [today],
    );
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

    const recentRes = await db.all<{ code: string; status: string; full_name: string; created_at: string }>(
      `SELECT r.code, r.status, g.full_name, r.created_at FROM reservations r
       JOIN guests g ON g.id = r.guest_id WHERE r.status IN ('Pendente', 'Cancelada') ORDER BY r.id DESC LIMIT 4`,
    );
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

    const pendingInvoices = await db.all<{
      doc_number: string;
      total_amount: number;
      paid_amount: number;
      issue_date: string;
    }>(
      `SELECT doc_number, total_amount, paid_amount, issue_date FROM invoices WHERE status IN ('Pendente', 'Parcial') ORDER BY id DESC LIMIT 5`,
    );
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

    const overdueBills = await db.all<{ id: number; description: string; amount: number; due_date: string }>(
      `SELECT id, description, amount, due_date FROM financial_transactions WHERE status = 'Atrasado' OR (status = 'Pendente' AND due_date < $1)`,
      [today],
    );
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

    const maintRooms = await db.all<{ id: number; number: string; notes: string }>(
      `SELECT id, number, notes FROM rooms WHERE status = 'Em manutenção'`,
    );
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

    const lowStock = await db.all<{ id: number; name: string; quantity: number; min_stock: number; unit: string }>(
      `SELECT id, name, quantity, min_stock, unit FROM stock_items WHERE quantity <= min_stock`,
    );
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

    const cleaningTasks = await db.all<{ id: number; room_number: string; task_type: string; priority: string }>(
      `SELECT h.id, rm.number as room_number, h.task_type, h.priority FROM housekeeping_tasks h
       JOIN rooms rm ON rm.id = h.room_id WHERE h.status IN ('Pendente', 'Em Limpeza')`,
    );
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

    const mmdd = today.slice(5); // MM-DD
    const birthdays = await db.all<{ id: number; full_name: string; birth_date: string }>(
      `SELECT id, full_name, birth_date FROM guests WHERE substr(birth_date, 6, 5) = $1`,
      [mmdd],
    );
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

  app.get(
    '/api/notifications',
    requireAuth,
    asyncHandler(async (_req, res) => {
      res.json({ notifications: await buildNotifications() });
    }),
  );

  app.get(
    '/api/dashboard',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const today = luandaToday();
      const monthPrefix = today.slice(0, 7);
      const yearPrefix = today.slice(0, 4);

      const rooms = await db.all<{ status: string; price_per_night: number }>(
        `SELECT status, price_per_night FROM rooms`,
      );
      const totalRooms = rooms.length;
      const availableRooms = rooms.filter((r) => r.status === 'Disponível').length;
      const occupiedRooms = rooms.filter((r) => r.status === 'Ocupado').length;
      const reservedRooms = rooms.filter((r) => r.status === 'Reservado').length;
      const maintenanceRooms = rooms.filter((r) => r.status === 'Em manutenção').length;
      const cleaningRooms = rooms.filter((r) => r.status === 'Em limpeza').length;
      const occupancyRate = totalRooms > 0 ? Number(((occupiedRooms / totalRooms) * 100).toFixed(1)) : 0;

      const todayCheckIns =
        (
          await db.get<{ c: number }>(
            `SELECT COUNT(*) as c FROM reservations WHERE check_in_date = $1 AND status != 'Cancelada'`,
            [today],
          )
        )?.c ?? 0;
      const todayCheckOuts =
        (
          await db.get<{ c: number }>(
            `SELECT COUNT(*) as c FROM reservations WHERE check_out_date = $1 AND status IN ('Check-in','Check-out')`,
            [today],
          )
        )?.c ?? 0;
      const futureReservations =
        (
          await db.get<{ c: number }>(
            `SELECT COUNT(*) as c FROM reservations WHERE check_in_date > $1 AND status IN ('Pendente','Confirmada')`,
            [today],
          )
        )?.c ?? 0;
      const cancelledReservations =
        (await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM reservations WHERE status = 'Cancelada'`))?.c ?? 0;

      const dailyRevenue =
        (
          await db.get<{ s: number }>(
            `SELECT COALESCE(SUM(amount), 0) as s FROM financial_transactions WHERE type = 'Receita' AND status = 'Pago' AND COALESCE(paid_date, due_date) = $1`,
            [today],
          )
        )?.s ?? 0;
      const monthlyRevenue =
        (
          await db.get<{ s: number }>(
            `SELECT COALESCE(SUM(amount), 0) as s FROM financial_transactions WHERE type = 'Receita' AND status = 'Pago' AND substr(COALESCE(paid_date, due_date), 1, 7) = $1`,
            [monthPrefix],
          )
        )?.s ?? 0;
      const annualRevenue =
        (
          await db.get<{ s: number }>(
            `SELECT COALESCE(SUM(amount), 0) as s FROM financial_transactions WHERE type = 'Receita' AND status = 'Pago' AND substr(COALESCE(paid_date, due_date), 1, 4) = $1`,
            [yearPrefix],
          )
        )?.s ?? 0;
      const totalExpenses =
        (
          await db.get<{ s: number }>(
            `SELECT COALESCE(SUM(amount), 0) as s FROM financial_transactions WHERE type = 'Despesa' AND status = 'Pago' AND substr(COALESCE(paid_date, due_date), 1, 4) = $1`,
            [yearPrefix],
          )
        )?.s ?? 0;
      const netProfit = annualRevenue - totalExpenses;

      const activeStayRates = await db.all<{ nightly_rate: number }>(
        `SELECT nightly_rate FROM reservations WHERE status = 'Check-in'`,
      );
      const adr =
        activeStayRates.length > 0
          ? Math.round(activeStayRates.reduce((acc, r) => acc + r.nightly_rate, 0) / activeStayRates.length)
          : rooms.length > 0
            ? Math.round(rooms.reduce((acc, r) => acc + r.price_per_night, 0) / rooms.length)
            : 0;
      const revpar = totalRooms > 0 ? Math.round((adr * occupiedRooms) / totalRooms) : 0;

      const monthlySeries: Array<{
        month: string;
        revenue: number;
        expenses: number;
        bookings: number;
        occupancy: number;
      }> = [];
      const now = new Date();
      for (let i = 5; i >= 0; i--) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
        const ym = d.toISOString().slice(0, 7);
        const monthStart = `${ym}-01`;
        const nextMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
        const monthEnd = nextMonth.toISOString().slice(0, 10);
        const daysInMonth = Math.round((nextMonth.getTime() - d.getTime()) / 86400000);
        const label = new Intl.DateTimeFormat('pt-PT', { month: 'short', timeZone: 'UTC' }).format(d);
        const rev =
          (
            await db.get<{ s: number }>(
              `SELECT COALESCE(SUM(amount), 0) as s FROM financial_transactions WHERE type = 'Receita' AND status = 'Pago' AND substr(COALESCE(paid_date, due_date), 1, 7) = $1`,
              [ym],
            )
          )?.s ?? 0;
        const exp =
          (
            await db.get<{ s: number }>(
              `SELECT COALESCE(SUM(amount), 0) as s FROM financial_transactions WHERE type = 'Despesa' AND status = 'Pago' AND substr(COALESCE(paid_date, due_date), 1, 7) = $1`,
              [ym],
            )
          )?.s ?? 0;
        const bks =
          (
            await db.get<{ c: number }>(
              `SELECT COUNT(*) as c FROM reservations WHERE substr(check_in_date, 1, 7) = $1 AND status != 'Cancelada'`,
              [ym],
            )
          )?.c ?? 0;

        let occ = occupancyRate;
        if (i > 0) {
          const monthRes = await db.all<{ check_in_date: string; check_out_date: string }>(
            `SELECT check_in_date, check_out_date FROM reservations
             WHERE status IN ('Confirmada', 'Check-in', 'Check-out')
               AND check_in_date < $1 AND check_out_date > $2`,
            [monthEnd, monthStart],
          );
          const occupiedNights = monthRes.reduce((acc, r) => {
            const s = r.check_in_date > monthStart ? r.check_in_date : monthStart;
            const e = r.check_out_date < monthEnd ? r.check_out_date : monthEnd;
            return acc + diffNights(s, e);
          }, 0);
          occ = totalRooms > 0 ? Math.min(100, Math.round((occupiedNights / (totalRooms * daysInMonth)) * 100)) : 0;
        }
        monthlySeries.push({
          month: label.charAt(0).toUpperCase() + label.slice(1).replace('.', ''),
          revenue: rev,
          expenses: exp,
          bookings: bks,
          occupancy: occ,
        });
      }

      const categoryPerformance = await db.all<{ category: string; rooms: number; occupied: number; revenue: number }>(
        `SELECT rc.name as category,
                COUNT(DISTINCT r.id) as rooms,
                COUNT(DISTINCT CASE WHEN r.status = 'Ocupado' THEN r.id END) as occupied,
                COALESCE(SUM(CASE WHEN res.status IN ('Check-in','Check-out') THEN res.total_room_amount ELSE 0 END), 0) as revenue
         FROM room_categories rc
         LEFT JOIN rooms r ON r.category_id = rc.id
         LEFT JOIN reservations res ON res.room_id = r.id
         GROUP BY rc.id`,
      );

      const paymentMethods = await db.all<{ method: string; total: number; count: number }>(
        `SELECT method, COALESCE(SUM(amount), 0) as total, COUNT(*) as count FROM payments GROUP BY method ORDER BY total DESC`,
      );

      const recentActivities = await db.all<Record<string, unknown>>(
        `SELECT * FROM audit_logs ORDER BY id DESC LIMIT 8`,
      );

      res.json({
        kpis: {
          totalRooms,
          availableRooms,
          occupiedRooms,
          reservedRooms,
          maintenanceRooms,
          cleaningRooms,
          occupancyRate,
          todayCheckIns,
          todayCheckOuts,
          futureReservations,
          cancelledReservations,
          dailyRevenue,
          monthlyRevenue,
          annualRevenue,
          totalExpenses,
          netProfit,
          revpar,
          adr,
        },
        charts: {
          monthlySeries,
          categoryPerformance,
          paymentMethods,
        },
        recentActivities,
        alerts: (await buildNotifications()).slice(0, 8),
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
        })),
      });
    }),
  );

  app.post(
    '/api/room-categories',
    requireAuth,
    requirePermission('settings'),
    asyncHandler(async (req: AuthRequest, res) => {
      const { name, description, base_price, max_capacity, default_beds, amenities, image_url } = req.body;
      if (!name?.trim() || !base_price) {
        res.status(400).json({ error: 'Nome da categoria e preço base são obrigatórios.' });
        return;
      }
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO room_categories (name, description, base_price, max_capacity, default_beds, amenities_json, image_url)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          name.trim(),
          description || '',
          Number(base_price),
          Number(max_capacity || 2),
          Number(default_beds || 1),
          JSON.stringify(amenities || []),
          image_url || '/src/assets/images/room_standard_1797092823439.jpg',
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
      const id = Number(req.params.id);
      const { name, description, base_price, max_capacity, default_beds, amenities, image_url } = req.body;
      if (!name?.trim() || !base_price) {
        res.status(400).json({ error: 'Nome da categoria e preço base são obrigatórios.' });
        return;
      }
      const result = await db.run(
        `UPDATE room_categories SET name=$1, description=$2, base_price=$3, max_capacity=$4, default_beds=$5, amenities_json=$6, image_url=COALESCE($7, image_url) WHERE id=$8`,
        [
          name.trim(),
          description || '',
          Number(base_price),
          Number(max_capacity || 2),
          Number(default_beds || 1),
          JSON.stringify(amenities || []),
          image_url || null,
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
      const id = Number(req.params.id);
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
          SELECT room_id FROM reservations
          WHERE status IN ('Pendente', 'Confirmada', 'Check-in')
          AND check_in_date < $1 AND check_out_date > $2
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
      const roomId = Number(req.params.id);
      const history = await db.all(
        `SELECT r.*, g.full_name as guest_name FROM reservations r JOIN guests g ON g.id = r.guest_id WHERE r.room_id = $1 ORDER BY r.check_in_date DESC LIMIT 30`,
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
      const { number, category_id, floor, location_wing, capacity, beds, price_per_night, status, features, photo_url, notes } =
        req.body;
      if (!number?.trim() || !category_id || !price_per_night) {
        res.status(400).json({ error: 'Número do quarto, categoria e preço por noite são obrigatórios.' });
        return;
      }
      const existing = await db.get(`SELECT id FROM rooms WHERE number = $1`, [number.trim()]);
      if (existing) {
        res.status(409).json({ error: `Já existe um quarto com o número ${number}.` });
        return;
      }
      const categoryExists = await db.get(`SELECT id FROM room_categories WHERE id = $1`, [Number(category_id)]);
      if (!categoryExists) {
        res.status(400).json({ error: 'Categoria de quarto inválida. Crie primeiro uma categoria em Configurações.' });
        return;
      }
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO rooms (number, category_id, floor, location_wing, capacity, beds, price_per_night, status, features_json, photo_url, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [
          number.trim(),
          Number(category_id),
          Number(floor || 1),
          location_wing || 'Ala Principal',
          Number(capacity || 2),
          Number(beds || 1),
          Number(price_per_night),
          status || 'Disponível',
          JSON.stringify(features || []),
          sanitizeUrl(photo_url, '/src/assets/images/room_standard_1797092823439.jpg'),
          notes || '',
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
      const id = Number(req.params.id);
      const { number, category_id, floor, location_wing, capacity, beds, price_per_night, status, features, photo_url, notes } =
        req.body;
      const conflict = await db.get(`SELECT id FROM rooms WHERE number = $1 AND id != $2`, [String(number).trim(), id]);
      if (conflict) {
        res.status(409).json({ error: `Outro quarto já utiliza o número ${number}.` });
        return;
      }
      await db.run(
        `UPDATE rooms SET number = $1, category_id = $2, floor = $3, location_wing = $4, capacity = $5, beds = $6, price_per_night = $7, status = $8, features_json = $9, photo_url = $10, notes = $11, updated_at = $12 WHERE id = $13`,
        [
          String(number).trim(),
          Number(category_id),
          Number(floor || 1),
          location_wing || 'Ala Principal',
          Number(capacity || 2),
          Number(beds || 1),
          Number(price_per_night),
          status || 'Disponível',
          JSON.stringify(features || []),
          sanitizeUrl(photo_url, '/src/assets/images/room_standard_1797092823439.jpg'),
          notes || '',
          new Date().toISOString(),
          id,
        ],
      );
      await logAudit(req.authUser!, 'Editar Quarto', 'Quartos', id, `Quarto ${number} atualizado (${status})`);
      res.json({ ok: true });
    }),
  );

  app.delete(
    '/api/rooms/:id',
    requireAuth,
    requirePermission('delete'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = Number(req.params.id);
      const activeRes = await db.get(
        `SELECT id FROM reservations WHERE room_id = $1 AND status IN ('Pendente','Confirmada','Check-in')`,
        [id],
      );
      if (activeRes) {
        res.status(409).json({ error: 'Não é possível eliminar um quarto com reservas ativas ou hospedagem em curso.' });
        return;
      }
      const anyRes = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM reservations WHERE room_id = $1`, [id]);
      if ((anyRes?.c ?? 0) > 0) {
        res.status(409).json({ error: 'Este quarto possui histórico de reservas. Altere o estado para "Bloqueado" em vez de eliminar.' });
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
                COALESCE(r_agg.total_stays, 0) as total_stays,
                COALESCE(p_agg.total_spent, 0) as total_spent
         FROM guests g
         LEFT JOIN (
           SELECT guest_id, COUNT(*) as total_stays
           FROM reservations
           WHERE status != 'Cancelada'
           GROUP BY guest_id
         ) r_agg ON r_agg.guest_id = g.id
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
    '/api/guests/:id/details',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      const guest = await db.get(`SELECT * FROM guests WHERE id = $1`, [id]);
      if (!guest) {
        res.status(404).json({ error: 'Hóspede não encontrado.' });
        return;
      }
      const reservations = await db.all(
        `SELECT r.*, rm.number as room_number, rc.name as category_name
         FROM reservations r
         JOIN rooms rm ON rm.id = r.room_id
         JOIN room_categories rc ON rc.id = rm.category_id
         WHERE r.guest_id = $1 ORDER BY r.check_in_date DESC`,
        [id],
      );
      const payments = await db.all(
        `SELECT p.*, i.doc_number as invoice_number FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id WHERE p.guest_id = $1 ORDER BY p.payment_date DESC`,
        [id],
      );
      res.json({ guest, reservations, payments });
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
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO guests (full_name, photo_url, gender, birth_date, nationality, doc_type, doc_number, phone, whatsapp, email, address, country, city, preferences, notes, is_vip)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
        [
          b.full_name.trim(),
          b.photo_url || '',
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
      await logAudit(req.authUser!, 'Criar Hóspede', 'Hóspedes', id, `Hóspede ${b.full_name} registado`);
      res.status(201).json({ id });
    }),
  );

  app.put(
    '/api/guests/:id',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = Number(req.params.id);
      const b = req.body;
      await db.run(
        `UPDATE guests SET full_name=$1, photo_url=$2, gender=$3, birth_date=$4, nationality=$5, doc_type=$6, doc_number=$7, phone=$8, whatsapp=$9, email=$10, address=$11, country=$12, city=$13, preferences=$14, notes=$15, is_vip=$16 WHERE id=$17`,
        [
          b.full_name.trim(),
          b.photo_url || '',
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
      await logAudit(req.authUser!, 'Editar Hóspede', 'Hóspedes', id, `Dados de ${b.full_name} atualizados`);
      res.json({ ok: true });
    }),
  );

  app.delete(
    '/api/guests/:id',
    requireAuth,
    requirePermission('delete'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = Number(req.params.id);
      const hasRes = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM reservations WHERE guest_id = $1`, [id]);
      if ((hasRes?.c ?? 0) > 0) {
        res.status(409).json({ error: 'Não é possível eliminar hóspedes com histórico de reservas.' });
        return;
      }
      await db.run(`DELETE FROM guests WHERE id = $1`, [id]);
      await logAudit(req.authUser!, 'Eliminar Hóspede', 'Hóspedes', id, `Hóspede #${id} eliminado`);
      res.json({ ok: true });
    }),
  );

  // ---------------- RESERVATIONS & RECEPTION ----------------
  app.get(
    '/api/reservations',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const rows = await db.all<Record<string, unknown>>(
        `SELECT r.*, g.full_name as guest_name, g.phone as guest_phone, g.doc_number as guest_doc,
                rm.number as room_number, rc.name as category_name,
                COALESCE((SELECT SUM(total_amount) FROM room_charges ch WHERE ch.reservation_id = r.id), 0) as charges_total
         FROM reservations r
         JOIN guests g ON g.id = r.guest_id
         JOIN rooms rm ON rm.id = r.room_id
         JOIN room_categories rc ON rc.id = rm.category_id
         ORDER BY r.check_in_date DESC, r.id DESC`,
      );
      res.json({
        reservations: rows.map((r) => ({
          ...r,
          companions: parseJson<string[]>(r.companions_json as string, []),
        })),
      });
    }),
  );

  app.get(
    '/api/reservations/:id/folio',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      const reservation = await db.get<Record<string, unknown>>(
        `SELECT r.*, g.full_name as guest_name, g.doc_type, g.doc_number, g.phone, g.email, rm.number as room_number, rc.name as category_name
         FROM reservations r
         JOIN guests g ON g.id = r.guest_id
         JOIN rooms rm ON rm.id = r.room_id
         JOIN room_categories rc ON rc.id = rm.category_id
         WHERE r.id = $1`,
        [id],
      );
      if (!reservation) {
        res.status(404).json({ error: 'Reserva não encontrada.' });
        return;
      }
      const charges = await db.all(`SELECT * FROM room_charges WHERE reservation_id = $1 ORDER BY id ASC`, [id]);
      const invoices = await db.all(`SELECT * FROM invoices WHERE reservation_id = $1 ORDER BY id DESC`, [id]);
      const payments = await db.all(`SELECT * FROM payments WHERE reservation_id = $1 ORDER BY id DESC`, [id]);
      res.json({
        reservation: { ...reservation, companions: parseJson<string[]>(reservation.companions_json as string, []) },
        charges,
        invoices,
        payments,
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
      if (b.check_out_date <= b.check_in_date) {
        res.status(400).json({ error: 'A data de saída deve ser posterior à data de entrada.' });
        return;
      }
      const room = await db.get<{ id: number; number: string; price_per_night: number; status: string }>(
        `SELECT * FROM rooms WHERE id = $1`,
        [Number(b.room_id)],
      );
      if (!room) {
        res.status(404).json({ error: 'Quarto não encontrado.' });
        return;
      }
      if (room.status === 'Em manutenção' || room.status === 'Bloqueado') {
        res.status(409).json({ error: `O Quarto ${room.number} encontra-se atualmente "${room.status}".` });
        return;
      }
      const overlap = await db.get<{ code: string; check_in_date: string; check_out_date: string }>(
        `SELECT code, check_in_date, check_out_date FROM reservations
         WHERE room_id = $1 AND status IN ('Pendente', 'Confirmada', 'Check-in')
         AND check_in_date < $2 AND check_out_date > $3 LIMIT 1`,
        [Number(b.room_id), b.check_out_date, b.check_in_date],
      );
      if (overlap) {
        res.status(409).json({
          error: `Conflito de disponibilidade: Quarto ${room.number} já tem a reserva ${overlap.code} (${overlap.check_in_date} a ${overlap.check_out_date}).`,
        });
        return;
      }

      const nights = diffNights(b.check_in_date, b.check_out_date);
      const nightlyRate = Number(b.nightly_rate ?? room.price_per_night);
      const discount = Number(b.discount_amount || 0);
      const totalRoom = Math.max(0, nights * nightlyRate - discount);
      const year = luandaToday().slice(0, 4);
      const status = b.status || 'Confirmada';

      const { resId, code } = await withTransaction(async (tx) => {
        const maxRow = await tx.get<{ next_id: number }>(`SELECT COALESCE(MAX(id), 0) + 1 as next_id FROM reservations`);
        const nextNum = Number(maxRow?.next_id ?? 1);
        const generatedCode = `RES-${year}-${String(nextNum).padStart(4, '0')}`;
        const inserted = await tx.get<{ id: number }>(
          `INSERT INTO reservations (code, guest_id, room_id, channel, check_in_date, check_out_date, adults, children, companions_json, status, nightly_rate, discount_amount, deposit_paid, total_room_amount, notes, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
          [
            generatedCode,
            Number(b.guest_id),
            Number(b.room_id),
            b.channel || 'Presencial',
            b.check_in_date,
            b.check_out_date,
            Number(b.adults || 1),
            Number(b.children || 0),
            JSON.stringify(b.companions || []),
            status,
            nightlyRate,
            discount,
            Number(b.deposit_paid || 0),
            totalRoom,
            b.notes || '',
            req.authUser!.full_name,
          ],
        );
        const createdId = Number(inserted!.id);
        if (room.status === 'Disponível' && b.check_in_date <= luandaDateOffset(2)) {
          await tx.run(`UPDATE rooms SET status = 'Reservado', updated_at = $1 WHERE id = $2`, [
            new Date().toISOString(),
            room.id,
          ]);
        }
        if (Number(b.deposit_paid || 0) > 0) {
          const docNum = await nextFormattedDocNumber('Nota de Pagamento', tx);
          const invRes = await tx.get<{ id: number }>(
            `INSERT INTO invoices (doc_number, doc_type, reservation_id, guest_id, issue_date, due_date, subtotal, discount_amount, tax_rate, tax_amount, total_amount, paid_amount, status, items_json, notes, created_by)
             VALUES ($1, 'Nota de Pagamento', $2, $3, $4, $5, $6, 0, 0, 0, $7, $8, 'Pago', $9, $10, $11) RETURNING id`,
            [
              docNum,
              createdId,
              Number(b.guest_id),
              luandaToday(),
              luandaToday(),
              Number(b.deposit_paid),
              Number(b.deposit_paid),
              Number(b.deposit_paid),
              JSON.stringify([
                {
                  description: `Sinal de Reserva ${generatedCode} (Quarto ${room.number})`,
                  quantity: 1,
                  unit_price: Number(b.deposit_paid),
                  total: Number(b.deposit_paid),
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
              Number(b.guest_id),
              Number(b.deposit_paid),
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
              Number(b.deposit_paid),
              luandaToday(),
              luandaToday(),
              b.payment_method || 'Multicaixa',
              createdId,
              req.authUser!.full_name,
            ],
          );
        }
        return { resId: createdId, code: generatedCode };
      });

      await logAudit(req.authUser!, 'Criar Reserva', 'Reservas', resId, `Reserva ${code} criada no Quarto ${room.number}`);
      res.status(201).json({ id: resId, code });
    }),
  );

  app.put(
    '/api/reservations/:id',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = Number(req.params.id);
      const b = req.body;
      const existing = await db.get<{ id: number; room_id: number; status: string }>(
        `SELECT id, room_id, status FROM reservations WHERE id = $1`,
        [id],
      );
      if (!existing) {
        res.status(404).json({ error: 'Reserva não encontrada.' });
        return;
      }
      if (!b.check_in_date || !b.check_out_date || b.check_out_date <= b.check_in_date) {
        res.status(400).json({ error: 'A data de saída deve ser posterior à data de entrada.' });
        return;
      }
      const targetRoomId = Number(b.room_id);
      const targetRoom = await db.get<{ id: number; number: string; status: string }>(
        `SELECT id, number, status FROM rooms WHERE id = $1`,
        [targetRoomId],
      );
      if (!targetRoom) {
        res.status(404).json({ error: 'Quarto selecionado não encontrado.' });
        return;
      }
      if (targetRoom.status === 'Em manutenção' || targetRoom.status === 'Bloqueado') {
        res.status(409).json({ error: `Quarto ${targetRoom.number} está indisponível (${targetRoom.status}).` });
        return;
      }
      const overlap = await db.get<{ code: string; check_in_date: string; check_out_date: string }>(
        `SELECT code, check_in_date, check_out_date FROM reservations
         WHERE room_id = $1 AND id != $2 AND status IN ('Pendente', 'Confirmada', 'Check-in')
         AND check_in_date < $3 AND check_out_date > $4 LIMIT 1`,
        [targetRoomId, id, b.check_out_date, b.check_in_date],
      );
      if (overlap) {
        res.status(409).json({
          error: `Conflito de disponibilidade com reserva ${overlap.code} (${overlap.check_in_date} a ${overlap.check_out_date}).`,
        });
        return;
      }
      const nights = diffNights(b.check_in_date, b.check_out_date);
      const nightlyRate = Number(b.nightly_rate);
      const discount = Number(b.discount_amount || 0);
      const totalRoom = Math.max(0, nights * nightlyRate - discount);
      const nowIso = new Date().toISOString();

      await withTransaction(async (tx) => {
        await tx.run(
          `UPDATE reservations SET guest_id=$1, room_id=$2, channel=$3, check_in_date=$4, check_out_date=$5, adults=$6, children=$7, companions_json=$8, status=$9, nightly_rate=$10, discount_amount=$11, total_room_amount=$12, notes=$13, updated_at=$14 WHERE id=$15`,
          [
            Number(b.guest_id),
            targetRoomId,
            b.channel,
            b.check_in_date,
            b.check_out_date,
            Number(b.adults || 1),
            Number(b.children || 0),
            JSON.stringify(b.companions || []),
            b.status,
            nightlyRate,
            discount,
            totalRoom,
            b.notes || '',
            nowIso,
            id,
          ],
        );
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
          if (targetRoom.status === 'Disponível' && b.check_in_date <= luandaDateOffset(2) && b.status !== 'Cancelada') {
            await tx.run(`UPDATE rooms SET status = 'Reservado', updated_at = $1 WHERE id = $2`, [nowIso, targetRoomId]);
          }
        }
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
      const id = Number(req.params.id);
      const { action } = req.body as { action: 'confirm' | 'cancel' | 'send_confirmation' };
      if (!['confirm', 'cancel', 'send_confirmation'].includes(action)) {
        res.status(400).json({ error: 'Ação de reserva inválida.' });
        return;
      }
      const resRow = await db.get<{ id: number; code: string; room_id: number; status: string }>(
        `SELECT * FROM reservations WHERE id = $1`,
        [id],
      );
      if (!resRow) {
        res.status(404).json({ error: 'Reserva não encontrada.' });
        return;
      }
      const nowIso = new Date().toISOString();
      if (action === 'confirm') {
        await db.run(`UPDATE reservations SET status = 'Confirmada', updated_at = $1 WHERE id = $2`, [nowIso, id]);
        await db.run(`UPDATE rooms SET status = 'Reservado' WHERE id = $1 AND status = 'Disponível'`, [resRow.room_id]);
        await logAudit(req.authUser!, 'Confirmar Reserva', 'Reservas', id, `Reserva ${resRow.code} confirmada`);
      } else if (action === 'cancel') {
        if (resRow.status === 'Check-in' || resRow.status === 'Check-out') {
          res.status(409).json({ error: 'Não é possível cancelar uma reserva já em hospedagem ou concluída.' });
          return;
        }
        await db.run(`UPDATE reservations SET status = 'Cancelada', updated_at = $1 WHERE id = $2`, [nowIso, id]);
        const otherActive = await db.get<{ id: number }>(
          `SELECT id FROM reservations WHERE room_id = $1 AND id != $2 AND status IN ('Confirmada', 'Pendente') AND check_in_date <= $3 LIMIT 1`,
          [resRow.room_id, id, luandaDateOffset(2)],
        );
        if (!otherActive) {
          await db.run(`UPDATE rooms SET status = 'Disponível' WHERE id = $1 AND status = 'Reservado'`, [resRow.room_id]);
        }
        await logAudit(req.authUser!, 'Cancelar Reserva', 'Reservas', id, `Reserva ${resRow.code} cancelada`);
      } else if (action === 'send_confirmation') {
        await db.run(`UPDATE reservations SET confirmation_sent_at = $1 WHERE id = $2`, [nowIso, id]);
        await logAudit(req.authUser!, 'Enviar Confirmação', 'Reservas', id, `Confirmação enviada para ${resRow.code}`);
      }
      res.json({ ok: true });
    }),
  );

  // CHECK-IN
  app.post(
    '/api/reception/checkin',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const {
        reservation_id,
        room_id,
        doc_type,
        doc_number,
        nationality,
        companions,
        deposit_now,
        payment_method,
        notes,
      } = req.body;

      const resRow = await db.get<{
        id: number;
        code: string;
        guest_id: number;
        room_id: number;
        check_in_date: string;
        check_out_date: string;
        companions_json: string;
        status: string;
        deposit_paid: number;
      }>(`SELECT * FROM reservations WHERE id = $1`, [Number(reservation_id)]);
      if (!resRow) {
        res.status(404).json({ error: 'Reserva não encontrada.' });
        return;
      }
      if (resRow.status === 'Check-in' || resRow.status === 'Check-out' || resRow.status === 'Cancelada') {
        res.status(409).json({ error: `Reserva ${resRow.code} está no estado "${resRow.status}".` });
        return;
      }

      const targetRoomId = Number(room_id || resRow.room_id);
      const room = await db.get<{ id: number; number: string; status: string }>(`SELECT * FROM rooms WHERE id = $1`, [
        targetRoomId,
      ]);
      if (!room) {
        res.status(404).json({ error: 'Quarto atribuído não encontrado.' });
        return;
      }
      if (room.status === 'Ocupado' || room.status === 'Em manutenção' || room.status === 'Bloqueado') {
        res.status(409).json({ error: `O Quarto ${room.number} está "${room.status}" e não pode receber check-in.` });
        return;
      }
      if (targetRoomId !== resRow.room_id) {
        const overlap = await db.get<{ code: string; check_in_date: string; check_out_date: string }>(
          `SELECT code, check_in_date, check_out_date FROM reservations
           WHERE room_id = $1 AND id != $2 AND status IN ('Pendente', 'Confirmada', 'Check-in')
           AND check_in_date < $3 AND check_out_date > $4 LIMIT 1`,
          [targetRoomId, resRow.id, resRow.check_out_date, resRow.check_in_date],
        );
        if (overlap) {
          res.status(409).json({
            error: `O Quarto ${room.number} tem conflito com a reserva ${overlap.code} (${overlap.check_in_date} a ${overlap.check_out_date}).`,
          });
          return;
        }
      }

      const today = luandaToday();
      const nowIso = new Date().toISOString();
      const depNow = Number(deposit_now || 0);
      const companionsJson = companions !== undefined ? JSON.stringify(companions) : resRow.companions_json || '[]';

      await withTransaction(async (tx) => {
        if (doc_number) {
          await tx.run(
            `UPDATE guests SET doc_type = $1, doc_number = $2, nationality = COALESCE($3, nationality) WHERE id = $4`,
            [doc_type || 'BI', doc_number, nationality || null, resRow.guest_id],
          );
        }
        await tx.run(
          `UPDATE reservations SET room_id = $1, status = 'Check-in', actual_check_in = $2, companions_json = $3, deposit_paid = deposit_paid + $4, notes = COALESCE($5, notes), updated_at = $6 WHERE id = $7`,
          [targetRoomId, nowIso, companionsJson, depNow, notes ?? null, nowIso, resRow.id],
        );
        if (targetRoomId !== resRow.room_id) {
          await tx.run(`UPDATE rooms SET status = 'Disponível', updated_at = $1 WHERE id = $2 AND status = 'Reservado'`, [
            nowIso,
            resRow.room_id,
          ]);
        }
        await tx.run(`UPDATE rooms SET status = 'Ocupado', updated_at = $1 WHERE id = $2`, [nowIso, targetRoomId]);

        if (depNow > 0) {
          const docNum = await nextFormattedDocNumber('Recibo', tx);
          const invRes = await tx.get<{ id: number }>(
            `INSERT INTO invoices (doc_number, doc_type, reservation_id, guest_id, issue_date, due_date, subtotal, discount_amount, tax_rate, tax_amount, total_amount, paid_amount, status, items_json, notes, created_by)
             VALUES ($1, 'Recibo', $2, $3, $4, $5, $6, 0, 0, 0, $7, $8, 'Pago', $9, $10, $11) RETURNING id`,
            [
              docNum,
              resRow.id,
              resRow.guest_id,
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
            `INSERT INTO payments (invoice_id, reservation_id, guest_id, amount, method, reference, payment_date, notes, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              Number(invRes!.id),
              resRow.id,
              resRow.guest_id,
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
             VALUES ('Receita', 'Hospedagem', $1, $2, $3, $4, 'Pago', $5, 'reservation', $6, $7)`,
            [
              `Check-in ${resRow.code} (Quarto ${room.number})`,
              depNow,
              today,
              today,
              payment_method || 'Multicaixa',
              resRow.id,
              req.authUser!.full_name,
            ],
          );
        }
      });

      await logAudit(req.authUser!, 'Check-in Realizado', 'Receção', resRow.id, `Check-in ${resRow.code} no Quarto ${room.number}`);
      res.json({ ok: true, room_number: room.number });
    }),
  );

  // CHECK-OUT
  app.post(
    '/api/reception/checkout',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const { reservation_id, extra_discount, extra_charge_desc, extra_charge_amount, payment_amount, payment_method, notes } =
        req.body;

      const resRow = await db.get<{
        id: number;
        code: string;
        guest_id: number;
        room_id: number;
        room_number: string;
        check_in_date: string;
        check_out_date: string;
        nightly_rate: number;
        discount_amount: number;
        deposit_paid: number;
        status: string;
      }>(`SELECT r.*, rm.number as room_number FROM reservations r JOIN rooms rm ON rm.id = r.room_id WHERE r.id = $1`, [
        Number(reservation_id),
      ]);
      if (!resRow) {
        res.status(404).json({ error: 'Reserva não encontrada.' });
        return;
      }
      if (resRow.status !== 'Check-in') {
        res.status(409).json({ error: 'Apenas hóspedes em estadia ativa (Check-in) podem efetuar check-out.' });
        return;
      }

      const today = luandaToday();
      const nights = diffNights(resRow.check_in_date, resRow.check_out_date);
      const settings = await db.get<{ tax_rate: number }>(`SELECT tax_rate FROM hotel_settings WHERE id = 1`);
      const taxRate = settings?.tax_rate ?? 14;

      const checkoutResult = await withTransaction(async (tx) => {
        if (Number(extra_charge_amount || 0) > 0 && extra_charge_desc?.trim()) {
          await tx.run(
            `INSERT INTO room_charges (reservation_id, room_id, source, description, quantity, unit_price, total_amount, created_by)
             VALUES ($1, $2, 'Outros Serviços', $3, 1, $4, $5, $6)`,
            [
              resRow.id,
              resRow.room_id,
              extra_charge_desc.trim(),
              Number(extra_charge_amount),
              Number(extra_charge_amount),
              req.authUser!.full_name,
            ],
          );
        }

        const charges = await tx.all<{
          description: string;
          quantity: number;
          unit_price: number;
          total_amount: number;
        }>(`SELECT * FROM room_charges WHERE reservation_id = $1`, [resRow.id]);

        const roomGross = nights * resRow.nightly_rate;
        const totalDiscount = resRow.discount_amount + Number(extra_discount || 0);
        const chargesSum = charges.reduce((s, c) => s + c.total_amount, 0);
        const subtotal = Math.max(0, roomGross + chargesSum - totalDiscount);
        const taxAmount = Math.round(subtotal * (taxRate / 100));
        const grandTotal = subtotal + taxAmount;

        const paidNow = Number(payment_amount || 0);
        const totalPaid = Math.min(grandTotal, resRow.deposit_paid + paidNow);
        const invStatus = totalPaid >= grandTotal ? 'Pago' : totalPaid > 0 ? 'Parcial' : 'Pendente';

        const items = [
          {
            description: `Hospedagem Quarto ${resRow.room_number} (${nights} noite${nights > 1 ? 's' : ''})`,
            quantity: nights,
            unit_price: resRow.nightly_rate,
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
          `INSERT INTO invoices (doc_number, doc_type, reservation_id, guest_id, issue_date, due_date, subtotal, discount_amount, tax_rate, tax_amount, total_amount, paid_amount, status, items_json, notes, created_by)
           VALUES ($1, 'Fatura', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
          [
            docNumber,
            resRow.id,
            resRow.guest_id,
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
            notes || `Fatura de encerramento da reserva ${resRow.code}`,
            req.authUser!.full_name,
          ],
        );
        const invoiceId = Number(invRes!.id);

        if (paidNow > 0) {
          await tx.run(
            `INSERT INTO payments (invoice_id, reservation_id, guest_id, amount, method, reference, payment_date, notes, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              invoiceId,
              resRow.id,
              resRow.guest_id,
              paidNow,
              payment_method || 'Multicaixa',
              docNumber,
              today,
              `Liquidação Check-out ${resRow.code}`,
              req.authUser!.full_name,
            ],
          );
          await tx.run(
            `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, reference_type, reference_id, created_by)
             VALUES ('Receita', 'Hospedagem', $1, $2, $3, $4, 'Pago', $5, 'invoice', $6, $7)`,
            [
              `Check-out ${resRow.code} · Fatura ${docNumber}`,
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
          `UPDATE reservations SET status = 'Check-out', actual_check_out = $1, discount_amount = $2, updated_at = $3 WHERE id = $4`,
          [nowIso, totalDiscount, nowIso, resRow.id],
        );
        await tx.run(`UPDATE rooms SET status = 'Em limpeza', updated_at = $1 WHERE id = $2`, [nowIso, resRow.room_id]);
        await tx.run(
          `INSERT INTO housekeeping_tasks (room_id, task_type, status, priority, scheduled_date, notes)
           VALUES ($1, 'Limpeza Check-out', 'Pendente', 'Urgente', $2, $3)`,
          [resRow.room_id, today, `Gerada automaticamente no check-out da reserva ${resRow.code}.`],
        );

        return { invoiceId, docNumber, grandTotal };
      });

      await logAudit(
        req.authUser!,
        'Check-out Concluído',
        'Receção',
        resRow.id,
        `Check-out ${resRow.code} · Fatura ${checkoutResult.docNumber} (${checkoutResult.grandTotal} AOA)`,
      );
      res.json({
        ok: true,
        invoice_id: checkoutResult.invoiceId,
        doc_number: checkoutResult.docNumber,
        grand_total: checkoutResult.grandTotal,
      });
    }),
  );

  app.post(
    '/api/reception/charges',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const { reservation_id, source, description, quantity, unit_price } = req.body;
      const resRow = await db.get<{ id: number; room_id: number; status: string }>(
        `SELECT id, room_id, status FROM reservations WHERE id = $1`,
        [Number(reservation_id)],
      );
      if (!resRow || resRow.status !== 'Check-in') {
        res.status(400).json({ error: 'Só é possível lançar consumos em reservas com Check-in ativo.' });
        return;
      }
      const qty = Number(quantity || 1);
      const price = Number(unit_price || 0);
      const total = qty * price;
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO room_charges (reservation_id, room_id, source, description, quantity, unit_price, total_amount, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [resRow.id, resRow.room_id, source || 'Outros Serviços', description, qty, price, total, req.authUser!.full_name],
      );
      const id = Number(inserted!.id);
      await logAudit(req.authUser!, 'Lançar Consumo', 'Receção', id, `${description} (${total} AOA)`);
      res.status(201).json({ id });
    }),
  );
}
