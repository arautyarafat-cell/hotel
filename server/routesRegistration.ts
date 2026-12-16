import crypto from 'node:crypto';
import type { Express } from 'express';
import { asyncHandler, requireAuth, requirePermission, type AuthRequest } from './auth.ts';
import { db, logAudit, luandaToday, withTransaction } from './db.ts';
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
    const isAllowedRef =
      dataUrl.startsWith('/') ||
      /^https?:\/\//i.test(dataUrl) ||
      /^storage:\/\/(public|private)\/[a-zA-Z0-9._/-]+$/.test(dataUrl) ||
      /^data:(image\/(png|jpeg|jpg|webp|gif)|application\/pdf);base64,/i.test(dataUrl);
    if (!isAllowedRef) {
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
        `SELECT c.*, g.guest_uid, g.full_name as linked_guest_name, r.code as reservation_code, s.stay_code
         FROM guest_registration_cards c
         LEFT JOIN guests g ON g.id = c.guest_id
         LEFT JOIN reservations r ON r.id = c.reservation_id
         LEFT JOIN stays s ON s.id = c.stay_id
         ORDER BY c.id DESC LIMIT 200`,
      );
      res.json({ cards: rows.map(mapCardRow) });
    }),
  );

  app.get(
    '/api/registration-cards/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = parsePositiveIntId(req.params.id, 'ID da ficha de registo');
      const row = await db.get<Record<string, unknown>>(
        `SELECT c.*, g.guest_uid, g.full_name as linked_guest_name, r.code as reservation_code, s.stay_code
         FROM guest_registration_cards c
         LEFT JOIN guests g ON g.id = c.guest_id
         LEFT JOIN reservations r ON r.id = c.reservation_id
         LEFT JOIN stays s ON s.id = c.stay_id
         WHERE c.id = $1`,
        [id],
      );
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
      const guestId = b.guest_id ? parsePositiveIntId(b.guest_id, 'ID do hóspede') : null;
      const reservationId = b.reservation_id ? parsePositiveIntId(b.reservation_id, 'ID da reserva') : null;
      const stayId = b.stay_id ? parsePositiveIntId(b.stay_id, 'ID da hospedagem') : null;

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
      const { inserted, regNumber } = await withTransaction(async (tx) => {
        if (stayId) {
          await tx.run(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`regcard:stay:${stayId}`]);
          const existingStayCard = await tx.get<{ id: number; reg_number: string }>(
            `SELECT id, reg_number FROM guest_registration_cards WHERE stay_id = $1 LIMIT 1`,
            [stayId],
          );
          if (existingStayCard) {
            res.status(409).json({
              error: `Já existe a ficha ${existingStayCard.reg_number} associada a esta hospedagem.`,
              existing_card_id: existingStayCard.id,
              reg_number: existingStayCard.reg_number,
            });
            return { inserted: null, regNumber: existingStayCard.reg_number };
          }
        }
        if (reservationId) {
          await tx.run(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`regcard:res:${reservationId}`]);
          const existingResCard = await tx.get<{ id: number; reg_number: string }>(
            `SELECT id, reg_number FROM guest_registration_cards WHERE reservation_id = $1 LIMIT 1`,
            [reservationId],
          );
          if (existingResCard) {
            res.status(409).json({
              error: `Já existe a ficha ${existingResCard.reg_number} associada a esta reserva.`,
              existing_card_id: existingResCard.id,
              reg_number: existingResCard.reg_number,
            });
            return { inserted: null, regNumber: existingResCard.reg_number };
          }
        }

        const seqRow = await tx.get<{ next_id: number }>(`SELECT nextval('reg_card_code_seq') as next_id`);
        const nextNum = Number(seqRow?.next_id ?? 1);
        let genRegNumber = str(b.reg_number) || `REG-${year}-${String(nextNum).padStart(4, '0')}`;

        const conflict = await tx.get(`SELECT id FROM guest_registration_cards WHERE reg_number = $1`, [genRegNumber]);
        if (conflict) {
          genRegNumber = `REG-${year}-${String(nextNum).padStart(4, '0')}-${crypto.randomInt(10, 99)}`;
        }

        const row = await tx.get<Record<string, unknown>>(
          `INSERT INTO guest_registration_cards (
            reg_number, guest_id, reservation_id, stay_id,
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
            $1, $2, $3, $4,
            $5, $6, $7, $8, $9,
            $10, $11, $12, $13, $14,
            $15, $16, $17,
            $18, $19,
            $20, $21, $22, $23,
            $24, $25, $26, $27,
            $28, $29, $30,
            $31, $32, $33,
            $34, $35, $36, $37, $38,
            $39, $40, $41,
            $42, $43, $44, $45
          ) RETURNING *`,
          [
            genRegNumber,
            guestId,
            reservationId,
            stayId,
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
        return { inserted: row, regNumber: genRegNumber };
      });

      if (!inserted) return;

      const card = mapCardRow(inserted);
      await logAudit(
        req.authUser!,
        'Criar Ficha Registo',
        'Hóspedes',
        Number(inserted.id),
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
      const existing = await db.get<{ id: number; reg_number: string; stay_id: number | null }>(
        `SELECT id, reg_number, stay_id FROM guest_registration_cards WHERE id = $1`,
        [id],
      );
      if (!existing) {
        res.status(404).json({ error: 'Ficha de registo não encontrada.' });
        return;
      }

      const b = req.body as Record<string, unknown>;
      const guestId = b.guest_id ? parsePositiveIntId(b.guest_id, 'ID do hóspede') : null;
      const reservationId = b.reservation_id ? parsePositiveIntId(b.reservation_id, 'ID da reserva') : null;
      const stayId = b.stay_id ? parsePositiveIntId(b.stay_id, 'ID da hospedagem') : existing.stay_id;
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
          reg_number=$1, guest_id=$2, reservation_id=$3, stay_id=$4,
          full_name=$5, birth_date=$6, nationality=$7, gender=$8, occupation=$9,
          doc_type=$10, doc_number=$11, doc_expiry_date=$12, visa_number=$13, country_entry_date=$14,
          residence_city_country=$15, phone=$16, email=$17,
          company_name=$18, company_nif=$19,
          room_number=$20, room_type=$21, adults=$22, children=$23,
          checkin_datetime=$24, checkout_datetime=$25, nights=$26, vehicle_plate=$27,
          purpose_of_visit=$28, daily_rate=$29, payment_method=$30,
          guest_signature_data=$31, receptionist_name=$32, receptionist_signature_data=$33,
          key_delivered=$34, key_count=$35, id_copy_attached=$36, key_returned=$37, checkout_verified_by=$38,
          signed_day=$39, signed_month=$40, signed_year=$41,
          attached_documents_json=$42, updated_at=$43
         WHERE id=$44 RETURNING *`,
        [
          regNumber,
          guestId,
          reservationId,
          stayId,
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
