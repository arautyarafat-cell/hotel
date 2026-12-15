import crypto from 'node:crypto';
import type { Express } from 'express';
import { asyncHandler, requireAuth, requirePermission, type AuthRequest } from './auth.ts';
import { db, logAudit, luandaToday } from './db.ts';
import { parsePositiveIntId } from './validation.ts';
import type { AttachedRegistrationDocument } from '../src/types/hms.ts';

function sanitizeSignatureData(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function normalizeAttachedDocs(raw: unknown): AttachedRegistrationDocument[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: AttachedRegistrationDocument[] = [];
  for (const item of raw.slice(0, 15)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const dataUrl = typeof obj.data_url === 'string' ? obj.data_url.trim() : '';
    if (!/^data:(image\/(png|jpeg|jpg|webp|gif)|application\/pdf);base64,/i.test(dataUrl)) {
      continue;
    }
    cleaned.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : crypto.randomUUID(),
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 160) : 'Documento',
      mime_type: typeof obj.mime_type === 'string' ? obj.mime_type.trim() : 'application/octet-stream',
      data_url: dataUrl,
      uploaded_at: typeof obj.uploaded_at === 'string' && obj.uploaded_at ? obj.uploaded_at : new Date().toISOString(),
    });
  }
  return cleaned;
}

function mapCardRow(row: Record<string, unknown>) {
  let attached: AttachedRegistrationDocument[] = [];
  try {
    attached = JSON.parse((row.attached_documents_json as string) || '[]') as AttachedRegistrationDocument[];
  } catch {
    attached = [];
  }
  return {
    ...row,
    key_delivered: row.key_delivered === 1,
    key_returned: row.key_returned === 1,
    id_copy_attached: row.id_copy_attached === null || row.id_copy_attached === undefined ? null : row.id_copy_attached === 1,
    attached_documents: attached,
  };
}

function str(val: unknown): string {
  return typeof val === 'string' ? val.trim() : val === null || val === undefined ? '' : String(val).trim();
}

export function registerRegistrationRoutes(app: Express): void {
  app.get(
    '/api/registration-cards',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const rows = await db.all<Record<string, unknown>>(
        `SELECT * FROM guest_registration_cards ORDER BY id DESC LIMIT 200`,
      );
      res.json({ cards: rows.map(mapCardRow) });
    }),
  );

  app.get(
    '/api/registration-cards/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID da ficha de registo');
      const row = await db.get<Record<string, unknown>>(`SELECT * FROM guest_registration_cards WHERE id = $1`, [id]);
      if (!row) {
        res.status(404).json({ error: 'Ficha de registo não encontrada.' });
        return;
      }
      res.json({ card: mapCardRow(row) });
    }),
  );

  app.post(
    '/api/registration-cards',
    requireAuth,
    requirePermission('create'),
    asyncHandler(async (req: AuthRequest, res) => {
      const b = req.body as Record<string, unknown>;
      const year = luandaToday().slice(0, 4);
      const seqRow = await db.get<{ next_id: number }>(`SELECT nextval('reg_card_code_seq') as next_id`);
      const nextNum = Number(seqRow?.next_id ?? 1);
      let regNumber = str(b.reg_number) || `REG-${year}-${String(nextNum).padStart(4, '0')}`;

      const conflict = await db.get(`SELECT id FROM guest_registration_cards WHERE reg_number = $1`, [regNumber]);
      if (conflict) {
        regNumber = `REG-${year}-${String(nextNum).padStart(4, '0')}-${crypto.randomInt(10, 99)}`;
      }
      const guestId = b.guest_id ? parsePositiveIntId(b.guest_id, 'ID do hóspede') : null;
      const reservationId = b.reservation_id ? parsePositiveIntId(b.reservation_id, 'ID da reserva') : null;

      const docs = normalizeAttachedDocs(b.attached_documents);
      const idCopyVal =
        b.id_copy_attached === true || b.id_copy_attached === 1
          ? 1
          : b.id_copy_attached === false || b.id_copy_attached === 0
            ? 0
            : docs.length > 0
              ? 1
              : null;

      const nowIso = new Date().toISOString();
      const inserted = await db.get<Record<string, unknown>>(
        `INSERT INTO guest_registration_cards (
          reg_number, guest_id, reservation_id,
          full_name, birth_date, nationality, gender, occupation,
          doc_type, doc_number, doc_expiry_date, visa_number, country_entry_date,
          residence_city_country, phone, email,
          company_name, company_nif,
          room_number, room_type, adults, children,
          checkin_datetime, checkout_datetime, nights, vehicle_plate,
          purpose_of_visit, daily_rate, payment_method,
          guest_signature_data, receptionist_name, receptionist_signature_data,
          key_delivered, key_count, id_copy_attached, key_returned, checkout_verified_by,
          signed_day, signed_month, signed_year,
          attached_documents_json, created_by, created_at, updated_at
        ) VALUES (
          $1, $2, $3,
          $4, $5, $6, $7, $8,
          $9, $10, $11, $12, $13,
          $14, $15, $16,
          $17, $18,
          $19, $20, $21, $22,
          $23, $24, $25, $26,
          $27, $28, $29,
          $30, $31, $32,
          $33, $34, $35, $36, $37,
          $38, $39, $40,
          $41, $42, $43, $44
        ) RETURNING *`,
        [
          regNumber,
          guestId,
          reservationId,
          str(b.full_name),
          str(b.birth_date),
          str(b.nationality),
          str(b.gender),
          str(b.occupation),
          str(b.doc_type),
          str(b.doc_number),
          str(b.doc_expiry_date),
          str(b.visa_number),
          str(b.country_entry_date),
          str(b.residence_city_country),
          str(b.phone),
          str(b.email),
          str(b.company_name),
          str(b.company_nif),
          str(b.room_number),
          str(b.room_type),
          str(b.adults),
          str(b.children),
          str(b.checkin_datetime),
          str(b.checkout_datetime),
          str(b.nights),
          str(b.vehicle_plate),
          str(b.purpose_of_visit),
          str(b.daily_rate),
          str(b.payment_method),
          sanitizeSignatureData(b.guest_signature_data),
          str(b.receptionist_name) || req.authUser!.full_name,
          sanitizeSignatureData(b.receptionist_signature_data),
          b.key_delivered ? 1 : 0,
          str(b.key_count),
          idCopyVal,
          b.key_returned ? 1 : 0,
          str(b.checkout_verified_by),
          str(b.signed_day),
          str(b.signed_month),
          str(b.signed_year),
          JSON.stringify(docs),
          req.authUser!.full_name,
          nowIso,
          nowIso,
        ],
      );

      const card = mapCardRow(inserted!);
      await logAudit(
        req.authUser!,
        'Criar Ficha Registo',
        'Hóspedes',
        Number(inserted!.id),
        `${regNumber} — ${str(b.full_name) || 'Hóspede'}`,
      );
      res.status(201).json({ card });
    }),
  );

  app.put(
    '/api/registration-cards/:id',
    requireAuth,
    requirePermission('edit'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID da ficha de registo');
      const existing = await db.get<{ id: number; reg_number: string }>(
        `SELECT id, reg_number FROM guest_registration_cards WHERE id = $1`,
        [id],
      );
      if (!existing) {
        res.status(404).json({ error: 'Ficha de registo não encontrada.' });
        return;
      }

      const b = req.body as Record<string, unknown>;
      const guestId = b.guest_id ? parsePositiveIntId(b.guest_id, 'ID do hóspede') : null;
      const reservationId = b.reservation_id ? parsePositiveIntId(b.reservation_id, 'ID da reserva') : null;
      const docs = normalizeAttachedDocs(b.attached_documents);
      const idCopyVal =
        b.id_copy_attached === true || b.id_copy_attached === 1
          ? 1
          : b.id_copy_attached === false || b.id_copy_attached === 0
            ? 0
            : docs.length > 0
              ? 1
              : null;

      const regNumber = str(b.reg_number) || existing.reg_number;
      const updated = await db.get<Record<string, unknown>>(
        `UPDATE guest_registration_cards SET
          reg_number=$1, guest_id=$2, reservation_id=$3,
          full_name=$4, birth_date=$5, nationality=$6, gender=$7, occupation=$8,
          doc_type=$9, doc_number=$10, doc_expiry_date=$11, visa_number=$12, country_entry_date=$13,
          residence_city_country=$14, phone=$15, email=$16,
          company_name=$17, company_nif=$18,
          room_number=$19, room_type=$20, adults=$21, children=$22,
          checkin_datetime=$23, checkout_datetime=$24, nights=$25, vehicle_plate=$26,
          purpose_of_visit=$27, daily_rate=$28, payment_method=$29,
          guest_signature_data=$30, receptionist_name=$31, receptionist_signature_data=$32,
          key_delivered=$33, key_count=$34, id_copy_attached=$35, key_returned=$36, checkout_verified_by=$37,
          signed_day=$38, signed_month=$39, signed_year=$40,
          attached_documents_json=$41, updated_at=$42
         WHERE id=$43 RETURNING *`,
        [
          regNumber,
          guestId,
          reservationId,
          str(b.full_name),
          str(b.birth_date),
          str(b.nationality),
          str(b.gender),
          str(b.occupation),
          str(b.doc_type),
          str(b.doc_number),
          str(b.doc_expiry_date),
          str(b.visa_number),
          str(b.country_entry_date),
          str(b.residence_city_country),
          str(b.phone),
          str(b.email),
          str(b.company_name),
          str(b.company_nif),
          str(b.room_number),
          str(b.room_type),
          str(b.adults),
          str(b.children),
          str(b.checkin_datetime),
          str(b.checkout_datetime),
          str(b.nights),
          str(b.vehicle_plate),
          str(b.purpose_of_visit),
          str(b.daily_rate),
          str(b.payment_method),
          sanitizeSignatureData(b.guest_signature_data),
          str(b.receptionist_name),
          sanitizeSignatureData(b.receptionist_signature_data),
          b.key_delivered ? 1 : 0,
          str(b.key_count),
          idCopyVal,
          b.key_returned ? 1 : 0,
          str(b.checkout_verified_by),
          str(b.signed_day),
          str(b.signed_month),
          str(b.signed_year),
          JSON.stringify(docs),
          new Date().toISOString(),
          id,
        ],
      );

      await logAudit(
        req.authUser!,
        'Atualizar Ficha Registo',
        'Hóspedes',
        id,
        `${regNumber} — ${str(b.full_name) || 'Hóspede'}`,
      );
      res.json({ card: mapCardRow(updated!) });
    }),
  );

  app.delete(
    '/api/registration-cards/:id',
    requireAuth,
    requirePermission('delete'),
    asyncHandler(async (req: AuthRequest, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID da ficha de registo');
      const result = await db.run(`DELETE FROM guest_registration_cards WHERE id = $1`, [id]);
      if (result.rowCount === 0) {
        res.status(404).json({ error: 'Ficha de registo não encontrada.' });
        return;
      }
      await logAudit(req.authUser!, 'Eliminar Ficha Registo', 'Hóspedes', id, `Ficha #${id} eliminada`);
      res.json({ ok: true });
    }),
  );
}
