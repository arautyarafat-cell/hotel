import crypto from 'node:crypto';
import { HttpError } from './auth.ts';
import { luandaToday, type DbExecutor } from './db.ts';

export function normalizeDocNumber(raw: string): string {
  return String(raw || '').trim().replace(/\s+/g, '').toUpperCase();
}

export function normalizePhone(raw: string): string {
  return String(raw || '').replace(/[^\d+]/g, '').trim();
}

export interface DuplicateGuestMatch {
  id: number;
  guest_uid: string;
  full_name: string;
  doc_type: string;
  doc_number: string;
  phone: string;
  email: string;
  reason: 'doc_number' | 'email';
}

export async function findDuplicateGuest(
  executor: DbExecutor,
  params: { doc_number?: string; email?: string; excludeId?: number },
): Promise<DuplicateGuestMatch | null> {
  const normDoc = normalizeDocNumber(params.doc_number || '');
  if (normDoc) {
    const row = await executor.get<Omit<DuplicateGuestMatch, 'reason'>>(
      `SELECT id, guest_uid, full_name, doc_type, doc_number, phone, email
       FROM guests
       WHERE upper(regexp_replace(trim(doc_number), '\s+', '', 'g')) = $1
         AND ($2::int IS NULL OR id != $2)
       LIMIT 1`,
      [normDoc, params.excludeId ?? null],
    );
    if (row) {
      return { ...row, reason: 'doc_number' };
    }
  }

  const normEmail = (params.email || '').trim().toLowerCase();
  if (normEmail) {
    const row = await executor.get<Omit<DuplicateGuestMatch, 'reason'>>(
      `SELECT id, guest_uid, full_name, doc_type, doc_number, phone, email
       FROM guests
       WHERE lower(trim(email)) = $1
         AND trim(email) <> ''
         AND ($2::int IS NULL OR id != $2)
       LIMIT 1`,
      [normEmail, params.excludeId ?? null],
    );
    if (row) {
      return { ...row, reason: 'email' };
    }
  }

  return null;
}

export interface OnlineGuestPayload {
  full_name: string;
  nationality?: string;
  doc_type?: string;
  doc_number?: string;
  phone: string;
  email?: string;
  address?: string;
  country?: string;
  city?: string;
  special_requests?: string;
}

export async function findMatchingGuestForOnlineBooking(
  executor: DbExecutor,
  params: OnlineGuestPayload,
): Promise<{
  guest: {
    id: number;
    guest_uid: string;
    full_name: string;
    doc_type: string;
    doc_number: string;
    phone: string;
    email: string;
    nationality: string;
    address: string;
    country: string;
    city: string;
  };
  matchedBy: 'doc_number' | 'email' | 'phone_and_name';
} | null> {
  const normDoc = normalizeDocNumber(params.doc_number || '');
  if (normDoc) {
    const byDoc = await executor.get<{
      id: number;
      guest_uid: string;
      full_name: string;
      doc_type: string;
      doc_number: string;
      phone: string;
      email: string;
      nationality: string;
      address: string;
      country: string;
      city: string;
    }>(
      `SELECT id, guest_uid, full_name, doc_type, doc_number, phone, email, nationality, address, country, city
       FROM guests
       WHERE upper(regexp_replace(trim(doc_number), '\s+', '', 'g')) = $1
       LIMIT 1`,
      [normDoc],
    );
    if (byDoc) {
      return { guest: byDoc, matchedBy: 'doc_number' };
    }
  }

  const normEmail = (params.email || '').trim().toLowerCase();
  if (normEmail) {
    const byEmail = await executor.get<{
      id: number;
      guest_uid: string;
      full_name: string;
      doc_type: string;
      doc_number: string;
      phone: string;
      email: string;
      nationality: string;
      address: string;
      country: string;
      city: string;
    }>(
      `SELECT id, guest_uid, full_name, doc_type, doc_number, phone, email, nationality, address, country, city
       FROM guests
       WHERE lower(trim(email)) = $1 AND trim(email) <> ''
       LIMIT 1`,
      [normEmail],
    );
    if (byEmail) {
      return { guest: byEmail, matchedBy: 'email' };
    }
  }

  const phoneDigits = normalizePhone(params.phone || '').replace(/\D/g, '');
  const normName = (params.full_name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (phoneDigits.length >= 7 && normName) {
    const byPhoneName = await executor.get<{
      id: number;
      guest_uid: string;
      full_name: string;
      doc_type: string;
      doc_number: string;
      phone: string;
      email: string;
      nationality: string;
      address: string;
      country: string;
      city: string;
    }>(
      `SELECT id, guest_uid, full_name, doc_type, doc_number, phone, email, nationality, address, country, city
       FROM guests
       WHERE regexp_replace(phone, '[^0-9]', '', 'g') = $1
         AND lower(regexp_replace(trim(full_name), '\s+', ' ', 'g')) = $2
       LIMIT 1`,
      [phoneDigits, normName],
    );
    if (byPhoneName) {
      return { guest: byPhoneName, matchedBy: 'phone_and_name' };
    }
  }

  return null;
}

export async function resolveOrCreateGuestForReservation(
  tx: DbExecutor,
  resRow: {
    id: number;
    guest_id: number | null;
    online_guest_name: string;
    online_guest_nationality: string;
    online_guest_doc_type: string;
    online_guest_doc_number: string;
    online_guest_phone: string;
    online_guest_email: string;
    online_guest_address: string;
    online_guest_country: string;
    online_guest_city: string;
    special_requests?: string;
  },
): Promise<{
  guestId: number;
  guestUid: string;
  action: 'already_linked' | 'reused_existing' | 'created_new';
  matchedBy: 'doc_number' | 'email' | 'phone_and_name' | null;
}> {
  if (resRow.guest_id) {
    const existing = await tx.get<{ id: number; guest_uid: string }>(
      `SELECT id, guest_uid FROM guests WHERE id = $1`,
      [resRow.guest_id],
    );
    if (existing) {
      await syncReservationGuests(tx, resRow.id, existing.id, []);
      return { guestId: existing.id, guestUid: existing.guest_uid, action: 'already_linked', matchedBy: null };
    }
  }

  const fullName = (resRow.online_guest_name || '').trim();
  const phone = (resRow.online_guest_phone || '').trim();
  if (!fullName || !phone) {
    throw new HttpError(400, 'Dados do hóspede insuficientes na reserva online para associar ao cadastro.');
  }

  const payload: OnlineGuestPayload = {
    full_name: fullName,
    nationality: (resRow.online_guest_nationality || '').trim() || 'Angolana',
    doc_type: (resRow.online_guest_doc_type || '').trim() || 'BI',
    doc_number: (resRow.online_guest_doc_number || '').trim(),
    phone,
    email: (resRow.online_guest_email || '').trim().toLowerCase(),
    address: (resRow.online_guest_address || '').trim(),
    country: (resRow.online_guest_country || '').trim() || 'Angola',
    city: (resRow.online_guest_city || '').trim() || 'Luanda',
    special_requests: (resRow.special_requests || '').trim(),
  };

  const match = await findMatchingGuestForOnlineBooking(tx, payload);
  if (match) {
    const g = match.guest;
    const canFillDoc = !normalizeDocNumber(g.doc_number) && Boolean(normalizeDocNumber(payload.doc_number || ''));
    const nextDocType = canFillDoc ? payload.doc_type || g.doc_type : g.doc_type;
    const nextDocNumber = canFillDoc ? payload.doc_number || '' : g.doc_number;

    await tx.run(
      `UPDATE guests
       SET
         doc_type = $1,
         doc_number = $2,
         email = CASE WHEN trim(COALESCE(email, '')) = '' AND $3 <> '' THEN $3 ELSE email END,
         nationality = CASE WHEN trim(COALESCE(nationality, '')) = '' AND $4 <> '' THEN $4 ELSE nationality END,
         address = CASE WHEN trim(COALESCE(address, '')) = '' AND $5 <> '' THEN $5 ELSE address END,
         country = CASE WHEN trim(COALESCE(country, '')) = '' AND $6 <> '' THEN $6 ELSE country END,
         city = CASE WHEN trim(COALESCE(city, '')) = '' AND $7 <> '' THEN $7 ELSE city END
       WHERE id = $8`,
      [
        nextDocType,
        nextDocNumber,
        payload.email || '',
        payload.nationality || '',
        payload.address || '',
        payload.country || '',
        payload.city || '',
        g.id,
      ],
    );

    await tx.run(`UPDATE reservations SET guest_id = $1 WHERE id = $2`, [g.id, resRow.id]);
    await syncReservationGuests(tx, resRow.id, g.id, []);
    return {
      guestId: g.id,
      guestUid: g.guest_uid,
      action: 'reused_existing',
      matchedBy: match.matchedBy,
    };
  }

  const inserted = await tx.get<{ id: number; guest_uid: string }>(
    `INSERT INTO guests (
       full_name, photo_url, gender, birth_date, nationality, doc_type, doc_number,
       phone, whatsapp, email, address, country, city, preferences, notes, is_vip, registration_source
     ) VALUES ($1, '', '', '', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, '', 0, 'Reserva Online')
     RETURNING id, guest_uid`,
    [
      payload.full_name,
      payload.nationality || 'Angolana',
      payload.doc_type || 'BI',
      payload.doc_number || '',
      payload.phone,
      payload.phone,
      payload.email || '',
      payload.address || '',
      payload.country || 'Angola',
      payload.city || 'Luanda',
      payload.special_requests || '',
    ],
  );
  const newGuestId = Number(inserted!.id);
  await tx.run(`UPDATE reservations SET guest_id = $1 WHERE id = $2`, [newGuestId, resRow.id]);
  await syncReservationGuests(tx, resRow.id, newGuestId, []);
  return {
    guestId: newGuestId,
    guestUid: inserted!.guest_uid,
    action: 'created_new',
    matchedBy: null,
  };
}

export async function recordReservationHistory(
  executor: DbExecutor,
  entry: {
    reservationId: number;
    action: string;
    previousStatus?: string;
    newStatus?: string;
    reason?: string;
    details?: string;
    actorType?: 'Cliente Online' | 'Funcionário' | 'Sistema';
    actorId?: number | null;
    actorName?: string;
  },
): Promise<void> {
  await executor.run(
    `INSERT INTO reservation_history (
       reservation_id, action, previous_status, new_status, reason, details, actor_type, actor_id, actor_name, created_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      entry.reservationId,
      entry.action,
      entry.previousStatus || '',
      entry.newStatus || '',
      entry.reason || '',
      entry.details || '',
      entry.actorType || 'Sistema',
      entry.actorId ?? null,
      entry.actorName || '',
      new Date().toISOString(),
    ],
  );
}

export async function syncReservationGuests(
  tx: DbExecutor,
  reservationId: number,
  primaryGuestId: number,
  additionalGuestIds: number[] = [],
): Promise<void> {
  const uniqueAdditional = Array.from(new Set(additionalGuestIds.filter((gid) => gid > 0 && gid !== primaryGuestId)));
  if (uniqueAdditional.length > 0) {
    const existingRows = await tx.all<{ id: number }>(
      `SELECT id FROM guests WHERE id = ANY($1::int[])`,
      [uniqueAdditional],
    );
    if (existingRows.length !== uniqueAdditional.length) {
      throw new HttpError(400, 'Um ou mais hóspedes acompanhantes selecionados não existem.');
    }
  }

  await tx.run(`DELETE FROM reservation_guests WHERE reservation_id = $1`, [reservationId]);
  await tx.run(
    `INSERT INTO reservation_guests (reservation_id, guest_id, is_primary, role)
     VALUES ($1, $2, TRUE, 'Responsável Principal')`,
    [reservationId, primaryGuestId],
  );
  for (const gid of uniqueAdditional) {
    await tx.run(
      `INSERT INTO reservation_guests (reservation_id, guest_id, is_primary, role)
       VALUES ($1, $2, FALSE, 'Acompanhante')
       ON CONFLICT (reservation_id, guest_id) DO NOTHING`,
      [reservationId, gid],
    );
  }
}

export async function syncStayGuests(
  tx: DbExecutor,
  stayId: number,
  primaryGuestId: number,
  additionalGuestIds: number[] = [],
): Promise<void> {
  const uniqueAdditional = Array.from(new Set(additionalGuestIds.filter((gid) => gid > 0 && gid !== primaryGuestId)));
  if (uniqueAdditional.length > 0) {
    const existingRows = await tx.all<{ id: number }>(
      `SELECT id FROM guests WHERE id = ANY($1::int[])`,
      [uniqueAdditional],
    );
    if (existingRows.length !== uniqueAdditional.length) {
      throw new HttpError(400, 'Um ou mais hóspedes da hospedagem selecionados não existem.');
    }
  }

  await tx.run(`DELETE FROM stay_guests WHERE stay_id = $1`, [stayId]);
  await tx.run(
    `INSERT INTO stay_guests (stay_id, guest_id, is_primary, role)
     VALUES ($1, $2, TRUE, 'Responsável Principal')`,
    [stayId, primaryGuestId],
  );
  for (const gid of uniqueAdditional) {
    await tx.run(
      `INSERT INTO stay_guests (stay_id, guest_id, is_primary, role)
       VALUES ($1, $2, FALSE, 'Acompanhante')
       ON CONFLICT (stay_id, guest_id) DO NOTHING`,
      [stayId, gid],
    );
  }
}

function isoToDMY(iso?: string | null): string {
  if (!iso) return '';
  const clean = iso.slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!m) return iso;
  return `${m[3]} / ${m[2]} / ${m[1]}`;
}

function mapCardDocType(raw?: string): string {
  if (!raw) return '';
  const up = raw.toUpperCase();
  if (up.includes('BI') || up.includes('B.I')) return 'B.I.';
  if (up.includes('PASS')) return 'Passaporte';
  if (up.includes('RESID') || up.includes('DIRE')) return 'C. Residente';
  return '';
}

function mapCardGender(raw?: string): string {
  if (!raw) return '';
  const low = raw.trim().toLowerCase();
  if (low === 'm' || low.startsWith('masc')) return 'M';
  if (low === 'f' || low.startsWith('fem')) return 'F';
  return '';
}

function mapCardRoomType(categoryName?: string, capacity?: number): string {
  const low = (categoryName || '').toLowerCase();
  if (low.includes('vip') || low.includes('suite') || low.includes('presid')) return 'Vip';
  if (low.includes('single') || capacity === 1) return 'Single';
  if (low.includes('casal') || low.includes('standard') || low.includes('deluxe') || low.includes('executiva')) {
    return 'Casal';
  }
  return '';
}

function mapCardPaymentMethod(raw?: string): string {
  if (!raw) return '';
  const low = raw.toLowerCase();
  if (low.includes('dinheiro') || low.includes('cash')) return 'Dinheiro';
  if (low.includes('transf')) return 'Transf.';
  if (low.includes('empres')) return 'Empres';
  if (low.includes('multi') || low.includes('tpa') || low.includes('cart')) return 'TPA';
  return '';
}

const MONTHS_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

export async function ensureRegistrationCardForStay(
  tx: DbExecutor,
  opts: {
    stayId: number;
    reservationId: number | null;
    guestId: number;
    roomNumber: string;
    categoryName: string;
    roomCapacity: number;
    adults: number;
    children: number;
    checkInAtIso: string;
    expectedCheckOutDate: string;
    nights: number;
    nightlyRate: number;
    paymentMethod?: string;
    receptionistName: string;
  },
): Promise<Record<string, unknown>> {
  const lockKey = opts.reservationId ? `regcard:res:${opts.reservationId}` : `regcard:stay:${opts.stayId}`;
  await tx.run(`SELECT pg_advisory_xact_lock(hashtext($1))`, [lockKey]);

  const existingByStay = await tx.get<Record<string, unknown>>(
    `SELECT * FROM guest_registration_cards WHERE stay_id = $1 LIMIT 1`,
    [opts.stayId],
  );
  if (existingByStay) {
    return existingByStay;
  }

  if (opts.reservationId) {
    const existingByRes = await tx.get<Record<string, unknown>>(
      `SELECT * FROM guest_registration_cards WHERE reservation_id = $1 LIMIT 1`,
      [opts.reservationId],
    );
    if (existingByRes) {
      const updated = await tx.get<Record<string, unknown>>(
        `UPDATE guest_registration_cards SET stay_id = $1, updated_at = $2 WHERE id = $3 RETURNING *`,
        [opts.stayId, new Date().toISOString(), existingByRes.id],
      );
      return updated || existingByRes;
    }
  }

  const guest = await tx.get<{
    full_name: string;
    birth_date: string;
    nationality: string;
    gender: string;
    doc_type: string;
    doc_number: string;
    city: string;
    country: string;
    phone: string;
    whatsapp: string;
    email: string;
  }>(`SELECT * FROM guests WHERE id = $1`, [opts.guestId]);

  if (!guest) {
    throw new HttpError(404, 'Hóspede não encontrado ao gerar ficha de registo.');
  }

  const today = luandaToday();
  const [yr, mo, dy] = today.split('-');
  const monthName = MONTHS_PT[Math.max(0, Number(mo) - 1)] || '';
  const seqRow = await tx.get<{ next_id: number }>(`SELECT nextval('reg_card_code_seq') as next_id`);
  const nextNum = Number(seqRow?.next_id ?? 1);
  let regNumber = `REG-${yr}-${String(nextNum).padStart(4, '0')}`;
  const conflict = await tx.get(`SELECT id FROM guest_registration_cards WHERE reg_number = $1`, [regNumber]);
  if (conflict) {
    regNumber = `REG-${yr}-${String(nextNum).padStart(4, '0')}-${crypto.randomInt(10, 99)}`;
  }

  const inLocal = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Luanda',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(opts.checkInAtIso));
  const [inDatePart, inTimePart] = inLocal.split(',').map((s) => s.trim());
  const checkInDisplay = inDatePart ? `${inDatePart.replace(/\//g, ' / ')}  ${inTimePart || '14:00'}` : `${isoToDMY(today)}  14:00`;
  const checkOutDisplay = `${isoToDMY(opts.expectedCheckOutDate)}  12:00`;
  const residence = [guest.city, guest.country].filter(Boolean).join(' / ');
  const nowIso = new Date().toISOString();

  const inserted = await tx.get<Record<string, unknown>>(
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
      $5, $6, $7, $8, '',
      $9, $10, '', '', '',
      $11, $12, $13,
      '', '',
      $14, $15, $16, $17,
      $18, $19, $20, '',
      'Lazer', $21, $22,
      '', $23, '',
      1, '1', NULL, 0, '',
      $24, $25, $26,
      '[]', $27, $28, $29
    ) RETURNING *`,
    [
      regNumber,
      opts.guestId,
      opts.reservationId,
      opts.stayId,
      guest.full_name || '',
      isoToDMY(guest.birth_date),
      guest.nationality || '',
      mapCardGender(guest.gender),
      mapCardDocType(guest.doc_type),
      guest.doc_number || '',
      residence,
      guest.whatsapp || guest.phone || '',
      guest.email || '',
      opts.roomNumber,
      mapCardRoomType(opts.categoryName, opts.roomCapacity),
      String(opts.adults),
      String(opts.children),
      checkInDisplay,
      checkOutDisplay,
      String(opts.nights),
      opts.nightlyRate ? Number(opts.nightlyRate).toLocaleString('pt-PT') : '',
      mapCardPaymentMethod(opts.paymentMethod),
      opts.receptionistName,
      dy || '',
      monthName,
      yr || '',
      opts.receptionistName,
      nowIso,
      nowIso,
    ],
  );

  return inserted!;
}
