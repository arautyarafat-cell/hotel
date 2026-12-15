import crypto from 'node:crypto';
import type { Express } from 'express';
import {
  asyncHandler,
  hasPermission,
  HttpError,
  invalidateUserCache,
  requireAnyPermission,
  requireAuth,
  requirePermission,
  type AuthRequest,
} from './auth.ts';
import {
  BACKUP_TABLES,
  createBackupSnapshot,
  db,
  hashPassword,
  logAudit,
  luandaDateOffset,
  luandaToday,
  ROLE_DEFAULT_PERMISSIONS,
  withTransaction,
} from './db.ts';
import { nextFormattedDocNumber } from './routes.ts';
import {
  parseNonNegativeNumber,
  parseNumberInRange,
  parsePositiveIntId,
  parsePositiveNumber,
} from './validation.ts';
import type { EmployeeDocument, EmployeeDocumentCategory, UserPermissions, UserRole } from '../src/types/hms.ts';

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
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) return trimmed;
  return fallback;
}

function sanitizeDocumentDataOrUrl(url: string | undefined): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (trimmed.startsWith('/')) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^data:(image\/(png|jpeg|jpg|webp|gif)|application\/pdf);base64,/i.test(trimmed)) return trimmed;
  return '';
}

const VALID_DOC_CATEGORIES = new Set<EmployeeDocumentCategory>([
  'Identificação (BI/Passaporte)',
  'NIF / Fiscal',
  'INSS / Segurança Social',
  'Contrato de Trabalho',
  'Registo Criminal',
  'Cartão de Sanidade / Médico',
  'Certificado / Formação',
  'Comprovativo Bancário',
  'Outro',
]);

function normalizeEmployeeDocuments(raw: unknown): EmployeeDocument[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: EmployeeDocument[] = [];
  for (const item of raw.slice(0, 30)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    if (!title) continue;
    const cat =
      typeof obj.category === 'string' && VALID_DOC_CATEGORIES.has(obj.category as EmployeeDocumentCategory)
        ? (obj.category as EmployeeDocumentCategory)
        : 'Outro';
    cleaned.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : crypto.randomUUID(),
      title,
      category: cat,
      doc_number: typeof obj.doc_number === 'string' ? obj.doc_number.trim() : '',
      issue_date: typeof obj.issue_date === 'string' ? obj.issue_date.trim() : '',
      expiry_date: typeof obj.expiry_date === 'string' ? obj.expiry_date.trim() : '',
      file_url: sanitizeDocumentDataOrUrl(typeof obj.file_url === 'string' ? obj.file_url : ''),
      file_name: typeof obj.file_name === 'string' ? obj.file_name.trim().slice(0, 120) : '',
      notes: typeof obj.notes === 'string' ? obj.notes.trim() : '',
    });
  }
  return cleaned;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function registerOperationsRoutes(app: Express): void {
  // ---------------- FINANCE ----------------
  app.get(
    '/api/finance/transactions',
    requireAuth,
    requirePermission('finance'),
    asyncHandler(async (req, res) => {
      const { from, to, type } = req.query as { from?: string; to?: string; type?: string };
      let sql = `SELECT * FROM financial_transactions WHERE 1=1`;
      const params: string[] = [];
      if (from) {
        params.push(from);
        sql += ` AND COALESCE(paid_date, due_date) >= $${params.length}`;
      }
      if (to) {
        params.push(to);
        sql += ` AND COALESCE(paid_date, due_date) <= $${params.length}`;
      }
      if (type && type !== 'Todos') {
        params.push(type);
        sql += ` AND type = $${params.length}`;
      }
      sql += ` ORDER BY COALESCE(paid_date, due_date) DESC, id DESC`;
      const rows = await db.all(sql, params);
      res.json({ transactions: rows });
    }),
  );

  app.post(
    '/api/finance/transactions',
    requireAuth,
    requirePermission('finance'),
    asyncHandler(async (req: AuthRequest, res) => {
      const b = req.body;
      if (!b.type || !b.category || !b.description?.trim() || b.amount === undefined || b.amount === null) {
        res.status(400).json({ error: 'Tipo, categoria, descrição e valor são obrigatórios.' });
        return;
      }
      const amount = parsePositiveNumber(b.amount, 'Valor');
      const today = luandaToday();
      const status = b.status || 'Pago';
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [
          b.type,
          b.category,
          b.description.trim(),
          amount,
          b.due_date || today,
          status === 'Pago' ? b.paid_date || today : null,
          status,
          b.payment_method || 'Multicaixa',
          req.authUser!.full_name,
        ],
      );
      const id = Number(inserted!.id);
      await logAudit(
        req.authUser!,
        `Registar ${b.type}`,
        'Financeiro',
        id,
        `${b.category}: ${b.description} (${amount} AOA)`,
      );
      res.status(201).json({ id });
    }),
  );

  app.put(
    '/api/finance/transactions/:id',
    requireAuth,
    requirePermission('finance'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do movimento');
      const b = req.body;
      if (!b.description?.trim() || !b.type || !b.category) {
        res.status(400).json({ error: 'Tipo, categoria e descrição são obrigatórios.' });
        return;
      }
      const amount = parsePositiveNumber(b.amount, 'Valor');
      const paidDate = b.status === 'Pago' ? b.paid_date || luandaToday() : null;
      const result = await db.run(
        `UPDATE financial_transactions SET type=$1, category=$2, description=$3, amount=$4, due_date=$5, paid_date=$6, status=$7, payment_method=$8 WHERE id=$9`,
        [b.type, b.category, b.description.trim(), amount, b.due_date || luandaToday(), paidDate, b.status || 'Pendente', b.payment_method || 'Multicaixa', id],
      );
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Movimento financeiro não encontrado.' });
        return;
      }
      await logAudit(req.authUser!, 'Editar Movimento', 'Financeiro', id, `Movimento #${id} atualizado (${b.status})`);
      res.json({ ok: true });
    }),
  );

  app.delete(
    '/api/finance/transactions/:id',
    requireAuth,
    requirePermission('delete'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do movimento');
      const result = await db.run(`DELETE FROM financial_transactions WHERE id = $1`, [id]);
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Movimento financeiro não encontrado.' });
        return;
      }
      await logAudit(req.authUser!, 'Eliminar Movimento', 'Financeiro', id, `Movimento #${id} eliminado`);
      res.json({ ok: true });
    }),
  );

  // ---------------- BILLING & PAYMENTS ----------------
  app.get(
    '/api/billing/invoices',
    requireAuth,
    requireAnyPermission('create', 'edit', 'finance', 'reports'),
    asyncHandler(async (_req, res) => {
      const rows = await db.all<Record<string, unknown>>(
        `SELECT i.*, g.full_name as guest_name, g.doc_number as guest_doc, r.code as reservation_code
         FROM invoices i
         LEFT JOIN guests g ON g.id = i.guest_id
         LEFT JOIN reservations r ON r.id = i.reservation_id
         ORDER BY i.id DESC`,
      );
      res.json({
        invoices: rows.map((r) => ({ ...r, items: parseJson(r.items_json as string, []) })),
      });
    }),
  );

  app.get(
    '/api/billing/payments',
    requireAuth,
    requireAnyPermission('create', 'edit', 'finance', 'reports'),
    asyncHandler(async (_req, res) => {
      const rows = await db.all(
        `SELECT p.*, i.doc_number as invoice_number, g.full_name as guest_name
         FROM payments p
         LEFT JOIN invoices i ON i.id = p.invoice_id
         LEFT JOIN guests g ON g.id = p.guest_id
         ORDER BY p.id DESC`,
      );
      res.json({ payments: rows });
    }),
  );

  app.post(
    '/api/billing/invoices',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const b = req.body;
      const rawItems: Array<{ description?: string; quantity?: unknown; unit_price?: unknown }> = Array.isArray(b.items)
        ? b.items
        : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Adicione pelo menos um item ao documento.' });
        return;
      }
      const items: Array<{ description: string; quantity: number; unit_price: number; total: number }> = rawItems.map(
        (it) => {
        const desc = String(it?.description || '').trim();
        if (!desc) {
          throw new HttpError(400, 'Todos os itens do documento devem ter descrição.');
        }
        const qty = parsePositiveNumber(it?.quantity ?? 1, 'Quantidade do item');
        const unitPrice = parseNonNegativeNumber(it?.unit_price, 'Preço unitário do item', 0);
        return {
          description: desc,
          quantity: qty,
          unit_price: unitPrice,
          total: qty * unitPrice,
        };
      });
      const docType = (b.doc_type || 'Fatura') as 'Fatura' | 'Recibo' | 'Nota de Pagamento';
      const subtotal = items.reduce((s, it) => s + it.total, 0);
      const discount = parseNonNegativeNumber(b.discount_amount, 'Desconto', 0);
      const taxRate = parseNumberInRange(b.tax_rate, 0, 100, 'Taxa IVA', 14);
      const taxable = Math.max(0, subtotal - discount);
      const taxAmount = Math.round(taxable * (taxRate / 100));
      const totalAmount = taxable + taxAmount;
      const paidNow = parseNonNegativeNumber(b.paid_amount, 'Valor pago', 0);
      const status = paidNow >= totalAmount ? 'Pago' : paidNow > 0 ? 'Parcial' : 'Pendente';
      const today = luandaToday();
      const reservationId = b.reservation_id ? parsePositiveIntId(b.reservation_id, 'ID da reserva') : null;
      const guestId = b.guest_id ? parsePositiveIntId(b.guest_id, 'ID do hóspede') : null;

      const { invoiceId, docNumber } = await withTransaction(async (tx) => {
        const docNum = await nextFormattedDocNumber(docType, tx);
        const invRes = await tx.get<{ id: number }>(
          `INSERT INTO invoices (doc_number, doc_type, reservation_id, guest_id, issue_date, due_date, subtotal, discount_amount, tax_rate, tax_amount, total_amount, paid_amount, status, items_json, notes, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
          [
            docNum,
            docType,
            reservationId,
            guestId,
            b.issue_date || today,
            b.due_date || today,
            subtotal,
            discount,
            taxRate,
            taxAmount,
            totalAmount,
            Math.min(totalAmount, paidNow),
            status,
            JSON.stringify(items),
            b.notes || '',
            req.authUser!.full_name,
          ],
        );
        const createdId = Number(invRes!.id);
        if (paidNow > 0) {
          await tx.run(
            `INSERT INTO payments (invoice_id, reservation_id, guest_id, amount, method, reference, payment_date, notes, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              createdId,
              reservationId,
              guestId,
              paidNow,
              b.payment_method || 'Multicaixa',
              docNum,
              today,
              'Pagamento na emissão do documento',
              req.authUser!.full_name,
            ],
          );
          await tx.run(
            `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, reference_type, reference_id, created_by)
             VALUES ('Receita', 'Hospedagem', $1, $2, $3, $4, 'Pago', $5, 'invoice', $6, $7)`,
            [
              `Documento ${docNum}`,
              paidNow,
              today,
              today,
              b.payment_method || 'Multicaixa',
              createdId,
              req.authUser!.full_name,
            ],
          );
        }
        return { invoiceId: createdId, docNumber: docNum };
      });

      await logAudit(req.authUser!, `Emitir ${docType}`, 'Faturação', invoiceId, `${docNumber} (${totalAmount} AOA)`);
      res.status(201).json({ id: invoiceId, doc_number: docNumber });
    }),
  );

  app.post(
    '/api/billing/invoices/:id/pay',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const invoiceId = parsePositiveIntId(req.params.id, 'ID do documento');
      const { amount, method, reference, notes } = req.body;
      const payAmt = parsePositiveNumber(amount, 'Valor do pagamento');
      const today = luandaToday();

      const { newStatus, newPaid, docNumber } = await withTransaction(async (tx) => {
        const inv = await tx.get<{
          id: number;
          doc_number: string;
          reservation_id: number | null;
          guest_id: number | null;
          total_amount: number;
          paid_amount: number;
        }>(`SELECT * FROM invoices WHERE id = $1 FOR UPDATE`, [invoiceId]);
        if (!inv) {
          throw new HttpError(404, 'Documento não encontrado.');
        }
        const updatedPaid = Math.min(inv.total_amount, inv.paid_amount + payAmt);
        const updatedStatus = updatedPaid >= inv.total_amount ? 'Pago' : 'Parcial';

        await tx.run(`UPDATE invoices SET paid_amount = $1, status = $2 WHERE id = $3`, [updatedPaid, updatedStatus, invoiceId]);
        await tx.run(
          `INSERT INTO payments (invoice_id, reservation_id, guest_id, amount, method, reference, payment_date, notes, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            invoiceId,
            inv.reservation_id,
            inv.guest_id,
            payAmt,
            method || 'Multicaixa',
            reference || inv.doc_number,
            today,
            notes || '',
            req.authUser!.full_name,
          ],
        );
        await tx.run(
          `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, reference_type, reference_id, created_by)
           VALUES ('Receita', 'Hospedagem', $1, $2, $3, $4, 'Pago', $5, 'invoice', $6, $7)`,
          [
            `Pagamento ${inv.doc_number}`,
            payAmt,
            today,
            today,
            method || 'Multicaixa',
            invoiceId,
            req.authUser!.full_name,
          ],
        );
        return { newStatus: updatedStatus, newPaid: updatedPaid, docNumber: inv.doc_number };
      });

      await logAudit(req.authUser!, 'Registar Pagamento', 'Faturação', invoiceId, `${payAmt} AOA em ${docNumber}`);
      res.json({ ok: true, status: newStatus, paid_amount: newPaid });
    }),
  );

  // ---------------- RESTAURANT & BAR (POS) ----------------
  app.get(
    '/api/pos/overview',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const [products, tables, orders] = await Promise.all([
        db.all<Record<string, unknown>>(`SELECT * FROM pos_products ORDER BY category ASC, name ASC`),
        db.all(`SELECT * FROM pos_tables ORDER BY number ASC`),
        db.all<Record<string, unknown>>(
          `SELECT o.*, t.number as table_number, r.code as reservation_code, rm.number as room_number, g.full_name as guest_name
           FROM pos_orders o
           LEFT JOIN pos_tables t ON t.id = o.table_id
           LEFT JOIN reservations r ON r.id = o.reservation_id
           LEFT JOIN rooms rm ON rm.id = r.room_id
           LEFT JOIN guests g ON g.id = COALESCE(o.guest_id, r.guest_id)
           ORDER BY o.id DESC LIMIT 80`,
        ),
      ]);
      const orderIds = orders.map((o) => Number(o.id));
      const allOrderItems =
        orderIds.length > 0
          ? await db.all<Record<string, unknown>>(`SELECT * FROM pos_order_items WHERE order_id = ANY($1::int[])`, [
              orderIds,
            ])
          : [];
      const itemsByOrder = new Map<number, Array<Record<string, unknown>>>();
      for (const item of allOrderItems) {
        const oid = Number(item.order_id);
        const list = itemsByOrder.get(oid) || [];
        list.push(item);
        itemsByOrder.set(oid, list);
      }
      res.json({
        products: products.map((p) => ({ ...p, is_available: p.is_available === 1 })),
        tables,
        orders: orders.map((o) => ({ ...o, items: itemsByOrder.get(Number(o.id)) || [] })),
      });
    }),
  );

  app.post(
    '/api/pos/products',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const b = req.body;
      if (!b.name?.trim() || !b.category) {
        res.status(400).json({ error: 'Nome e categoria do produto são obrigatórios.' });
        return;
      }
      const price = parseNonNegativeNumber(b.price, 'Preço', 0);
      const cost = parseNonNegativeNumber(b.cost, 'Custo', 0);
      const stockItemId = b.stock_item_id ? parsePositiveIntId(b.stock_item_id, 'ID do artigo de stock') : null;
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO pos_products (name, category, price, cost, stock_item_id, is_available, description)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          b.name.trim(),
          b.category,
          price,
          cost,
          stockItemId,
          b.is_available !== false && b.is_available !== 0 ? 1 : 0,
          b.description || '',
        ],
      );
      const id = Number(inserted!.id);
      await logAudit(req.authUser!, 'Criar Produto POS', 'Restaurante & Bar', id, b.name.trim());
      res.status(201).json({ id });
    }),
  );

  app.put(
    '/api/pos/products/:id',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do produto');
      const b = req.body;
      if (!b.name?.trim() || !b.category) {
        res.status(400).json({ error: 'Nome e categoria do produto são obrigatórios.' });
        return;
      }
      const price = parseNonNegativeNumber(b.price, 'Preço', 0);
      const cost = parseNonNegativeNumber(b.cost, 'Custo', 0);
      const stockItemId = b.stock_item_id ? parsePositiveIntId(b.stock_item_id, 'ID do artigo de stock') : null;
      const result = await db.run(
        `UPDATE pos_products SET name=$1, category=$2, price=$3, cost=$4, stock_item_id=$5, is_available=$6, description=$7 WHERE id=$8`,
        [
          b.name.trim(),
          b.category,
          price,
          cost,
          stockItemId,
          b.is_available !== false && b.is_available !== 0 ? 1 : 0,
          b.description || '',
          id,
        ],
      );
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Produto não encontrado.' });
        return;
      }
      await logAudit(req.authUser!, 'Editar Produto POS', 'Restaurante & Bar', id, b.name.trim());
      res.json({ ok: true });
    }),
  );

  app.delete(
    '/api/pos/products/:id',
    requireAuth,
    requirePermission('delete'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do produto');
      const result = await db.run(`DELETE FROM pos_products WHERE id = $1`, [id]);
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Produto não encontrado.' });
        return;
      }
      await logAudit(req.authUser!, 'Eliminar Produto POS', 'Restaurante & Bar', id, `Produto #${id} eliminado`);
      res.json({ ok: true });
    }),
  );

  app.put(
    '/api/pos/tables/:id',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID da mesa');
      const { status } = req.body;
      const result = await db.run(`UPDATE pos_tables SET status = $1 WHERE id = $2`, [status, id]);
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Mesa não encontrada.' });
        return;
      }
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/pos/orders',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const { table_id, reservation_id, payment_mode, payment_method, items, notes, close_now } = req.body as {
        table_id?: number | null;
        reservation_id?: number | null;
        payment_mode: 'Imediato' | 'Conta do Quarto';
        payment_method?: string;
        items: Array<{ product_id: number; quantity: number }>;
        notes?: string;
        close_now?: boolean;
      };
      if (!items || items.length === 0) {
        res.status(400).json({ error: 'Selecione pelo menos um produto para o pedido.' });
        return;
      }

      let guestId: number | null = null;
      let roomId: number | null = null;
      if (reservation_id) {
        const resRow = await db.get<{ guest_id: number; room_id: number; status: string }>(
          `SELECT guest_id, room_id, status FROM reservations WHERE id = $1`,
          [Number(reservation_id)],
        );
        if (!resRow || resRow.status !== 'Check-in') {
          res.status(400).json({ error: 'A reserva selecionada não está em hospedagem ativa (Check-in).' });
          return;
        }
        guestId = resRow.guest_id;
        roomId = resRow.room_id;
      }

      const settings = await db.get<{ tax_rate: number }>(`SELECT tax_rate FROM hotel_settings WHERE id = 1`);
      const taxRate = settings?.tax_rate ?? 14;
      const today = luandaToday();

      const { orderId, totalAmount, orderCode } = await withTransaction(async (tx) => {
        const seqRow = await tx.get<{ next_id: number }>(`SELECT nextval('pos_order_code_seq') as next_id`);
        const nextNum = Number(seqRow?.next_id ?? 1);
        const generatedCode = `PED-${today.slice(0, 4)}-${String(nextNum).padStart(4, '0')}`;
        let subtotal = 0;
        const resolvedItems: Array<{
          product_id: number;
          name: string;
          category: string;
          qty: number;
          price: number;
          total: number;
          stock_item_id: number | null;
        }> = [];

        for (const it of items) {
          const prod = await tx.get<{
            id: number;
            name: string;
            category: string;
            price: number;
            stock_item_id: number | null;
          }>(`SELECT * FROM pos_products WHERE id = $1`, [Number(it.product_id)]);
          if (!prod) continue;
          const qty = Math.max(1, Number(it.quantity));
          const lineTotal = prod.price * qty;
          subtotal += lineTotal;
          resolvedItems.push({
            product_id: prod.id,
            name: prod.name,
            category: prod.category,
            qty,
            price: prod.price,
            total: lineTotal,
            stock_item_id: prod.stock_item_id,
          });
        }

        if (resolvedItems.length === 0) {
          throw new Error('Nenhum produto válido encontrado no pedido.');
        }

        const taxAmount = Math.round(subtotal * (taxRate / 100));
        const grandTotal = subtotal + taxAmount;
        const status = close_now ? 'Fechado' : 'Em Preparação';
        const nowIso = new Date().toISOString();

        const orderRes = await tx.get<{ id: number }>(
          `INSERT INTO pos_orders (order_code, table_id, reservation_id, guest_id, status, payment_mode, payment_method, subtotal, tax_amount, total_amount, notes, created_by, closed_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
          [
            generatedCode,
            table_id ? Number(table_id) : null,
            reservation_id ? Number(reservation_id) : null,
            guestId,
            status,
            payment_mode || 'Imediato',
            payment_method || null,
            subtotal,
            taxAmount,
            grandTotal,
            notes || '',
            req.authUser!.full_name,
            close_now ? nowIso : null,
          ],
        );
        const createdOrderId = Number(orderRes!.id);

        for (const ri of resolvedItems) {
          await tx.run(
            `INSERT INTO pos_order_items (order_id, product_id, product_name, quantity, unit_price, total_price) VALUES ($1, $2, $3, $4, $5, $6)`,
            [createdOrderId, ri.product_id, ri.name, ri.qty, ri.price, ri.total],
          );

          if (ri.stock_item_id) {
            await tx.run(
              `UPDATE stock_items SET quantity = GREATEST(0, quantity - $1), updated_at = $2 WHERE id = $3`,
              [ri.qty, nowIso, ri.stock_item_id],
            );
            await tx.run(
              `INSERT INTO stock_movements (item_id, type, quantity, reason, unit_cost, created_by) VALUES ($1, 'Saída', $2, $3, 0, $4)`,
              [ri.stock_item_id, ri.qty, `Consumo POS ${generatedCode}`, req.authUser!.full_name],
            );
          }
        }

        if (table_id && !close_now) {
          await tx.run(`UPDATE pos_tables SET status = 'Ocupada' WHERE id = $1`, [Number(table_id)]);
        }

        if (payment_mode === 'Conta do Quarto' && reservation_id && roomId) {
          const isBar = resolvedItems.some((i) => i.category.includes('Bar') || i.category === 'Bebidas');
          await tx.run(
            `INSERT INTO room_charges (reservation_id, room_id, source, description, quantity, unit_price, total_amount, reference_id, created_by)
             VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $8)`,
            [
              Number(reservation_id),
              roomId,
              isBar ? 'Bar' : 'Restaurante',
              `Pedido ${generatedCode} (${resolvedItems.map((i) => `${i.qty}x ${i.name}`).join(', ')})`,
              subtotal,
              subtotal,
              createdOrderId,
              req.authUser!.full_name,
            ],
          );
        } else if (close_now && payment_mode === 'Imediato') {
          const docNumber = await nextFormattedDocNumber('Recibo', tx);
          const invRes = await tx.get<{ id: number }>(
            `INSERT INTO invoices (doc_number, doc_type, reservation_id, guest_id, issue_date, due_date, subtotal, discount_amount, tax_rate, tax_amount, total_amount, paid_amount, status, items_json, notes, created_by)
             VALUES ($1, 'Recibo', NULL, $2, $3, $4, $5, 0, $6, $7, $8, $9, 'Pago', $10, $11, $12) RETURNING id`,
            [
              docNumber,
              guestId,
              today,
              today,
              subtotal,
              taxRate,
              taxAmount,
              grandTotal,
              grandTotal,
              JSON.stringify(
                resolvedItems.map((i) => ({ description: i.name, quantity: i.qty, unit_price: i.price, total: i.total })),
              ),
              `Consumo Restaurante/Bar ${generatedCode}`,
              req.authUser!.full_name,
            ],
          );
          await tx.run(
            `INSERT INTO payments (invoice_id, guest_id, amount, method, reference, payment_date, notes, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              Number(invRes!.id),
              guestId,
              grandTotal,
              payment_method || 'Multicaixa',
              generatedCode,
              today,
              `Pedido ${generatedCode}`,
              req.authUser!.full_name,
            ],
          );
          const hasBar = resolvedItems.some((i) => i.category.includes('Bar') || i.category === 'Bebidas');
          await tx.run(
            `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, reference_type, reference_id, created_by)
             VALUES ('Receita', $1, $2, $3, $4, $5, 'Pago', $6, 'pos_order', $7, $8)`,
            [
              hasBar ? 'Bar' : 'Restaurante',
              `Venda POS ${generatedCode}`,
              grandTotal,
              today,
              today,
              payment_method || 'Multicaixa',
              createdOrderId,
              req.authUser!.full_name,
            ],
          );
        }

        return { orderId: createdOrderId, totalAmount: grandTotal, orderCode: generatedCode };
      });

      await logAudit(req.authUser!, 'Criar Pedido POS', 'Restaurante & Bar', orderId, `${orderCode} (${totalAmount} AOA)`);
      res.status(201).json({ id: orderId, order_code: orderCode });
    }),
  );

  app.post(
    '/api/pos/orders/:id/close',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const orderId = parsePositiveIntId(req.params.id, 'ID do pedido');
      const { payment_method } = req.body;
      const today = luandaToday();
      const nowIso = new Date().toISOString();

      const orderCode = await withTransaction(async (tx) => {
        const order = await tx.get<{
          id: number;
          order_code: string;
          table_id: number | null;
          guest_id: number | null;
          subtotal: number;
          tax_amount: number;
          total_amount: number;
          payment_mode: string;
          status: string;
        }>(`SELECT * FROM pos_orders WHERE id = $1 FOR UPDATE`, [orderId]);
        if (!order || order.status === 'Fechado') {
          throw new HttpError(400, 'Pedido inválido ou já fechado.');
        }

        await tx.run(`UPDATE pos_orders SET status = 'Fechado', payment_method = $1, closed_at = $2 WHERE id = $3`, [
          payment_method || 'Multicaixa',
          nowIso,
          orderId,
        ]);
        if (order.table_id) {
          await tx.run(`UPDATE pos_tables SET status = 'Livre' WHERE id = $1`, [order.table_id]);
        }
        if (order.payment_mode === 'Imediato') {
          const settingsRow = await tx.get<{ tax_rate: number }>(`SELECT tax_rate FROM hotel_settings WHERE id = 1`);
          const taxRate = settingsRow?.tax_rate ?? 14;
          const orderItems = await tx.all<{
            product_name: string;
            quantity: number;
            unit_price: number;
            total_price: number;
            category: string | null;
          }>(
            `SELECT poi.product_name, poi.quantity, poi.unit_price, poi.total_price, pp.category
             FROM pos_order_items poi
             LEFT JOIN pos_products pp ON pp.id = poi.product_id
             WHERE poi.order_id = $1`,
            [orderId],
          );
          const hasBar = orderItems.some((i) => i.category?.includes('Bar') || i.category === 'Bebidas');
          const docNumber = await nextFormattedDocNumber('Recibo', tx);
          const invRes = await tx.get<{ id: number }>(
            `INSERT INTO invoices (doc_number, doc_type, guest_id, issue_date, due_date, subtotal, discount_amount, tax_rate, tax_amount, total_amount, paid_amount, status, items_json, notes, created_by)
             VALUES ($1, 'Recibo', $2, $3, $4, $5, 0, $6, $7, $8, $9, 'Pago', $10, $11, $12) RETURNING id`,
            [
              docNumber,
              order.guest_id,
              today,
              today,
              order.subtotal,
              taxRate,
              order.tax_amount,
              order.total_amount,
              order.total_amount,
              JSON.stringify(
                orderItems.map((i) => ({
                  description: i.product_name,
                  quantity: i.quantity,
                  unit_price: i.unit_price,
                  total: i.total_price,
                })),
              ),
              `Liquidação Pedido ${order.order_code}`,
              req.authUser!.full_name,
            ],
          );
          await tx.run(
            `INSERT INTO payments (invoice_id, guest_id, amount, method, reference, payment_date, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              Number(invRes!.id),
              order.guest_id,
              order.total_amount,
              payment_method || 'Multicaixa',
              order.order_code,
              today,
              'POS',
              req.authUser!.full_name,
            ],
          );
          await tx.run(
            `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, reference_type, reference_id, created_by)
             VALUES ('Receita', $1, $2, $3, $4, $5, 'Pago', $6, 'pos_order', $7, $8)`,
            [
              hasBar ? 'Bar' : 'Restaurante',
              `Fecho Pedido ${order.order_code}`,
              order.total_amount,
              today,
              today,
              payment_method || 'Multicaixa',
              orderId,
              req.authUser!.full_name,
            ],
          );
        }
        return order.order_code;
      });

      await logAudit(req.authUser!, 'Fechar Pedido POS', 'Restaurante & Bar', orderId, `Pedido ${orderCode} fechado`);
      res.json({ ok: true });
    }),
  );

  // ---------------- STOCK & SUPPLIERS ----------------
  app.get(
    '/api/stock/overview',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const [items, suppliers, movements] = await Promise.all([
        db.all(
          `SELECT s.*, sup.name as supplier_name FROM stock_items s LEFT JOIN suppliers sup ON sup.id = s.supplier_id ORDER BY s.name ASC`,
        ),
        db.all(`SELECT * FROM suppliers ORDER BY name ASC`),
        db.all(
          `SELECT m.*, s.name as item_name FROM stock_movements m JOIN stock_items s ON s.id = m.item_id ORDER BY m.id DESC LIMIT 100`,
        ),
      ]);
      res.json({ items, suppliers, movements });
    }),
  );

  app.post(
    '/api/stock/suppliers',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const b = req.body;
      if (!b.name?.trim() || !b.phone?.trim()) {
        res.status(400).json({ error: 'Nome e telefone do fornecedor são obrigatórios.' });
        return;
      }
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO suppliers (name, nif, phone, email, address, category) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [b.name.trim(), b.nif || '', b.phone.trim(), b.email || '', b.address || '', b.category || 'Geral'],
      );
      const id = Number(inserted!.id);
      await logAudit(req.authUser!, 'Criar Fornecedor', 'Stock', id, b.name.trim());
      res.status(201).json({ id });
    }),
  );

  app.put(
    '/api/stock/suppliers/:id',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do fornecedor');
      const b = req.body;
      if (!b.name?.trim() || !b.phone?.trim()) {
        res.status(400).json({ error: 'Nome e telefone do fornecedor são obrigatórios.' });
        return;
      }
      const result = await db.run(
        `UPDATE suppliers SET name=$1, nif=$2, phone=$3, email=$4, address=$5, category=$6 WHERE id=$7`,
        [b.name.trim(), b.nif || '', b.phone.trim(), b.email || '', b.address || '', b.category || 'Geral', id],
      );
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Fornecedor não encontrado.' });
        return;
      }
      await logAudit(req.authUser!, 'Editar Fornecedor', 'Stock', id, b.name.trim());
      res.json({ ok: true });
    }),
  );

  app.delete(
    '/api/stock/suppliers/:id',
    requireAuth,
    requirePermission('delete'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do fornecedor');
      const result = await db.run(`DELETE FROM suppliers WHERE id = $1`, [id]);
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Fornecedor não encontrado.' });
        return;
      }
      await logAudit(req.authUser!, 'Eliminar Fornecedor', 'Stock', id, `Fornecedor #${id} eliminado`);
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/stock/items',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const b = req.body;
      if (!b.name?.trim() || !b.sku?.trim() || !b.category) {
        res.status(400).json({ error: 'Nome, SKU e categoria do artigo são obrigatórios.' });
        return;
      }
      const qty = parseNonNegativeNumber(b.quantity, 'Quantidade', 0);
      const minStock = parseNonNegativeNumber(b.min_stock, 'Stock mínimo', 5);
      const unitCost = parseNonNegativeNumber(b.unit_cost, 'Custo unitário', 0);
      const supplierId = b.supplier_id ? parsePositiveIntId(b.supplier_id, 'ID do fornecedor') : null;
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO stock_items (name, sku, category, unit, quantity, min_stock, unit_cost, expiry_date, supplier_id, location)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [
          b.name.trim(),
          b.sku.trim(),
          b.category,
          b.unit || 'un',
          qty,
          minStock,
          unitCost,
          b.expiry_date || null,
          supplierId,
          b.location || 'Armazém Central',
        ],
      );
      const id = Number(inserted!.id);
      await logAudit(req.authUser!, 'Criar Artigo Stock', 'Stock', id, b.name.trim());
      res.status(201).json({ id });
    }),
  );

  app.put(
    '/api/stock/items/:id',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do artigo');
      const b = req.body;
      if (!b.name?.trim() || !b.sku?.trim() || !b.category) {
        res.status(400).json({ error: 'Nome, SKU e categoria do artigo são obrigatórios.' });
        return;
      }
      const minStock = parseNonNegativeNumber(b.min_stock, 'Stock mínimo', 5);
      const unitCost = parseNonNegativeNumber(b.unit_cost, 'Custo unitário', 0);
      const supplierId = b.supplier_id ? parsePositiveIntId(b.supplier_id, 'ID do fornecedor') : null;
      const result = await db.run(
        `UPDATE stock_items SET name=$1, sku=$2, category=$3, unit=$4, min_stock=$5, unit_cost=$6, expiry_date=$7, supplier_id=$8, location=$9, updated_at=$10 WHERE id=$11`,
        [
          b.name.trim(),
          b.sku.trim(),
          b.category,
          b.unit || 'un',
          minStock,
          unitCost,
          b.expiry_date || null,
          supplierId,
          b.location || 'Armazém Central',
          new Date().toISOString(),
          id,
        ],
      );
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Artigo não encontrado.' });
        return;
      }
      await logAudit(req.authUser!, 'Editar Artigo Stock', 'Stock', id, b.name.trim());
      res.json({ ok: true });
    }),
  );

  app.delete(
    '/api/stock/items/:id',
    requireAuth,
    requirePermission('delete'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do artigo');
      const result = await db.run(`DELETE FROM stock_items WHERE id = $1`, [id]);
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Artigo não encontrado.' });
        return;
      }
      await logAudit(req.authUser!, 'Eliminar Artigo Stock', 'Stock', id, `Artigo #${id} eliminado`);
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/stock/movements',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const { item_id, type, quantity, reason, unit_cost, supplier_id, register_expense } = req.body;
      if (!item_id || !type) {
        res.status(400).json({ error: 'Artigo, tipo e quantidade positiva são obrigatórios.' });
        return;
      }
      const itemId = parsePositiveIntId(item_id, 'ID do artigo');
      const qty = parsePositiveNumber(quantity, 'Quantidade');
      const parsedUnitCost =
        unit_cost !== undefined && unit_cost !== null && unit_cost !== ''
          ? parseNonNegativeNumber(unit_cost, 'Custo unitário', 0)
          : null;
      const supplierId = supplier_id ? parsePositiveIntId(supplier_id, 'ID do fornecedor') : null;
      const nowIso = new Date().toISOString();

      const { itemName, newQty } = await withTransaction(async (tx) => {
        const item = await tx.get<{ id: number; name: string; quantity: number; unit_cost: number }>(
          `SELECT * FROM stock_items WHERE id = $1 FOR UPDATE`,
          [itemId],
        );
        if (!item) {
          throw new HttpError(404, 'Artigo não encontrado.');
        }

        const delta = type === 'Entrada' ? qty : type === 'Saída' ? -qty : qty - item.quantity;
        const computedQty = Math.max(0, type === 'Ajuste' ? qty : item.quantity + delta);

        await tx.run(
          `UPDATE stock_items SET quantity = $1, unit_cost = COALESCE($2, unit_cost), updated_at = $3 WHERE id = $4`,
          [computedQty, parsedUnitCost, nowIso, item.id],
        );
        await tx.run(
          `INSERT INTO stock_movements (item_id, type, quantity, reason, unit_cost, supplier_id, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            item.id,
            type,
            qty,
            reason || type,
            parsedUnitCost ?? item.unit_cost,
            supplierId,
            req.authUser!.full_name,
          ],
        );
        if (type === 'Entrada' && register_expense) {
          const totalCost = qty * (parsedUnitCost ?? item.unit_cost);
          if (totalCost > 0) {
            const today = luandaToday();
            await tx.run(
              `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, created_by)
               VALUES ('Despesa', 'Compras', $1, $2, $3, $4, 'Pago', 'Transferência Bancária', $5)`,
              [`Compra stock: ${qty}x ${item.name}`, totalCost, today, today, req.authUser!.full_name],
            );
          }
        }
        return { itemName: item.name, newQty: computedQty };
      });

      await logAudit(req.authUser!, `Movimento Stock (${type})`, 'Stock', itemId, `${itemName}: ${qty}`);
      res.json({ ok: true, quantity: newQty });
    }),
  );

  // ---------------- EMPLOYEES (HR) ----------------
  app.get(
    '/api/employees/overview',
    requireAuth,
    asyncHandler(async (req: AuthRequest, res) => {
      const canViewSensitive = hasPermission(req.authUser!, 'finance') || hasPermission(req.authUser!, 'users');
      const [rawEmployees, attendance, leaves] = await Promise.all([
        db.all<Record<string, unknown>>(`SELECT * FROM employees ORDER BY department ASC, full_name ASC`),
        db.all(
          `SELECT a.*, e.full_name as employee_name, e.department FROM employee_attendance a JOIN employees e ON e.id = a.employee_id ORDER BY a.date DESC, a.id DESC LIMIT 100`,
        ),
        db.all(
          `SELECT l.*, e.full_name as employee_name, e.department FROM employee_leaves l JOIN employees e ON e.id = l.employee_id ORDER BY l.id DESC`,
        ),
      ]);
      const employees = rawEmployees.map((emp) => {
        if (canViewSensitive) {
          return {
            ...emp,
            documents: normalizeEmployeeDocuments(parseJson<unknown[]>(emp.documents_json as string | undefined, [])),
          };
        }
        return {
          id: emp.id,
          employee_code: emp.employee_code,
          full_name: emp.full_name,
          photo_url: emp.photo_url,
          role_title: emp.role_title,
          department: emp.department,
          phone: emp.phone,
          email: emp.email,
          shift: emp.shift,
          schedule_days: emp.schedule_days,
          hire_date: emp.hire_date,
          status: emp.status,
          salary: 0,
          allowances: 0,
          doc_type: '',
          doc_number: '',
          nif: '',
          inss_number: '',
          iban: '',
          bank_name: '',
          bank_account_holder: '',
          bank_account_number: '',
          payment_preference: '',
          criminal_record_status: '',
          documents: [],
        };
      });
      res.json({ employees, attendance, leaves });
    }),
  );

  app.post(
    '/api/employees',
    requireAuth,
    requireAnyPermission('users', 'finance'),
    asyncHandler(async (req: AuthRequest, res) => {
      const b = req.body as Record<string, unknown>;
      const fullName = typeof b.full_name === 'string' ? b.full_name.trim() : '';
      const roleTitle = typeof b.role_title === 'string' ? b.role_title.trim() : '';
      const department = typeof b.department === 'string' ? b.department.trim() : '';
      const phone = typeof b.phone === 'string' ? b.phone.trim() : '';
      if (!fullName || !roleTitle || !department || !phone) {
        res.status(400).json({ error: 'Nome completo, departamento, cargo e telefone são obrigatórios.' });
        return;
      }

      const salary = Number(b.salary ?? 0);
      const allowances = Number(b.allowances ?? 0);
      if (Number.isNaN(salary) || salary < 0 || Number.isNaN(allowances) || allowances < 0) {
        res.status(400).json({ error: 'Salário base e subsídios devem ser valores numéricos não negativos.' });
        return;
      }

      const maxIdRow = await db.get<{ m: number }>(`SELECT COALESCE(MAX(id), 0) as m FROM employees`);
      const providedCode = typeof b.employee_code === 'string' ? b.employee_code.trim() : '';
      const employeeCode = providedCode || `EMP-${String((maxIdRow?.m ?? 0) + 1).padStart(3, '0')}`;
      const docsJson = JSON.stringify(normalizeEmployeeDocuments(b.documents));
      const photoUrl = sanitizeImageDataOrUrl(typeof b.photo_url === 'string' ? b.photo_url : '');
      const bankHolder =
        typeof b.bank_account_holder === 'string' && b.bank_account_holder.trim()
          ? b.bank_account_holder.trim()
          : fullName;

      const inserted = await db.get<{ id: number }>(
        `INSERT INTO employees (
          employee_code, full_name, photo_url, birth_date, gender, marital_status, nationality,
          doc_type, doc_number, doc_issue_date, doc_expiry_date, nif, inss_number,
          health_card_expiry, criminal_record_status, role_title, department,
          phone, alt_phone, email, address, city, emergency_contact_name, emergency_contact_phone,
          contract_type, contract_end_date, salary, allowances, shift, schedule_days, hire_date, status,
          bank_name, bank_account_holder, bank_account_number, iban, payment_preference, documents_json, notes
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8, $9, $10, $11, $12, $13,
          $14, $15, $16, $17,
          $18, $19, $20, $21, $22, $23, $24,
          $25, $26, $27, $28, $29, $30, $31, $32,
          $33, $34, $35, $36, $37, $38, $39
        ) RETURNING id`,
        [
          employeeCode,
          fullName,
          photoUrl,
          String(b.birth_date || ''),
          String(b.gender || ''),
          String(b.marital_status || ''),
          String(b.nationality || 'Angolana'),
          String(b.doc_type || 'BI'),
          String(b.doc_number || '').trim(),
          String(b.doc_issue_date || ''),
          String(b.doc_expiry_date || ''),
          String(b.nif || '').trim(),
          String(b.inss_number || '').trim(),
          String(b.health_card_expiry || ''),
          String(b.criminal_record_status || 'Válido'),
          roleTitle,
          department,
          phone,
          String(b.alt_phone || '').trim(),
          String(b.email || '').trim(),
          String(b.address || '').trim(),
          String(b.city || 'Luanda').trim(),
          String(b.emergency_contact_name || '').trim(),
          String(b.emergency_contact_phone || '').trim(),
          String(b.contract_type || 'Tempo Indeterminado'),
          String(b.contract_end_date || ''),
          salary,
          allowances,
          String(b.shift || 'Manhã (06h-14h)'),
          String(b.schedule_days || 'Seg - Sáb'),
          String(b.hire_date || luandaToday()),
          String(b.status || 'Ativo'),
          String(b.bank_name || '').trim(),
          bankHolder,
          String(b.bank_account_number || '').trim(),
          String(b.iban || '').trim().toUpperCase(),
          String(b.payment_preference || 'Transferência Bancária'),
          docsJson,
          String(b.notes || ''),
        ],
      );
      const id = Number(inserted!.id);
      await logAudit(req.authUser!, 'Registar Funcionário', 'Recursos Humanos', id, `${employeeCode} — ${fullName}`);
      res.status(201).json({ id, employee_code: employeeCode });
    }),
  );

  app.put(
    '/api/employees/:id',
    requireAuth,
    requireAnyPermission('users', 'finance'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do funcionário');
      const existing = await db.get<{ id: number; employee_code: string }>(
        `SELECT id, employee_code FROM employees WHERE id = $1`,
        [id],
      );
      if (!existing) {
        res.status(404).json({ error: 'Funcionário não encontrado.' });
        return;
      }

      const b = req.body as Record<string, unknown>;
      const fullName = typeof b.full_name === 'string' ? b.full_name.trim() : '';
      const roleTitle = typeof b.role_title === 'string' ? b.role_title.trim() : '';
      const department = typeof b.department === 'string' ? b.department.trim() : '';
      const phone = typeof b.phone === 'string' ? b.phone.trim() : '';
      if (!fullName || !roleTitle || !department || !phone) {
        res.status(400).json({ error: 'Nome completo, departamento, cargo e telefone são obrigatórios.' });
        return;
      }

      const salary = Number(b.salary ?? 0);
      const allowances = Number(b.allowances ?? 0);
      if (Number.isNaN(salary) || salary < 0 || Number.isNaN(allowances) || allowances < 0) {
        res.status(400).json({ error: 'Salário base e subsídios devem ser valores numéricos não negativos.' });
        return;
      }

      const employeeCode =
        typeof b.employee_code === 'string' && b.employee_code.trim()
          ? b.employee_code.trim()
          : existing.employee_code || `EMP-${String(id).padStart(3, '0')}`;
      const docsJson = JSON.stringify(normalizeEmployeeDocuments(b.documents));
      const photoUrl = sanitizeImageDataOrUrl(typeof b.photo_url === 'string' ? b.photo_url : '');
      const bankHolder =
        typeof b.bank_account_holder === 'string' && b.bank_account_holder.trim()
          ? b.bank_account_holder.trim()
          : fullName;

      await db.run(
        `UPDATE employees SET
          employee_code=$1, full_name=$2, photo_url=$3, birth_date=$4, gender=$5, marital_status=$6, nationality=$7,
          doc_type=$8, doc_number=$9, doc_issue_date=$10, doc_expiry_date=$11, nif=$12, inss_number=$13,
          health_card_expiry=$14, criminal_record_status=$15, role_title=$16, department=$17,
          phone=$18, alt_phone=$19, email=$20, address=$21, city=$22, emergency_contact_name=$23, emergency_contact_phone=$24,
          contract_type=$25, contract_end_date=$26, salary=$27, allowances=$28, shift=$29, schedule_days=$30, hire_date=$31, status=$32,
          bank_name=$33, bank_account_holder=$34, bank_account_number=$35, iban=$36, payment_preference=$37, documents_json=$38, notes=$39
         WHERE id=$40`,
        [
          employeeCode,
          fullName,
          photoUrl,
          String(b.birth_date || ''),
          String(b.gender || ''),
          String(b.marital_status || ''),
          String(b.nationality || 'Angolana'),
          String(b.doc_type || 'BI'),
          String(b.doc_number || '').trim(),
          String(b.doc_issue_date || ''),
          String(b.doc_expiry_date || ''),
          String(b.nif || '').trim(),
          String(b.inss_number || '').trim(),
          String(b.health_card_expiry || ''),
          String(b.criminal_record_status || 'Válido'),
          roleTitle,
          department,
          phone,
          String(b.alt_phone || '').trim(),
          String(b.email || '').trim(),
          String(b.address || '').trim(),
          String(b.city || 'Luanda').trim(),
          String(b.emergency_contact_name || '').trim(),
          String(b.emergency_contact_phone || '').trim(),
          String(b.contract_type || 'Tempo Indeterminado'),
          String(b.contract_end_date || ''),
          salary,
          allowances,
          String(b.shift || 'Manhã (06h-14h)'),
          String(b.schedule_days || 'Seg - Sáb'),
          String(b.hire_date || luandaToday()),
          String(b.status || 'Ativo'),
          String(b.bank_name || '').trim(),
          bankHolder,
          String(b.bank_account_number || '').trim(),
          String(b.iban || '').trim().toUpperCase(),
          String(b.payment_preference || 'Transferência Bancária'),
          docsJson,
          String(b.notes || ''),
          id,
        ],
      );
      await logAudit(req.authUser!, 'Editar Funcionário', 'Recursos Humanos', id, `${employeeCode} — ${fullName}`);
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/employees/attendance',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const b = req.body;
      const employeeId = parsePositiveIntId(b.employee_id, 'ID do funcionário');
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO employee_attendance (employee_id, date, status, check_in_time, check_out_time, notes)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [
          employeeId,
          b.date || luandaToday(),
          b.status,
          b.check_in_time || '',
          b.check_out_time || '',
          b.notes || '',
        ],
      );
      const id = Number(inserted!.id);
      await logAudit(req.authUser!, 'Registar Assiduidade', 'Recursos Humanos', id, `Estado ${b.status}`);
      res.status(201).json({ id });
    }),
  );

  app.post(
    '/api/employees/leaves',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const b = req.body;
      const employeeId = parsePositiveIntId(b.employee_id, 'ID do funcionário');
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO employee_leaves (employee_id, type, start_date, end_date, status, notes)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [employeeId, b.type, b.start_date, b.end_date, b.status || 'Aprovada', b.notes || ''],
      );
      if ((b.status || 'Aprovada') === 'Aprovada' && b.type === 'Férias') {
        const today = luandaToday();
        if (b.start_date <= today && b.end_date >= today) {
          await db.run(`UPDATE employees SET status = 'Férias' WHERE id = $1`, [employeeId]);
        }
      }
      const id = Number(inserted!.id);
      await logAudit(req.authUser!, 'Registar Férias/Licença', 'Recursos Humanos', id, b.type);
      res.status(201).json({ id });
    }),
  );

  app.post(
    '/api/employees/payroll',
    requireAuth,
    requirePermission('finance'),
    asyncHandler(async (req: AuthRequest, res) => {
      const { month } = req.body as { month?: string };
      const ym = month || luandaToday().slice(0, 7);
      const today = luandaToday();

      const { txId, total, count } = await withTransaction(async (tx) => {
        await tx.run(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`payroll:${ym}`]);
        const existingPayroll = await tx.get<{ id: number }>(
          `SELECT id FROM financial_transactions WHERE type = 'Despesa' AND category = 'Salários' AND description LIKE $1 LIMIT 1`,
          [`Processamento Salarial (${ym})%`],
        );
        if (existingPayroll) {
          throw new HttpError(409, `A folha salarial do mês ${ym} já foi processada.`);
        }
        const totalRow = await tx.get<{ total: number; count: number }>(
          `SELECT COALESCE(SUM(salary + COALESCE(allowances, 0)), 0) as total, COUNT(*) as count FROM employees WHERE status IN ('Ativo', 'Férias')`,
        );
        const totalAmt = totalRow?.total ?? 0;
        const empCount = totalRow?.count ?? 0;
        if (empCount === 0 || totalAmt <= 0) {
          throw new HttpError(400, 'Não existem colaboradores ativos com remuneração para processar.');
        }
        const resTx = await tx.get<{ id: number }>(
          `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, created_by)
           VALUES ('Despesa', 'Salários', $1, $2, $3, $4, 'Pago', 'Transferência Bancária', $5) RETURNING id`,
          [`Processamento Salarial (${ym}) — ${empCount} colaboradores`, totalAmt, today, today, req.authUser!.full_name],
        );
        return { txId: Number(resTx!.id), total: totalAmt, count: empCount };
      });

      await logAudit(req.authUser!, 'Processar Salários', 'Financeiro', txId, `${total} AOA (${ym})`);
      res.status(201).json({ total, count });
    }),
  );

  // ---------------- HOUSEKEEPING & MAINTENANCE ----------------
  app.get(
    '/api/housekeeping',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const tasks = await db.all(
        `SELECT h.*, rm.number as room_number, rm.floor, rm.status as room_status, e.full_name as employee_name
         FROM housekeeping_tasks h
         JOIN rooms rm ON rm.id = h.room_id
         LEFT JOIN employees e ON e.id = h.assigned_employee_id
         ORDER BY CASE h.status WHEN 'Pendente' THEN 1 WHEN 'Em Limpeza' THEN 2 WHEN 'Concluída' THEN 3 ELSE 4 END, h.id DESC`,
      );
      res.json({ tasks });
    }),
  );

  app.post(
    '/api/housekeeping',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const b = req.body;
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO housekeeping_tasks (room_id, assigned_employee_id, task_type, status, priority, scheduled_date, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          Number(b.room_id),
          b.assigned_employee_id ? Number(b.assigned_employee_id) : null,
          b.task_type || 'Limpeza Diária',
          b.status || 'Pendente',
          b.priority || 'Normal',
          b.scheduled_date || luandaToday(),
          b.notes || '',
        ],
      );
      if (b.status === 'Em Limpeza' || b.task_type === 'Limpeza Check-out') {
        await db.run(`UPDATE rooms SET status = 'Em limpeza' WHERE id = $1 AND status IN ('Disponível','Em limpeza')`, [
          Number(b.room_id),
        ]);
      }
      const id = Number(inserted!.id);
      await logAudit(req.authUser!, 'Criar Tarefa Limpeza', 'Limpeza', id, `Quarto #${b.room_id}`);
      res.status(201).json({ id });
    }),
  );

  app.put(
    '/api/housekeeping/:id',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID da tarefa');
      const { status, assigned_employee_id, notes } = req.body;
      const task = await db.get<{ room_id: number }>(`SELECT room_id FROM housekeeping_tasks WHERE id = $1`, [id]);
      if (!task) {
        res.status(404).json({ error: 'Tarefa não encontrada.' });
        return;
      }
      const nowIso = new Date().toISOString();
      const completedAt = status === 'Concluída' || status === 'Inspecionada' ? nowIso : null;
      const inspectedBy = status === 'Inspecionada' ? req.authUser!.full_name : null;

      await db.run(
        `UPDATE housekeeping_tasks SET status = $1, assigned_employee_id = COALESCE($2, assigned_employee_id), completed_at = COALESCE($3, completed_at), inspected_by = COALESCE($4, inspected_by), notes = COALESCE($5, notes) WHERE id = $6`,
        [
          status,
          assigned_employee_id ? Number(assigned_employee_id) : null,
          completedAt,
          inspectedBy,
          notes ?? null,
          id,
        ],
      );

      if (status === 'Inspecionada' || status === 'Concluída') {
        await db.run(`UPDATE rooms SET status = 'Disponível', updated_at = $1 WHERE id = $2 AND status = 'Em limpeza'`, [
          nowIso,
          task.room_id,
        ]);
      } else if (status === 'Em Limpeza') {
        await db.run(`UPDATE rooms SET status = 'Em limpeza' WHERE id = $1 AND status = 'Disponível'`, [task.room_id]);
      }
      await logAudit(req.authUser!, 'Atualizar Limpeza', 'Limpeza', id, `Estado: ${status}`);
      res.json({ ok: true });
    }),
  );

  app.get(
    '/api/maintenance',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const tickets = await db.all(
        `SELECT m.*, rm.number as room_number, e.full_name as employee_name
         FROM maintenance_tickets m
         LEFT JOIN rooms rm ON rm.id = m.room_id
         LEFT JOIN employees e ON e.id = m.assigned_employee_id
         ORDER BY CASE m.status WHEN 'Aberto' THEN 1 WHEN 'Em Progresso' THEN 2 ELSE 3 END, m.id DESC`,
      );
      res.json({ tickets });
    }),
  );

  app.post(
    '/api/maintenance',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const b = req.body;
      if (!b.title?.trim() || !b.description?.trim()) {
        res.status(400).json({ error: 'Título e descrição da avaria são obrigatórios.' });
        return;
      }
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO maintenance_tickets (room_id, area, title, description, photo_url, priority, assigned_employee_id, status, cost, opened_at, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [
          b.room_id ? Number(b.room_id) : null,
          b.area || 'Geral',
          b.title.trim(),
          b.description.trim(),
          sanitizeUrl(b.photo_url, ''),
          b.priority || 'Média',
          b.assigned_employee_id ? Number(b.assigned_employee_id) : null,
          b.status || 'Aberto',
          Number(b.cost || 0),
          luandaToday(),
          b.notes || '',
        ],
      );
      if (b.room_id && (b.priority === 'Alta' || b.priority === 'Crítica' || b.block_room)) {
        await db.run(`UPDATE rooms SET status = 'Em manutenção', notes = $1 WHERE id = $2 AND status != 'Ocupado'`, [
          b.title.trim(),
          Number(b.room_id),
        ]);
      }
      const id = Number(inserted!.id);
      await logAudit(req.authUser!, 'Registar Avaria', 'Manutenção', id, b.title.trim());
      res.status(201).json({ id });
    }),
  );

  app.put(
    '/api/maintenance/:id',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do registo de manutenção');
      const { status, cost, notes, assigned_employee_id } = req.body;
      const parsedCost =
        cost !== undefined && cost !== null && cost !== ''
          ? parseNonNegativeNumber(cost, 'Custo da manutenção', 0)
          : null;
      const assignedEmpId = assigned_employee_id ? parsePositiveIntId(assigned_employee_id, 'ID do funcionário') : null;
      const resolvedAt = status === 'Resolvido' ? luandaToday() : null;
      const nowIso = new Date().toISOString();

      const ticketTitle = await withTransaction(async (tx) => {
        const ticket = await tx.get<{ id: number; room_id: number | null; title: string; status: string; cost: number }>(
          `SELECT * FROM maintenance_tickets WHERE id = $1 FOR UPDATE`,
          [id],
        );
        if (!ticket) {
          throw new HttpError(404, 'Registo não encontrado.');
        }

        await tx.run(
          `UPDATE maintenance_tickets SET status = $1, cost = COALESCE($2, cost), notes = COALESCE($3, notes), assigned_employee_id = COALESCE($4, assigned_employee_id), resolved_at = COALESCE($5, resolved_at) WHERE id = $6`,
          [status, parsedCost, notes ?? null, assignedEmpId, resolvedAt, id],
        );

        if (status === 'Resolvido' && ticket.status !== 'Resolvido') {
          if (ticket.room_id) {
            await tx.run(
              `UPDATE rooms SET status = 'Disponível', notes = '', updated_at = $1 WHERE id = $2 AND status = 'Em manutenção'`,
              [nowIso, ticket.room_id],
            );
          }
          const repairCost = parsedCost !== null ? parsedCost : Number(ticket.cost || 0);
          if (repairCost > 0) {
            const today = luandaToday();
            await tx.run(
              `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, reference_type, reference_id, created_by)
               VALUES ('Despesa', 'Manutenção', $1, $2, $3, $4, 'Pago', 'Dinheiro', 'maintenance', $5, $6)`,
              [`Manutenção: ${ticket.title}`, repairCost, today, today, id, req.authUser!.full_name],
            );
          }
        }
        return ticket.title;
      });

      await logAudit(req.authUser!, 'Atualizar Manutenção', 'Manutenção', id, `${ticketTitle} -> ${status}`);
      res.json({ ok: true });
    }),
  );

  // ---------------- REPORTS ----------------
  app.get(
    '/api/reports',
    requireAuth,
    requirePermission('reports'),
    asyncHandler(async (req, res) => {
      const { period, type } = req.query as { period?: string; type?: string };
      const today = luandaToday();
      let from = today;
      if (period === 'week') from = luandaDateOffset(-7);
      else if (period === 'month') from = `${today.slice(0, 7)}-01`;
      else if (period === 'quarter') from = luandaDateOffset(-90);
      else if (period === 'year') from = `${today.slice(0, 4)}-01-01`;

      let rows: unknown[] = [];

      switch (type) {
        case 'reservas':
          rows = await db.all(
            `SELECT r.code as "Código", g.full_name as "Hóspede", rm.number as "Quarto", r.channel as "Canal", r.check_in_date as "Entrada", r.check_out_date as "Saída", r.status as "Estado", r.total_room_amount as "Valor"
             FROM reservations r JOIN guests g ON g.id = r.guest_id JOIN rooms rm ON rm.id = r.room_id
             WHERE r.check_in_date >= $1 ORDER BY r.check_in_date DESC`,
            [from],
          );
          break;
        case 'ocupacao':
          rows = await db.all(
            `SELECT rm.number as "Quarto", rc.name as "Categoria", rm.floor as "Andar", rm.status as "Estado", rm.price_per_night as "Tarifa",
                    COUNT(r.id) as "Reservas_Período"
             FROM rooms rm JOIN room_categories rc ON rc.id = rm.category_id
             LEFT JOIN reservations r ON r.room_id = rm.id AND r.check_in_date >= $1 AND r.status != 'Cancelada'
             GROUP BY rm.id, rc.name ORDER BY rm.number ASC`,
            [from],
          );
          break;
        case 'checkins':
          rows = await db.all(
            `SELECT r.code as "Reserva", g.full_name as "Hóspede", rm.number as "Quarto", r.check_in_date as "Previsto", COALESCE(r.actual_check_in, 'Pendente') as "Hora_Entrada", r.status as "Estado"
             FROM reservations r JOIN guests g ON g.id = r.guest_id JOIN rooms rm ON rm.id = r.room_id
             WHERE r.check_in_date >= $1 AND r.status IN ('Confirmada','Check-in','Check-out') ORDER BY r.check_in_date DESC`,
            [from],
          );
          break;
        case 'checkouts':
          rows = await db.all(
            `SELECT r.code as "Reserva", g.full_name as "Hóspede", rm.number as "Quarto", r.check_out_date as "Data_Saída", COALESCE(r.actual_check_out, 'Em Estadía') as "Concluído_Em", r.total_room_amount as "Valor_Quarto"
             FROM reservations r JOIN guests g ON g.id = r.guest_id JOIN rooms rm ON rm.id = r.room_id
             WHERE r.check_out_date >= $1 AND r.status IN ('Check-in','Check-out') ORDER BY r.check_out_date DESC`,
            [from],
          );
          break;
        case 'hospedes':
          rows = await db.all(
            `SELECT g.full_name as "Nome", g.nationality as "Nacionalidade", g.doc_type as "Documento", g.doc_number as "Número", g.phone as "Telefone",
                    COALESCE(r_agg.stays, 0) as "Estadias", COALESCE(p_agg.spent, 0) as "Total_Gasto"
             FROM guests g
             LEFT JOIN (SELECT guest_id, COUNT(*) as stays FROM reservations WHERE status != 'Cancelada' GROUP BY guest_id) r_agg ON r_agg.guest_id = g.id
             LEFT JOIN (SELECT guest_id, SUM(amount) as spent FROM payments GROUP BY guest_id) p_agg ON p_agg.guest_id = g.id
             ORDER BY "Total_Gasto" DESC`,
          );
          break;
        case 'receitas':
          rows = await db.all(
            `SELECT COALESCE(paid_date, due_date) as "Data", category as "Categoria", description as "Descrição", payment_method as "Método", status as "Estado", amount as "Valor"
             FROM financial_transactions WHERE type = 'Receita' AND COALESCE(paid_date, due_date) >= $1 ORDER BY "Data" DESC`,
            [from],
          );
          break;
        case 'despesas':
          rows = await db.all(
            `SELECT COALESCE(paid_date, due_date) as "Data", category as "Categoria", description as "Descrição", payment_method as "Método", status as "Estado", amount as "Valor"
             FROM financial_transactions WHERE type = 'Despesa' AND COALESCE(paid_date, due_date) >= $1 ORDER BY "Data" DESC`,
            [from],
          );
          break;
        case 'lucros':
        case 'financeiro':
          rows = await db.all(
            `SELECT type as "Tipo", category as "Categoria", COUNT(*) as "Lançamentos", SUM(amount) as "Total"
             FROM financial_transactions WHERE COALESCE(paid_date, due_date) >= $1 GROUP BY type, category ORDER BY type DESC, "Total" DESC`,
            [from],
          );
          break;
        case 'pagamentos':
          rows = await db.all(
            `SELECT p.payment_date as "Data", COALESCE(i.doc_number, '-') as "Documento", COALESCE(g.full_name, 'Consumidor Final') as "Cliente", p.method as "Método", p.reference as "Referência", p.amount as "Valor"
             FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id LEFT JOIN guests g ON g.id = p.guest_id
             WHERE p.payment_date >= $1 ORDER BY p.payment_date DESC`,
            [from],
          );
          break;
        case 'stock':
          rows = await db.all(
            `SELECT s.sku as "SKU", s.name as "Artigo", s.category as "Categoria", s.quantity as "Quantidade", s.min_stock as "Mínimo", s.unit as "Unidade", s.unit_cost as "Custo_Unitário", (s.quantity * s.unit_cost) as "Valor_Stock"
             FROM stock_items s ORDER BY s.category, s.name`,
          );
          break;
        case 'funcionarios':
          rows = await db.all(
            `SELECT e.employee_code as "Código", e.full_name as "Nome", e.department as "Departamento", e.role_title as "Cargo",
                    e.doc_number as "Documento", e.nif as "NIF", e.bank_name as "Banco", e.iban as "IBAN",
                    e.salary as "Salário_Base", COALESCE(e.allowances, 0) as "Subsídios", e.status as "Estado"
             FROM employees e ORDER BY e.department, e.full_name`,
          );
          break;
        default:
          rows = await db.all(
            `SELECT rc.name as "Categoria", COUNT(DISTINCT rm.id) as "Quartos",
                    COUNT(DISTINCT CASE WHEN rm.status = 'Ocupado' THEN rm.id END) as "Ocupados",
                    ROUND(AVG(rm.price_per_night)::numeric, 0) as "Tarifa_Média",
                    COALESCE(SUM(CASE WHEN r.check_in_date >= $1 AND r.status != 'Cancelada' THEN r.total_room_amount ELSE 0 END), 0) as "Receita_Gerada"
             FROM room_categories rc LEFT JOIN rooms rm ON rm.category_id = rc.id LEFT JOIN reservations r ON r.room_id = rm.id
             GROUP BY rc.id`,
            [from],
          );
          break;
      }

      const revTotal =
        (
          await db.get<{ s: number }>(
            `SELECT COALESCE(SUM(amount), 0) as s FROM financial_transactions WHERE type = 'Receita' AND status = 'Pago' AND COALESCE(paid_date, due_date) >= $1`,
            [from],
          )
        )?.s ?? 0;
      const expTotal =
        (
          await db.get<{ s: number }>(
            `SELECT COALESCE(SUM(amount), 0) as s FROM financial_transactions WHERE type = 'Despesa' AND status = 'Pago' AND COALESCE(paid_date, due_date) >= $1`,
            [from],
          )
        )?.s ?? 0;

      const summary = {
        from,
        to: today,
        receitas: revTotal,
        despesas: expTotal,
        lucro: revTotal - expTotal,
        registos: rows.length,
      };

      res.json({ rows, summary });
    }),
  );

  // ---------------- USERS & AUDIT LOGS ----------------
  app.get(
    '/api/users',
    requireAuth,
    requirePermission('users'),
    asyncHandler(async (_req, res) => {
      const rows = await db.all<Record<string, unknown>>(
        `SELECT id, full_name, email, role, permissions_json, is_active, avatar_url, last_login, created_at FROM users ORDER BY id ASC`,
      );
      res.json({
        users: rows.map((u) => ({
          ...u,
          permissions: parseJson<UserPermissions>(u.permissions_json as string, ROLE_DEFAULT_PERMISSIONS.Funcionário),
          is_active: u.is_active === 1,
        })),
      });
    }),
  );

  app.post(
    '/api/users',
    requireAuth,
    requirePermission('users'),
    asyncHandler(async (req: AuthRequest, res) => {
      const { full_name, email, password, role, permissions, is_active } = req.body as {
        full_name: string;
        email: string;
        password: string;
        role: UserRole;
        permissions?: UserPermissions;
        is_active?: boolean;
      };
      if (!full_name?.trim() || !email?.trim() || !password || password.length < 6) {
        res.status(400).json({ error: 'Nome, email e palavra-passe (mín. 6 caracteres) são obrigatórios.' });
        return;
      }
      if (role === 'Superadministrador' && req.authUser!.role !== 'Superadministrador') {
        res.status(403).json({ error: 'Apenas o Superadministrador pode criar contas de nível Superadministrador.' });
        return;
      }
      const exists = await db.get(`SELECT id FROM users WHERE lower(email) = $1`, [email.trim().toLowerCase()]);
      if (exists) {
        res.status(409).json({ error: 'Já existe um utilizador registado com este email.' });
        return;
      }
      const finalPerms = permissions || ROLE_DEFAULT_PERMISSIONS[role] || ROLE_DEFAULT_PERMISSIONS.Funcionário;
      const inserted = await db.get<{ id: number }>(
        `INSERT INTO users (full_name, email, password_hash, role, permissions_json, is_active)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [
          full_name.trim(),
          email.trim().toLowerCase(),
          hashPassword(password),
          role,
          JSON.stringify(finalPerms),
          is_active !== false ? 1 : 0,
        ],
      );
      const id = Number(inserted!.id);
      await logAudit(req.authUser!, 'Criar Utilizador', 'Utilizadores', id, `${full_name} (${role})`);
      res.status(201).json({ id });
    }),
  );

  app.put(
    '/api/users/:id',
    requireAuth,
    requirePermission('users'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do utilizador');
      const { full_name, email, role, permissions, is_active, new_password } = req.body;
      if (!full_name?.trim() || !email?.trim() || !role) {
        res.status(400).json({ error: 'Nome, e-mail e perfil são obrigatórios.' });
        return;
      }
      const existing = await db.get<{ role: string; is_active: number; permissions_json: string }>(
        `SELECT role, is_active, permissions_json FROM users WHERE id = $1`,
        [id],
      );
      if (!existing) {
        res.status(404).json({ error: 'Utilizador não encontrado.' });
        return;
      }
      if (
        (existing.role === 'Superadministrador' || role === 'Superadministrador') &&
        req.authUser!.role !== 'Superadministrador'
      ) {
        res.status(403).json({ error: 'Apenas o Superadministrador pode alterar perfis Superadministrador.' });
        return;
      }
      if (existing.role === 'Superadministrador' && (!is_active || role !== 'Superadministrador')) {
        const otherActiveSuper = await db.get<{ c: number }>(
          `SELECT COUNT(*) as c FROM users WHERE role = 'Superadministrador' AND is_active = 1 AND id != $1`,
          [id],
        );
        if ((otherActiveSuper?.c ?? 0) === 0) {
          res.status(409).json({ error: 'Não é possível desativar ou rebaixar o único Superadministrador ativo.' });
          return;
        }
      }
      const permJson = permissions ? JSON.stringify(permissions) : existing.permissions_json;
      const shouldBumpTokenVersion =
        !is_active ||
        existing.role !== role ||
        permJson !== existing.permissions_json ||
        Boolean(new_password && String(new_password).length >= 6);

      await db.run(
        `UPDATE users SET full_name=$1, email=$2, role=$3, permissions_json=$4, is_active=$5, token_version = COALESCE(token_version, 1) + $6 WHERE id=$7`,
        [
          full_name.trim(),
          email.trim().toLowerCase(),
          role,
          permJson,
          is_active ? 1 : 0,
          shouldBumpTokenVersion ? 1 : 0,
          id,
        ],
      );
      if (new_password && String(new_password).length >= 6) {
        await db.run(`UPDATE users SET password_hash=$1 WHERE id=$2`, [hashPassword(String(new_password)), id]);
      }
      invalidateUserCache(id);
      await logAudit(req.authUser!, 'Editar Utilizador', 'Utilizadores', id, `${full_name} (${role})`);
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/users/:id/recovery-code',
    requireAuth,
    requirePermission('users'),
    asyncHandler(async (req: AuthRequest, res) => {
      const targetId = parsePositiveIntId(req.params.id, 'ID do utilizador');
      const userExists = await db.get<{ id: number }>(`SELECT id FROM users WHERE id = $1`, [targetId]);
      if (!userExists) {
        res.status(404).json({ error: 'Utilizador não encontrado.' });
        return;
      }
      const code = String(crypto.randomInt(100000, 999999));
      const codeHash = crypto.createHash('sha256').update(code).digest('hex');
      const expiresAt = new Date(Date.now() + 15 * 60000).toISOString();
      await db.run(`INSERT INTO password_resets (user_id, code_hash, expires_at, used) VALUES ($1, $2, $3, 0)`, [
        targetId,
        codeHash,
        expiresAt,
      ]);
      await logAudit(req.authUser!, 'Gerar Código Recuperação', 'Utilizadores', targetId, 'Código emitido pelo administrador');
      res.json({ code, expires_at: expiresAt });
    }),
  );

  app.get(
    '/api/audit-logs',
    requireAuth,
    requirePermission('users'),
    asyncHandler(async (_req, res) => {
      const logs = await db.all(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 150`);
      res.json({ logs });
    }),
  );

  // ---------------- SETTINGS & BACKUPS ----------------
  app.get(
    '/api/settings',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const row = await db.get<Record<string, unknown>>(`SELECT * FROM hotel_settings WHERE id = 1`);
      if (!row) {
        res.status(404).json({ error: 'Configurações do hotel não encontradas.' });
        return;
      }
      res.json({
        settings: {
          ...row,
          exchange_rates: parseJson(row.exchange_rates_json as string, { AOA: 1, USD: 0.00108, EUR: 0.00101 }),
          payment_methods: parseJson<string[]>(row.payment_methods_json as string, []),
        },
      });
    }),
  );

  app.put(
    '/api/settings',
    requireAuth,
    requirePermission('settings'),
    asyncHandler(async (req: AuthRequest, res) => {
      const b = req.body;
      const cur = await db.get<Record<string, unknown>>(`SELECT * FROM hotel_settings WHERE id = 1`);
      if (!cur) {
        res.status(404).json({ error: 'Configurações do hotel não encontradas.' });
        return;
      }
      const taxRate = parseNumberInRange(b.tax_rate, 0, 100, 'Taxa IVA', Number(cur.tax_rate ?? 14));
      const nextDocNumber = parsePositiveIntId(b.next_doc_number ?? cur.next_doc_number ?? 1, 'Próximo número de documento');
      const autoBackupHours = parseNumberInRange(
        b.auto_backup_hours,
        1,
        720,
        'Intervalo de backup automático',
        Number(cur.auto_backup_hours ?? 24),
      );
      await db.run(
        `UPDATE hotel_settings SET
          hotel_name=$1, logo_url=$2, address=$3, phone=$4, email=$5, nif=$6, currency=$7, exchange_rates_json=$8,
          language=$9, timezone=$10, tax_rate=$11, invoice_prefix=$12, receipt_prefix=$13, note_prefix=$14, next_doc_number=$15,
          invoice_template=$16, checkin_time=$17, checkout_time=$18, cancellation_policy=$19, booking_rules=$20, payment_methods_json=$21,
          auto_backup_hours=$22, updated_at=$23
         WHERE id = 1`,
        [
          b.hotel_name ?? cur.hotel_name,
          b.logo_url !== undefined ? sanitizeUrl(b.logo_url, '') : cur.logo_url,
          b.address ?? cur.address,
          b.phone ?? cur.phone,
          b.email ?? cur.email,
          b.nif ?? cur.nif ?? '5410008912',
          b.currency || cur.currency || 'AOA',
          b.exchange_rates ? JSON.stringify(b.exchange_rates) : cur.exchange_rates_json,
          b.language || cur.language || 'pt-AO',
          b.timezone || cur.timezone || 'Africa/Luanda',
          taxRate,
          b.invoice_prefix || cur.invoice_prefix || 'FT',
          b.receipt_prefix || cur.receipt_prefix || 'RC',
          b.note_prefix || cur.note_prefix || 'NP',
          nextDocNumber,
          b.invoice_template || cur.invoice_template || 'executive',
          b.checkin_time || cur.checkin_time || '14:00',
          b.checkout_time || cur.checkout_time || '12:00',
          b.cancellation_policy ?? cur.cancellation_policy ?? '',
          b.booking_rules ?? cur.booking_rules ?? '',
          b.payment_methods ? JSON.stringify(b.payment_methods) : cur.payment_methods_json,
          autoBackupHours,
          new Date().toISOString(),
        ],
      );
      await logAudit(
        req.authUser!,
        'Atualizar Configurações',
        'Configurações',
        1,
        `Configurações do hotel atualizadas (${b.currency})`,
      );
      res.json({ ok: true });
    }),
  );

  app.get(
    '/api/backups',
    requireAuth,
    requirePermission('settings'),
    asyncHandler(async (_req, res) => {
      const backups = await db.all(
        `SELECT id, filename, type, size_bytes, created_by, created_at FROM backups ORDER BY id DESC LIMIT 30`,
      );
      res.json({ backups });
    }),
  );

  app.post(
    '/api/backups',
    requireAuth,
    requirePermission('settings'),
    asyncHandler(async (req: AuthRequest, res) => {
      const snap = await createBackupSnapshot('Manual', req.authUser!.full_name);
      await logAudit(req.authUser!, 'Criar Backup', 'Segurança', snap.id, `Backup manual ${snap.filename}`);
      res.status(201).json({ backup: snap });
    }),
  );

  app.get(
    '/api/backups/:id/download',
    requireAuth,
    requirePermission('settings'),
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do backup');
      const row = await db.get<{ filename: string; data_json: string }>(
        `SELECT filename, data_json FROM backups WHERE id = $1`,
        [id],
      );
      if (!row) {
        res.status(404).json({ error: 'Backup não encontrado.' });
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${row.filename}"`);
      res.send(row.data_json);
    }),
  );

  app.post(
    '/api/backups/:id/restore',
    requireAuth,
    requirePermission('settings'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID do backup');
      const row = await db.get<{ filename: string; data_json: string }>(
        `SELECT filename, data_json FROM backups WHERE id = $1`,
        [id],
      );
      if (!row) {
        res.status(404).json({ error: 'Backup não encontrado.' });
        return;
      }
      const parsed = JSON.parse(row.data_json) as { tables: Record<string, Array<Record<string, unknown>>> };
      if (!parsed?.tables) {
        res.status(400).json({ error: 'Formato de backup inválido.' });
        return;
      }

      await withTransaction(async (tx) => {
        for (const tbl of [...BACKUP_TABLES].reverse()) {
          await tx.run(`DELETE FROM ${tbl}`);
        }
        for (const tbl of BACKUP_TABLES) {
          const rows = parsed.tables[tbl] || [];
          if (rows.length > 0) {
            const schemaRows = await tx.all<{ column_name: string }>(
              `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1`,
              [tbl],
            );
            const schemaCols = schemaRows.map((c) => c.column_name);
            const cols = Object.keys(rows[0]).filter((c) => schemaCols.includes(c));
            if (cols.length > 0) {
              const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
              const sql = `INSERT INTO ${tbl} (${cols.join(', ')}) VALUES (${placeholders})`;
              for (const r of rows) {
                await tx.run(
                  sql,
                  cols.map((c) => (r[c] === undefined ? null : (r[c] as string | number | null))),
                );
              }
            }
          }
          const seqRow = await tx.get<{ seq: string | null }>(`SELECT pg_get_serial_sequence($1, 'id') as seq`, [tbl]);
          if (seqRow?.seq) {
            const maxRow = await tx.get<{ m: number }>(`SELECT COALESCE(MAX(id), 0) as m FROM ${tbl}`);
            const nextVal = Math.max(1, maxRow?.m ?? 0);
            const isCalled = (maxRow?.m ?? 0) > 0;
            await tx.run(`SELECT setval($1, $2, $3)`, [seqRow.seq, nextVal, isCalled]);
          }
        }
      });

      invalidateUserCache();
      await logAudit(req.authUser!, 'Restaurar Backup', 'Segurança', id, `Base de dados restaurada de ${row.filename}`);
      res.json({ ok: true });
    }),
  );
}
