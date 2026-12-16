import 'dotenv/config';
import assert from 'node:assert/strict';
import type http from 'node:http';
import test from 'node:test';
import express, { type NextFunction, type Request, type Response } from 'express';
import { HttpError, signAuthToken } from '../server/auth.ts';
import { closeDatabase, db, hashPassword, initializeSchema, luandaDateOffset, luandaToday, ROLE_DEFAULT_PERMISSIONS } from '../server/db.ts';
import { registerCoreRoutes } from '../server/routes.ts';
import { registerOperationsRoutes } from '../server/routesOperations.ts';
import { registerRegistrationRoutes } from '../server/routesRegistration.ts';

function createTestApp() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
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

test('Full integration workflow: Guests, Reservations, Stays, Registration Cards & Check-in/Check-out', async (t) => {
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
  const createdInvoiceIds: number[] = [];
  const createdMaintIds: number[] = [];
  const createdEmployeeIds: number[] = [];
  const createdUserIds: number[] = [];
  let testUserId: number | null = null;

  const uniqueSuffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

  // Ensure hotel_settings row exists and create an ephemeral test user for auth
  const settingsRow = await db.get(`SELECT id FROM hotel_settings WHERE id = 1`);
  if (!settingsRow) {
    await db.run(
      `INSERT INTO hotel_settings (id, hotel_name, address, phone, email) VALUES (1, 'Test Hotel', 'Luanda', '+244', 'test@hotel.ao')`,
    );
  }
  const insertedUser = await db.get<{ id: number }>(
    `INSERT INTO users (full_name, email, password_hash, role, permissions_json, is_active, token_version)
     VALUES ($1, $2, $3, 'Superadministrador', $4, 1, 1) RETURNING id`,
    [
      'Tester Integração',
      `tester.${uniqueSuffix}@aurelia.test`,
      hashPassword('TestPass#2026'),
      JSON.stringify(ROLE_DEFAULT_PERMISSIONS.Superadministrador),
    ],
  );
  testUserId = Number(insertedUser!.id);
  const authToken = signAuthToken(testUserId, 1);

  async function api<T = Record<string, unknown>>(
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
    // Clean up only the records created during this test run
    if (createdMaintIds.length > 0) {
      await db.run(`DELETE FROM maintenance_tickets WHERE id = ANY($1::int[])`, [createdMaintIds]);
    }
    if (createdCardIds.length > 0) {
      await db.run(`DELETE FROM guest_registration_cards WHERE id = ANY($1::int[])`, [createdCardIds]);
    }
    if (createdInvoiceIds.length > 0) {
      await db.run(`DELETE FROM financial_transactions WHERE reference_type = 'invoice' AND reference_id = ANY($1::int[])`, [
        createdInvoiceIds,
      ]);
      await db.run(`DELETE FROM payments WHERE invoice_id = ANY($1::int[])`, [createdInvoiceIds]);
      await db.run(`DELETE FROM invoices WHERE id = ANY($1::int[])`, [createdInvoiceIds]);
    }
    if (createdStayIds.length > 0) {
      await db.run(`DELETE FROM financial_transactions WHERE reference_type = 'stay' AND reference_id = ANY($1::int[])`, [
        createdStayIds,
      ]);
      await db.run(`DELETE FROM room_charges WHERE stay_id = ANY($1::int[])`, [createdStayIds]);
      await db.run(`DELETE FROM stays WHERE id = ANY($1::int[])`, [createdStayIds]);
    }
    if (createdReservationIds.length > 0) {
      await db.run(
        `DELETE FROM financial_transactions WHERE reference_type = 'reservation' AND reference_id = ANY($1::int[])`,
        [createdReservationIds],
      );
      await db.run(`DELETE FROM room_charges WHERE reservation_id = ANY($1::int[])`, [createdReservationIds]);
      await db.run(`DELETE FROM reservations WHERE id = ANY($1::int[])`, [createdReservationIds]);
    }
    if (createdRoomIds.length > 0) {
      await db.run(`DELETE FROM housekeeping_tasks WHERE room_id = ANY($1::int[])`, [createdRoomIds]);
      await db.run(`DELETE FROM rooms WHERE id = ANY($1::int[])`, [createdRoomIds]);
    }
    if (createdCategoryIds.length > 0) {
      await db.run(`DELETE FROM room_categories WHERE id = ANY($1::int[])`, [createdCategoryIds]);
    }
    if (createdGuestIds.length > 0) {
      await db.run(`DELETE FROM guests WHERE id = ANY($1::int[])`, [createdGuestIds]);
    }
    if (createdUserIds.length > 0) {
      await db.run(`DELETE FROM audit_logs WHERE user_id = ANY($1::int[])`, [createdUserIds]);
      await db.run(`DELETE FROM users WHERE id = ANY($1::int[])`, [createdUserIds]);
    }
    if (createdEmployeeIds.length > 0) {
      await db.run(`DELETE FROM employees WHERE id = ANY($1::int[])`, [createdEmployeeIds]);
    }
    if (testUserId) {
      await db.run(`DELETE FROM audit_logs WHERE user_id = $1`, [testUserId]);
      await db.run(`DELETE FROM users WHERE id = $1`, [testUserId]);
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase();
  });

  // Setup test category & two test rooms
  const catRes = await api<{ id: number }>('/api/room-categories', {
    method: 'POST',
    body: { name: `CatTeste-${uniqueSuffix}`, base_price: 50000, max_capacity: 3, default_beds: 1 },
  });
  assert.equal(catRes.status, 201);
  createdCategoryIds.push(catRes.data.id);

  const roomARes = await api<{ id: number }>('/api/rooms', {
    method: 'POST',
    body: { number: `T1-${uniqueSuffix.slice(-4)}`, category_id: catRes.data.id, price_per_night: 50000, photo_url: '' },
  });
  assert.equal(roomARes.status, 201);
  createdRoomIds.push(roomARes.data.id);

  const roomACheck = await db.get<{ photo_url: string }>(`SELECT photo_url FROM rooms WHERE id = $1`, [roomARes.data.id]);
  assert.equal(roomACheck?.photo_url, '');

  const sampleBase64Img =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const roomBRes = await api<{ id: number }>('/api/rooms', {
    method: 'POST',
    body: { number: `T2-${uniqueSuffix.slice(-4)}`, category_id: catRes.data.id, price_per_night: 75000, photo_url: sampleBase64Img },
  });
  assert.equal(roomBRes.status, 201);
  createdRoomIds.push(roomBRes.data.id);

  const roomBCheck = await db.get<{ photo_url: string }>(`SELECT photo_url FROM rooms WHERE id = $1`, [roomBRes.data.id]);
  assert.equal(roomBCheck?.photo_url, sampleBase64Img);

  const today = luandaToday();
  const plus2 = luandaDateOffset(2);
  const plus5 = luandaDateOffset(5);
  const plus7 = luandaDateOffset(7);

  // 1. Criar um hóspede e fazer uma reserva
  const g1Doc = `BI-${uniqueSuffix}-1`;
  const g1Res = await api<{ id: number; guest_id: number; guest_uid: string }>('/api/guests', {
    method: 'POST',
    body: {
      full_name: 'Carlos Teste Principal',
      doc_type: 'BI',
      doc_number: g1Doc,
      phone: '+244 900 111 222',
      email: `carlos.${uniqueSuffix}@test.ao`,
    },
  });
  assert.equal(g1Res.status, 201);
  assert.ok(g1Res.data.guest_uid.startsWith('HSP-'));
  createdGuestIds.push(g1Res.data.id);

  const g2Doc = `PASS-${uniqueSuffix}-2`;
  const g2Res = await api<{ id: number }>('/api/guests', {
    method: 'POST',
    body: {
      full_name: 'Maria Teste Acompanhante',
      doc_type: 'Passaporte',
      doc_number: g2Doc,
      phone: '+244 900 333 444',
    },
  });
  assert.equal(g2Res.status, 201);
  createdGuestIds.push(g2Res.data.id);

  // 2. Evitar duplicação de hóspede por documento e criar outra reserva para o mesmo hóspede
  const dupGuestRes = await api<{ error: string; existing_guest: { id: number } }>('/api/guests', {
    method: 'POST',
    body: {
      full_name: 'Carlos Duplicado',
      doc_type: 'BI',
      doc_number: ` ${g1Doc.toLowerCase()} `,
      phone: '+244 900 999 999',
    },
  });
  assert.equal(dupGuestRes.status, 409);
  assert.equal(dupGuestRes.data.existing_guest.id, g1Res.data.id);

  // 3. Associar vários hóspedes à mesma reserva (g1 principal + g2 acompanhante)
  const res1 = await api<{ id: number; code: string }>('/api/reservations', {
    method: 'POST',
    body: {
      guest_id: g1Res.data.id,
      additional_guest_ids: [g2Res.data.id],
      room_id: roomARes.data.id,
      check_in_date: today,
      check_out_date: plus2,
      adults: 2,
      status: 'Confirmada',
    },
  });
  assert.equal(res1.status, 201);
  createdReservationIds.push(res1.data.id);

  // Segunda reserva para o mesmo hóspede (sem duplicar cadastro) em datas futuras
  const res2 = await api<{ id: number; code: string }>('/api/reservations', {
    method: 'POST',
    body: {
      guest_id: g1Res.data.id,
      room_id: roomARes.data.id,
      check_in_date: plus5,
      check_out_date: plus7,
      adults: 1,
      status: 'Confirmada',
    },
  });
  assert.equal(res2.status, 201);
  createdReservationIds.push(res2.data.id);

  // Verificar reservation_guests na reserva 1
  const rgRows = await db.all<{ guest_id: number; is_primary: boolean }>(
    `SELECT guest_id, is_primary FROM reservation_guests WHERE reservation_id = $1 ORDER BY is_primary DESC`,
    [res1.data.id],
  );
  assert.equal(rgRows.length, 2);
  assert.equal(rgRows[0].guest_id, g1Res.data.id);
  assert.equal(rgRows[0].is_primary, true);
  assert.equal(rgRows[1].guest_id, g2Res.data.id);
  assert.equal(rgRows[1].is_primary, false);

  // 10 (parcial). Impedir reservas com datas incompatíveis para o mesmo quarto
  const overlapRes = await api('/api/reservations', {
    method: 'POST',
    body: {
      guest_id: g2Res.data.id,
      room_id: roomARes.data.id,
      check_in_date: today,
      check_out_date: plus2,
      adults: 1,
    },
  });
  assert.equal(overlapRes.status, 409);

  // 4 & 6 & 7. Realizar check-in a partir da reserva 1 -> cria stay + stay_guests + ficha de registo automática + quarto Ocupado
  const checkin1 = await api<{
    ok: boolean;
    stay_id: number;
    stay_code: string;
    room_number: string;
    registration_card: { id: number; reg_number: string; stay_id: number; reservation_id: number; guest_id: number };
  }>('/api/reception/checkin', {
    method: 'POST',
    body: {
      reservation_id: res1.data.id,
      payment_method: 'Multicaixa',
    },
  });
  assert.equal(checkin1.status, 200);
  assert.ok(checkin1.data.stay_id > 0);
  assert.ok(checkin1.data.registration_card.reg_number.startsWith('REG-'));
  assert.equal(checkin1.data.registration_card.stay_id, checkin1.data.stay_id);
  assert.equal(checkin1.data.registration_card.reservation_id, res1.data.id);
  assert.equal(checkin1.data.registration_card.guest_id, g1Res.data.id);
  createdStayIds.push(checkin1.data.stay_id);
  createdCardIds.push(checkin1.data.registration_card.id);

  // Verificar estado do quarto A ('Ocupado') e da reserva 1 ('Em hospedagem')
  const roomAAfter = await db.get<{ status: string }>(`SELECT status FROM rooms WHERE id = $1`, [roomARes.data.id]);
  assert.equal(roomAAfter?.status, 'Ocupado');
  const res1After = await db.get<{ status: string }>(`SELECT status FROM reservations WHERE id = $1`, [res1.data.id]);
  assert.equal(res1After?.status, 'Em hospedagem');

  // Verificar proteção contra duplicação por clique repetido no check-in e criação de ficha
  const duplicateCheckin = await api('/api/reception/checkin', {
    method: 'POST',
    body: { reservation_id: res1.data.id },
  });
  assert.equal(duplicateCheckin.status, 409);

  const duplicateCard = await api('/api/registration-cards', {
    method: 'POST',
    body: { stay_id: checkin1.data.stay_id, guest_id: g1Res.data.id, full_name: 'Duplicada' },
  });
  assert.equal(duplicateCard.status, 409);

  // 5 & 6 & 7. Realizar check-in DIRETO sem reserva (Walk-in) no Quarto B
  const walkin = await api<{
    ok: boolean;
    stay_id: number;
    stay_code: string;
    registration_card: { id: number; reg_number: string; stay_id: number; reservation_id: number | null; guest_id: number };
  }>('/api/reception/checkin', {
    method: 'POST',
    body: {
      guest_id: g2Res.data.id,
      room_id: roomBRes.data.id,
      expected_check_out_date: plus2,
      adults: 1,
      payment_method: 'Dinheiro',
    },
  });
  assert.equal(walkin.status, 200);
  assert.equal(walkin.data.registration_card.stay_id, walkin.data.stay_id);
  assert.equal(walkin.data.registration_card.reservation_id, null);
  assert.equal(walkin.data.registration_card.guest_id, g2Res.data.id);
  createdStayIds.push(walkin.data.stay_id);
  createdCardIds.push(walkin.data.registration_card.id);

  const roomBAfter = await db.get<{ status: string }>(`SELECT status FROM rooms WHERE id = $1`, [roomBRes.data.id]);
  assert.equal(roomBAfter?.status, 'Ocupado');

  // Bloquear segunda hospedagem simultânea no mesmo quarto ocupado
  const secondWalkinSameRoom = await api('/api/reception/checkin', {
    method: 'POST',
    body: {
      guest_id: g1Res.data.id,
      room_id: roomBRes.data.id,
      expected_check_out_date: plus2,
    },
  });
  assert.equal(secondWalkinSameRoom.status, 409);

  // 8. Realizar check-out da hospedagem com reserva (Quarto A -> Disponível; reserva -> Concluída; ficha preservada)
  const checkout1 = await api<{ ok: boolean; invoice_id: number; room_status: string }>('/api/reception/checkout', {
    method: 'POST',
    body: {
      stay_id: checkin1.data.stay_id,
      payment_amount: 100000,
      payment_method: 'Multicaixa',
    },
  });
  assert.equal(checkout1.status, 200);
  assert.equal(checkout1.data.room_status, 'Disponível');
  createdInvoiceIds.push(checkout1.data.invoice_id);

  const roomAAfterCheckout = await db.get<{ status: string }>(`SELECT status FROM rooms WHERE id = $1`, [roomARes.data.id]);
  assert.equal(roomAAfterCheckout?.status, 'Disponível');
  const res1Completed = await db.get<{ status: string }>(`SELECT status FROM reservations WHERE id = $1`, [res1.data.id]);
  assert.equal(res1Completed?.status, 'Concluída');
  const card1Preserved = await db.get<{ key_returned: number; checkout_datetime: string }>(
    `SELECT key_returned, checkout_datetime FROM guest_registration_cards WHERE id = $1`,
    [checkin1.data.registration_card.id],
  );
  assert.equal(card1Preserved?.key_returned, 1);
  assert.ok(card1Preserved?.checkout_datetime.length > 0);

  // Check-out do Walk-in com ticket de manutenção aberto -> quarto deve ir para 'Em manutenção'
  const maintIns = await db.get<{ id: number }>(
    `INSERT INTO maintenance_tickets (room_id, area, title, description, priority, status, opened_at)
     VALUES ($1, 'Quarto Teste', 'Torneira', 'Reparação', 'Alta', 'Aberto', $2) RETURNING id`,
    [roomBRes.data.id, today],
  );
  createdMaintIds.push(Number(maintIns!.id));

  const checkout2 = await api<{ ok: boolean; invoice_id: number; room_status: string }>('/api/reception/checkout', {
    method: 'POST',
    body: {
      stay_id: walkin.data.stay_id,
      payment_amount: 150000,
      payment_method: 'Dinheiro',
    },
  });
  assert.equal(checkout2.status, 200);
  assert.equal(checkout2.data.room_status, 'Em manutenção');
  createdInvoiceIds.push(checkout2.data.invoice_id);

  // 9. Consultar histórico completo do hóspede 1 (deve conter 2 reservas, 1 estadia concluída, 1 ficha de registo, 1 pagamento)
  const details1 = await api<{
    guest: { id: number; guest_uid: string };
    reservations: Array<{ id: number }>;
    stays: Array<{ id: number; status: string }>;
    registration_cards: Array<{ id: number }>;
    payments: Array<{ id: number }>;
  }>(`/api/guests/${g1Res.data.id}/details`);
  assert.equal(details1.status, 200);
  assert.equal(details1.data.reservations.length, 2);
  assert.equal(details1.data.stays.length, 1);
  assert.equal(details1.data.stays[0].status, 'Concluída');
  assert.equal(details1.data.registration_cards.length, 1);
  assert.equal(details1.data.payments.length, 1);

  // Histórico do hóspede acompanhante g2 também inclui a reserva 1 (via reservation_guests), a estadia 1 (via stay_guests) e sua própria estadia walk-in
  const details2 = await api<{
    reservations: Array<{ id: number }>;
    stays: Array<{ id: number }>;
    registration_cards: Array<{ id: number }>;
  }>(`/api/guests/${g2Res.data.id}/details`);
  assert.equal(details2.status, 200);
  assert.equal(details2.data.reservations.length, 1);
  assert.equal(details2.data.stays.length, 2);
  assert.equal(details2.data.registration_cards.length, 2);

  // 10. Edição completa do perfil do utilizador autenticado e relação Recursos Humanos <-> Utilizadores
  const profileRes = await api<{ user: { full_name: string; phone: string; doc_number: string; nif: string; city: string; bio: string } }>(
    '/api/auth/profile',
    {
      method: 'PUT',
      body: {
        full_name: 'Tester Integração Atualizado',
        email: `tester.${uniqueSuffix}@aurelia.test`,
        phone: '+244 923 000 111',
        alt_phone: '+244 923 000 222',
        birth_date: '1990-05-15',
        gender: 'Masculino',
        nationality: 'Angolana',
        doc_type: 'BI',
        doc_number: `BI-${uniqueSuffix}`,
        nif: `NIF-${uniqueSuffix}`,
        address: 'Rua da Missão, 10',
        city: 'Luanda',
        department: 'Administração',
        job_title: 'Diretor de Testes',
        emergency_contact_name: 'Contacto Emergência',
        emergency_contact_phone: '+244 923 999 888',
        bio: 'Perfil completo validado em teste.',
        avatar_url: '',
      },
    },
  );
  assert.equal(profileRes.status, 200);
  assert.equal(profileRes.data.user.full_name, 'Tester Integração Atualizado');
  assert.equal(profileRes.data.user.phone, '+244 923 000 111');
  assert.equal(profileRes.data.user.doc_number, `BI-${uniqueSuffix}`);
  assert.equal(profileRes.data.user.bio, 'Perfil completo validado em teste.');

  const empRes = await api<{ id: number; employee_code: string }>('/api/employees', {
    method: 'POST',
    body: {
      full_name: `Colaborador RH ${uniqueSuffix}`,
      role_title: 'Rececionista Sénior',
      department: 'Receção',
      phone: '+244 924 100 200',
      email: `rh.${uniqueSuffix}@aurelia.test`,
      salary: 220000,
      shift: 'Manhã (06h-14h)',
    },
  });
  assert.equal(empRes.status, 201);
  createdEmployeeIds.push(empRes.data.id);

  const usersBeforeLink = await api<{
    users: Array<{ id: number }>;
    unlinkedEmployees: Array<{ id: number; full_name: string }>;
  }>('/api/users');
  assert.equal(usersBeforeLink.status, 200);
  assert.ok(usersBeforeLink.data.unlinkedEmployees.some((e) => e.id === empRes.data.id));

  const linkedUserRes = await api<{ id: number }>('/api/users', {
    method: 'POST',
    body: {
      employee_id: empRes.data.id,
      full_name: `Colaborador RH ${uniqueSuffix}`,
      email: `rh.${uniqueSuffix}@aurelia.test`,
      password: 'UserPass#2026',
      role: 'Rececionista',
      is_active: true,
    },
  });
  assert.equal(linkedUserRes.status, 201);
  createdUserIds.push(linkedUserRes.data.id);

  const usersAfterLink = await api<{
    users: Array<{ id: number; employee_id: number | null; employee_code: string | null; role: string }>;
    unlinkedEmployees: Array<{ id: number }>;
  }>('/api/users');
  assert.equal(usersAfterLink.status, 200);
  assert.equal(usersAfterLink.data.unlinkedEmployees.some((e) => e.id === empRes.data.id), false);
  const linkedRow = usersAfterLink.data.users.find((u) => u.id === linkedUserRes.data.id);
  assert.ok(linkedRow);
  assert.equal(linkedRow.employee_id, empRes.data.id);
  assert.equal(linkedRow.role, 'Rececionista');

  const empOverviewAfterLink = await api<{
    employees: Array<{ id: number; user_id: number | null; user_role: string | null }>;
  }>('/api/employees/overview');
  assert.equal(empOverviewAfterLink.status, 200);
  const empRow = empOverviewAfterLink.data.employees.find((e) => e.id === empRes.data.id);
  assert.ok(empRow);
  assert.equal(empRow.user_id, linkedUserRes.data.id);
  assert.equal(empRow.user_role, 'Rececionista');
});
