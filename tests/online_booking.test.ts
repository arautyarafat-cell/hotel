import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type http from 'node:http';
import test from 'node:test';
import express, { type NextFunction, type Request, type Response } from 'express';
import { HttpError, signAuthToken } from '../server/auth.ts';
import { closeDatabase, db, hashPassword, initializeSchema, luandaDateOffset, luandaToday, ROLE_DEFAULT_PERMISSIONS } from '../server/db.ts';
import { registerCoreRoutes } from '../server/routes.ts';
import { registerOperationsRoutes } from '../server/routesOperations.ts';
import { registerPublicRoutes } from '../server/routesPublic.ts';
import { registerRegistrationRoutes } from '../server/routesRegistration.ts';

function createTestApp() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  registerPublicRoutes(app);
  registerCoreRoutes(app);
  registerOperationsRoutes(app);
  registerRegistrationRoutes(app);
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    const anyErr = err as { code?: string; message?: string };
    if (anyErr?.code === '23505') {
      res.status(409).json({ error: 'Registo duplicado.' });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Erro interno.' });
  });
  return app;
}

test('Online Reservation System end-to-end: public catalog, availability, anti-spam, idempotency, guest deduplication, approve/reject/cancel, and check-in', async (t) => {
  await initializeSchema();

  const app = createTestApp();
  const server: http.Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const createdGuestIds: number[] = [];
  const createdRoomIds: number[] = [];
  const createdCategoryIds: number[] = [];
  const createdReservationIds: number[] = [];
  const createdStayIds: number[] = [];
  const createdCardIds: number[] = [];
  let testUserId: number | null = null;

  const uniqueSuffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

  const settingsRow = await db.get(`SELECT id FROM hotel_settings WHERE id = 1`);
  if (!settingsRow) {
    await db.run(
      `INSERT INTO hotel_settings (id, hotel_name, address, phone, email) VALUES (1, 'Test Hotel', 'Luanda', '+244 222 000 000', 'test@hotel.ao')`,
    );
  }

  const insertedUser = await db.get<{ id: number }>(
    `INSERT INTO users (full_name, email, password_hash, role, permissions_json, is_active, token_version)
     VALUES ($1, $2, $3, 'Rececionista', $4, 1, 1) RETURNING id`,
    [
      'Rececionista Online Test',
      `rec.${uniqueSuffix}@aurelia.test`,
      hashPassword('TestPass#2026'),
      JSON.stringify({ ...ROLE_DEFAULT_PERMISSIONS.Rececionista, settings: true }),
    ],
  );
  testUserId = Number(insertedUser!.id);
  const authToken = signAuthToken(testUserId, 1);

  async function pub<T = Record<string, unknown>>(
    path: string,
    opts: { method?: string; body?: unknown } = {},
  ): Promise<{ status: number; data: T }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const data = (await res.json()) as T;
    return { status: res.status, data };
  }

  async function adminApi<T = Record<string, unknown>>(
    path: string,
    opts: { method?: string; body?: unknown } = {},
  ): Promise<{ status: number; data: T }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method: opts.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const data = (await res.json()) as T;
    return { status: res.status, data };
  }

  t.after(async () => {
    if (createdCardIds.length > 0) {
      await db.run(`DELETE FROM guest_registration_cards WHERE id = ANY($1::int[])`, [createdCardIds]);
    }
    if (createdStayIds.length > 0) {
      await db.run(`DELETE FROM stays WHERE id = ANY($1::int[])`, [createdStayIds]);
    }
    if (createdReservationIds.length > 0) {
      await db.run(`DELETE FROM reservation_notifications WHERE reservation_id = ANY($1::int[])`, [createdReservationIds]);
      await db.run(`DELETE FROM reservation_history WHERE reservation_id = ANY($1::int[])`, [createdReservationIds]);
      await db.run(`DELETE FROM reservations WHERE id = ANY($1::int[])`, [createdReservationIds]);
    }
    if (createdRoomIds.length > 0) {
      await db.run(`DELETE FROM rooms WHERE id = ANY($1::int[])`, [createdRoomIds]);
    }
    if (createdCategoryIds.length > 0) {
      await db.run(`DELETE FROM room_categories WHERE id = ANY($1::int[])`, [createdCategoryIds]);
    }
    if (createdGuestIds.length > 0) {
      await db.run(`DELETE FROM guests WHERE id = ANY($1::int[])`, [createdGuestIds]);
    }
    if (testUserId) {
      await db.run(`DELETE FROM audit_logs WHERE user_id = $1`, [testUserId]);
      await db.run(`DELETE FROM users WHERE id = $1`, [testUserId]);
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase();
  });

  // 0. Ensure administrative endpoints remain protected without authentication
  const unauthResv = await pub('/api/reservations');
  assert.equal(unauthResv.status, 401);
  const unauthGuests = await pub('/api/guests');
  assert.equal(unauthGuests.status, 401);

  // Setup test category & rooms (1 available, 1 maintenance)
  const catRes = await adminApi<{ id: number }>('/api/room-categories', {
    method: 'POST',
    body: {
      name: `SuiteOnline-${uniqueSuffix}`,
      description: 'Suite de teste para reservas online',
      base_price: 80000,
      max_capacity: 3,
      default_beds: 1,
      area_sqm: 45,
      bed_type: '1 Cama King',
      amenities: ['Wi-Fi Fibra', 'Ar Condicionado', 'Varanda'],
      included_services: ['Pequeno-almoço incluído'],
    },
  });
  assert.equal(catRes.status, 201);
  createdCategoryIds.push(catRes.data.id);

  const roomAvailRes = await adminApi<{ id: number }>('/api/rooms', {
    method: 'POST',
    body: {
      number: `ONL1-${uniqueSuffix.slice(-4)}`,
      category_id: catRes.data.id,
      price_per_night: 85000,
      capacity: 3,
      status: 'Disponível',
      area_sqm: 48,
      bed_type: '1 Cama King',
    },
  });
  assert.equal(roomAvailRes.status, 201);
  createdRoomIds.push(roomAvailRes.data.id);

  const roomMaintRes = await adminApi<{ id: number }>('/api/rooms', {
    method: 'POST',
    body: {
      number: `ONL2-${uniqueSuffix.slice(-4)}`,
      category_id: catRes.data.id,
      price_per_night: 85000,
      capacity: 3,
      status: 'Em manutenção',
    },
  });
  assert.equal(roomMaintRes.status, 201);
  createdRoomIds.push(roomMaintRes.data.id);

  // 1. Visitor views hotel catalog without login; maintenance room excluded; no sensitive admin fields
  const hotelPub = await pub<{
    hotel: Record<string, unknown>;
    categories: Array<{ id: number; name: string; area_sqm: number }>;
    rooms: Array<{ id: number; number: string; price_per_night: number }>;
    booking_token: string;
  }>('/api/public/hotel');
  assert.equal(hotelPub.status, 200);
  assert.equal('nif' in hotelPub.data.hotel, false);
  assert.equal('tax_rate' in hotelPub.data.hotel, false);
  assert.ok(hotelPub.data.booking_token.includes('.'));
  assert.ok(hotelPub.data.categories.some((c) => c.id === catRes.data.id && c.area_sqm === 45));
  assert.ok(hotelPub.data.rooms.some((r) => r.id === roomAvailRes.data.id));
  assert.equal(hotelPub.data.rooms.some((r) => r.id === roomMaintRes.data.id), false);

  // Admin updates room price -> public catalog reflects immediately
  const updateRoomRes = await adminApi(`/api/rooms/${roomAvailRes.data.id}`, {
    method: 'PUT',
    body: {
      number: `ONL1-${uniqueSuffix.slice(-4)}`,
      category_id: catRes.data.id,
      price_per_night: 90000,
      capacity: 3,
      status: 'Disponível',
    },
  });
  assert.equal(updateRoomRes.status, 200);
  const hotelPubUpdated = await pub<{ rooms: Array<{ id: number; price_per_night: number }> }>('/api/public/hotel');
  const updatedRoomInPub = hotelPubUpdated.data.rooms.find((r) => r.id === roomAvailRes.data.id);
  assert.equal(updatedRoomInPub?.price_per_night, 90000);

  // 2. Search real-time availability
  const today = luandaToday();
  const plus2 = luandaDateOffset(2);
  const plus5 = luandaDateOffset(5);
  const plus7 = luandaDateOffset(7);

  const avail = await pub<{
    nights: number;
    available_categories: Array<{ category_id: number; available_count: number; estimated_total: number }>;
    available_rooms: Array<{ id: number; total_price: number }>;
    booking_token: string;
  }>(`/api/public/availability?checkIn=${today}&checkOut=${plus2}&adults=2&children=1&roomsCount=1&categoryId=${catRes.data.id}`);
  assert.equal(avail.status, 200);
  assert.equal(avail.data.nights, 2);
  assert.equal(avail.data.available_rooms.length, 1);
  assert.equal(avail.data.available_rooms[0].id, roomAvailRes.data.id);
  assert.equal(avail.data.available_rooms[0].total_price, 180000);

  // Capacity overflow should exclude room (3 max capacity < 4 guests)
  const availOverCap = await pub<{ available_rooms: Array<{ id: number }> }>(
    `/api/public/availability?checkIn=${today}&checkOut=${plus2}&adults=4&children=0&roomsCount=1&categoryId=${catRes.data.id}`,
  );
  assert.equal(availOverCap.status, 200);
  assert.equal(availOverCap.data.available_rooms.length, 0);

  // 3. Anti-spam honeypot rejection
  const spamAttempt = await pub('/api/public/reservations', {
    method: 'POST',
    body: {
      check_in_date: today,
      check_out_date: plus2,
      adults: 2,
      children: 0,
      rooms_count: 1,
      room_id: roomAvailRes.data.id,
      category_id: catRes.data.id,
      full_name: 'Spam Bot',
      nationality: 'Angolana',
      doc_type: 'BI',
      phone: '+244 900 111 222',
      email: 'spam@bot.test',
      website_url: 'http://spam.example.com',
    },
  });
  assert.equal(spamAttempt.status, 400);

  // 4. Valid online reservation without account (NEW guest) + idempotency guard
  const idemKey1 = `idem-${crypto.randomUUID()}`;
  const onlineEmail1 = `online.guest.${uniqueSuffix}@example.ao`;
  const onlineDoc1 = `BI-ONL-${uniqueSuffix}`;

  const bookingPayload1 = {
    check_in_date: today,
    check_out_date: plus2,
    adults: 2,
    children: 0,
    rooms_count: 1,
    room_id: roomAvailRes.data.id,
    category_id: catRes.data.id,
    full_name: 'Mariana Online Silva',
    nationality: 'Angolana',
    doc_type: 'BI',
    doc_number: onlineDoc1,
    phone: '+244 923 555 001',
    email: onlineEmail1,
    address: 'Maianga, Luanda',
    special_requests: 'Check-in às 16h',
    idempotency_key: idemKey1,
    booking_token: avail.data.booking_token,
    form_started_at: Date.now() - 5000,
    website_url: '',
  };

  const bookRes1 = await pub<{
    ok: boolean;
    code: string;
    status: string;
    total_amount: number;
    reservations: Array<{ id: number; code: string }>;
    email_notification: { status: string; sent: boolean };
  }>('/api/public/reservations', {
    method: 'POST',
    body: bookingPayload1,
  });
  assert.equal(bookRes1.status, 201);
  assert.equal(bookRes1.data.status, 'Pendente');
  assert.equal(bookRes1.data.total_amount, 180000);
  assert.ok(bookRes1.data.code.startsWith('RES-'));
  const resId1 = bookRes1.data.reservations[0].id;
  createdReservationIds.push(resId1);

  // Verify guest was NOT created prematurely while status is still Pendente
  const dbRes1Row = await db.get<{ guest_id: number | null; booking_source: string; status: string }>(
    `SELECT guest_id, booking_source, status FROM reservations WHERE id = $1`,
    [resId1],
  );
  assert.equal(dbRes1Row?.guest_id, null);
  assert.equal(dbRes1Row?.booking_source, 'Site Público');
  assert.equal(dbRes1Row?.status, 'Pendente');

  // Verify idempotency key prevents duplicate booking on double-click
  const bookRes1Repeat = await pub<{ duplicate_prevented: boolean; code: string }>('/api/public/reservations', {
    method: 'POST',
    body: bookingPayload1,
  });
  assert.equal(bookRes1Repeat.status, 200);
  assert.equal(bookRes1Repeat.data.duplicate_prevented, true);
  assert.equal(bookRes1Repeat.data.code, bookRes1.data.code);

  // Verify overlapping booking for same room & dates is blocked immediately
  const conflictBooking = await pub('/api/public/reservations', {
    method: 'POST',
    body: {
      ...bookingPayload1,
      idempotency_key: `idem-${crypto.randomUUID()}`,
      email: `other.${uniqueSuffix}@example.ao`,
    },
  });
  assert.equal(conflictBooking.status, 409);

  // Verify public lookup works only with matching contact
  const lookupWrong = await pub(`/api/public/reservations/lookup?code=${bookRes1.data.code}&contact=wrong@email.ao`);
  assert.equal(lookupWrong.status, 404);
  const lookupOk = await pub<{ reservation: { code: string; status: string } }>(
    `/api/public/reservations/lookup?code=${bookRes1.data.code}&contact=${encodeURIComponent(onlineEmail1)}`,
  );
  assert.equal(lookupOk.status, 200);
  assert.equal(lookupOk.data.reservation.status, 'Pendente');

  // 5. Admin views pending online request & notification alert
  const [adminListRes, adminNotifRes] = await Promise.all([
    adminApi<{ reservations: Array<{ id: number; code: string; guest_name: string; booking_source: string; status: string }>; pending_online_count: number }>('/api/reservations'),
    adminApi<{ notifications: Array<{ category: string }> }>('/api/notifications'),
  ]);
  assert.equal(adminListRes.status, 200);
  const foundInAdmin = adminListRes.data.reservations.find((r) => r.id === resId1);
  assert.ok(foundInAdmin);
  assert.equal(foundInAdmin.guest_name, 'Mariana Online Silva');
  assert.equal(foundInAdmin.booking_source, 'Site Público');
  assert.equal(foundInAdmin.status, 'Pendente');
  assert.ok(adminListRes.data.pending_online_count >= 1);
  assert.ok(adminNotifRes.data.notifications.some((n) => n.category === 'Reservas Online Pendentes'));

  // 6 & 8. Receptionist confirms reservation -> creates NEW guest with registration_source = 'Reserva Online' & links guest_id
  const confirm1 = await adminApi<{
    ok: boolean;
    guest_id: number;
    guest_uid: string;
    guest_action: string;
  }>(`/api/reservations/${resId1}/action`, {
    method: 'POST',
    body: { action: 'confirm' },
  });
  assert.equal(confirm1.status, 200);
  assert.equal(confirm1.data.guest_action, 'created_new');
  assert.ok(confirm1.data.guest_id > 0);
  createdGuestIds.push(confirm1.data.guest_id);

  const createdGuestRow = await db.get<{ registration_source: string; full_name: string }>(
    `SELECT registration_source, full_name FROM guests WHERE id = $1`,
    [confirm1.data.guest_id],
  );
  assert.equal(createdGuestRow?.registration_source, 'Reserva Online');
  assert.equal(createdGuestRow?.full_name, 'Mariana Online Silva');

  // 7 & 9. Second online reservation for SAME existing guest -> confirming REUSES existing guest_id (no duplicate)
  const bookRes2 = await pub<{ reservations: Array<{ id: number }>; code: string }>('/api/public/reservations', {
    method: 'POST',
    body: {
      check_in_date: plus5,
      check_out_date: plus7,
      adults: 1,
      children: 0,
      rooms_count: 1,
      room_id: roomAvailRes.data.id,
      category_id: catRes.data.id,
      full_name: 'Mariana Online Silva',
      nationality: 'Angolana',
      doc_type: 'BI',
      doc_number: onlineDoc1,
      phone: '+244 923 555 001',
      email: onlineEmail1,
      idempotency_key: `idem-${crypto.randomUUID()}`,
    },
  });
  assert.equal(bookRes2.status, 201);
  const resId2 = bookRes2.data.reservations[0].id;
  createdReservationIds.push(resId2);

  const confirm2 = await adminApi<{
    ok: boolean;
    guest_id: number;
    guest_action: string;
  }>(`/api/reservations/${resId2}/action`, {
    method: 'POST',
    body: { action: 'confirm' },
  });
  assert.equal(confirm2.status, 200);
  assert.equal(confirm2.data.guest_action, 'reused_existing');
  assert.equal(confirm2.data.guest_id, confirm1.data.guest_id);

  // 10 & 11. Receptionist performs check-in using confirmed online reservation -> Stay + Registration Card + Room Ocupado
  const checkinRes = await adminApi<{
    ok: boolean;
    stay_id: number;
    registration_card: { id: number; reg_number: string; guest_id: number; reservation_id: number };
  }>('/api/reception/checkin', {
    method: 'POST',
    body: {
      reservation_id: resId1,
      payment_method: 'Multicaixa',
    },
  });
  assert.equal(checkinRes.status, 200);
  createdStayIds.push(checkinRes.data.stay_id);
  createdCardIds.push(checkinRes.data.registration_card.id);
  assert.equal(checkinRes.data.registration_card.guest_id, confirm1.data.guest_id);
  assert.equal(checkinRes.data.registration_card.reservation_id, resId1);

  const roomAfterCheckin = await db.get<{ status: string }>(`SELECT status FROM rooms WHERE id = $1`, [roomAvailRes.data.id]);
  assert.equal(roomAfterCheckin?.status, 'Ocupado');

  // 13. Test rejecting a pending online reservation (frees room) and cancelling a confirmed reservation
  const plus10 = luandaDateOffset(10);
  const plus12 = luandaDateOffset(12);
  const bookRes3 = await pub<{ reservations: Array<{ id: number }>; code: string }>('/api/public/reservations', {
    method: 'POST',
    body: {
      check_in_date: plus10,
      check_out_date: plus12,
      adults: 1,
      children: 0,
      rooms_count: 1,
      room_id: roomAvailRes.data.id,
      category_id: catRes.data.id,
      full_name: 'Pedro Teste Recusa',
      nationality: 'Angolana',
      doc_type: 'BI',
      phone: '+244 923 888 777',
      email: `pedro.${uniqueSuffix}@example.ao`,
      idempotency_key: `idem-${crypto.randomUUID()}`,
    },
  });
  assert.equal(bookRes3.status, 201);
  const resId3 = bookRes3.data.reservations[0].id;
  createdReservationIds.push(resId3);

  // Reject without reason must fail (400)
  const rejectNoReason = await adminApi(`/api/reservations/${resId3}/action`, {
    method: 'POST',
    body: { action: 'reject', reason: '' },
  });
  assert.equal(rejectNoReason.status, 400);

  // Reject with reason succeeds and frees room for those dates
  const rejectOk = await adminApi(`/api/reservations/${resId3}/action`, {
    method: 'POST',
    body: { action: 'reject', reason: 'Manutenção programada para o período' },
  });
  assert.equal(rejectOk.status, 200);

  const availAfterReject = await pub<{ available_rooms: Array<{ id: number }> }>(
    `/api/public/availability?checkIn=${plus10}&checkOut=${plus12}&adults=1&roomsCount=1&categoryId=${catRes.data.id}`,
  );
  assert.equal(availAfterReject.status, 200);
  assert.ok(availAfterReject.data.available_rooms.some((r) => r.id === roomAvailRes.data.id));

  // Cancel resId2 (confirmed future reservation) and verify history & notification logs recorded
  const cancelRes2 = await adminApi(`/api/reservations/${resId2}/action`, {
    method: 'POST',
    body: { action: 'cancel', reason: 'Alteração de planos do cliente' },
  });
  assert.equal(cancelRes2.status, 200);

  const histRes2 = await adminApi<{
    history: Array<{ action: string }>;
    notifications: Array<{ event_type: string; status: string }>;
  }>(`/api/reservations/${resId2}/history`);
  assert.equal(histRes2.status, 200);
  assert.ok(histRes2.data.history.some((h) => h.action === 'Cancelada'));
  assert.ok(histRes2.data.history.some((h) => h.action === 'Confirmada'));
  assert.ok(histRes2.data.notifications.some((n) => n.event_type === 'booking_confirmed'));
});
