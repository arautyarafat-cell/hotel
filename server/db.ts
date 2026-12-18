import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import type { UserPermissions, UserRole } from '../src/types/hms.ts';

const { Pool, types } = pg;

// Ensure PostgreSQL BIGINT (COUNT/SUM) and NUMERIC return JS numbers rather than strings
types.setTypeParser(types.builtins.INT8, (val) => (val === null ? null : Number(val)));
types.setTypeParser(types.builtins.NUMERIC, (val) => (val === null ? null : Number(val)));

export interface DbExecutor {
  query<T extends pg.QueryResultRow = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<pg.QueryResult<T>>;
  get<T extends pg.QueryResultRow = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<T | undefined>;
  all<T extends pg.QueryResultRow = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<T[]>;
  run(sql: string, params?: unknown[]): Promise<{ rowCount: number; rows: Record<string, unknown>[] }>;
}

function resolveSslConfig(connectionString: string): boolean | { rejectUnauthorized: boolean } {
  const envSsl = process.env.DATABASE_SSL?.trim().toLowerCase();
  if (envSsl === 'false' || envSsl === '0' || envSsl === 'disable') {
    return false;
  }
  const rejectUnauthorized = process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true';
  if (envSsl === 'true' || envSsl === '1' || envSsl === 'require') {
    return { rejectUnauthorized };
  }
  if (/sslmode=(require|verify-ca|verify-full|no-verify)/i.test(connectionString) || /ssl=true/i.test(connectionString)) {
    return { rejectUnauthorized };
  }
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    if (!isLocal) {
      return { rejectUnauthorized };
    }
  } catch {
    // Ignore URL parse errors and let pg handle connectionString
  }
  return false;
}

let poolInstance: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (poolInstance) return poolInstance;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL não definida. Configure DATABASE_URL nas variáveis de ambiente ou no ficheiro .env antes de iniciar o servidor.',
    );
  }
  poolInstance = new Pool({
    connectionString,
    ssl: resolveSslConfig(connectionString),
    max: Number(process.env.DATABASE_POOL_MAX) || 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
  poolInstance.on('error', (err) => {
    console.error('[Aurelia HMS] Erro inesperado no pool PostgreSQL:', err);
  });
  return poolInstance;
}

function makeExecutor(target: pg.Pool | pg.PoolClient): DbExecutor {
  return {
    async query<T extends pg.QueryResultRow = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      return target.query<T>(sql, params);
    },
    async get<T extends pg.QueryResultRow = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      const result = await target.query<T>(sql, params);
      return result.rows[0];
    },
    async all<T extends pg.QueryResultRow = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      const result = await target.query<T>(sql, params);
      return result.rows;
    },
    async run(sql: string, params: unknown[] = []) {
      const result = await target.query<Record<string, unknown>>(sql, params);
      return { rowCount: result.rowCount ?? 0, rows: result.rows };
    },
  };
}

export const db: DbExecutor = {
  query(sql, params) {
    return makeExecutor(getPool()).query(sql, params);
  },
  get(sql, params) {
    return makeExecutor(getPool()).get(sql, params);
  },
  all(sql, params) {
    return makeExecutor(getPool()).all(sql, params);
  },
  run(sql, params) {
    return makeExecutor(getPool()).run(sql, params);
  },
};

export async function withTransaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  const onClientError = (err: Error) => {
    console.error('[Aurelia HMS] Erro na ligação PostgreSQL durante transação:', err);
  };
  client.on('error', onClientError);
  const executor = makeExecutor(client);
  try {
    await client.query('BEGIN');
    const result = await fn(executor);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors if connection was lost
    }
    throw err;
  } finally {
    client.off('error', onClientError);
    client.release();
  }
}

export async function closeDatabase(): Promise<void> {
  if (poolInstance) {
    const p = poolInstance;
    poolInstance = null;
    await p.end();
  }
}

export const ROLE_DEFAULT_PERMISSIONS: Record<UserRole, UserPermissions> = {
  Superadministrador: {
    view: true,
    create: true,
    edit: true,
    delete: true,
    reports: true,
    finance: true,
    users: true,
    settings: true,
  },
  Administrador: {
    view: true,
    create: true,
    edit: true,
    delete: true,
    reports: true,
    finance: true,
    users: true,
    settings: true,
  },
  Gerente: {
    view: true,
    create: true,
    edit: true,
    delete: true,
    reports: true,
    finance: true,
    users: false,
    settings: false,
  },
  Rececionista: {
    view: true,
    create: true,
    edit: true,
    delete: false,
    reports: false,
    finance: false,
    users: false,
    settings: false,
  },
  Contabilista: {
    view: true,
    create: true,
    edit: true,
    delete: false,
    reports: true,
    finance: true,
    users: false,
    settings: false,
  },
  Funcionário: {
    view: true,
    create: false,
    edit: false,
    delete: false,
    reports: false,
    finance: false,
    users: false,
    settings: false,
  },
  'Responsável de limpeza': {
    view: true,
    create: true,
    edit: true,
    delete: false,
    reports: false,
    finance: false,
    users: false,
    settings: false,
  },
  'Responsável de armazém': {
    view: true,
    create: true,
    edit: true,
    delete: false,
    reports: true,
    finance: false,
    users: false,
    settings: false,
  },
};

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function luandaToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Luanda',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function luandaDateOffset(days: number): string {
  const d = new Date(Date.now() + days * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Luanda',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export async function runMigrations(): Promise<{ applied: string[]; skipped: string[] }> {
  await db.run(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    );
  `);

  const migrationsDir = path.resolve(process.cwd(), 'migrations');
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Diretório de migrations não encontrado em: ${migrationsDir}`);
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const appliedRows = await db.all<{ version: string; checksum: string }>(
    `SELECT version, checksum FROM schema_migrations ORDER BY version ASC`,
  );
  const appliedMap = new Map(appliedRows.map((r) => [r.version, r.checksum]));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const file of files) {
    const fullPath = path.join(migrationsDir, file);
    const sql = fs.readFileSync(fullPath, 'utf8');
    const checksum = crypto.createHash('sha256').update(sql).digest('hex');

    const existingChecksum = appliedMap.get(file);
    if (existingChecksum) {
      if (existingChecksum !== checksum) {
        console.warn(`[Aurelia HMS] AVISO: checksum da migration "${file}" foi alterado após aplicação.`);
      }
      skipped.push(file);
      continue;
    }

    await withTransaction(async (tx) => {
      await tx.query(sql);
      await tx.run(`INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)`, [file, checksum]);
    });
    applied.push(file);
  }

  return { applied, skipped };
}

export async function initializeSchema(): Promise<void> {
  const { applied } = await runMigrations();
  if (applied.length > 0) {
    console.log(`[Aurelia HMS] Migrations aplicadas: ${applied.join(', ')}`);
  }
}

export async function logAudit(
  user: { id?: number | null; full_name: string; role: string },
  action: string,
  module: string,
  entityId: string | number | null,
  details: string,
): Promise<void> {
  await db.run(
    `INSERT INTO audit_logs (user_id, user_name, user_role, action, module, entity_id, details) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [user.id ?? null, user.full_name, user.role, action, module, entityId ? String(entityId) : null, details],
  );
}

export const BACKUP_TABLES = [
  'hotel_settings',
  'room_categories',
  'rooms',
  'guests',
  'reservations',
  'reservation_guests',
  'reservation_history',
  'reservation_notifications',
  'stays',
  'stay_guests',
  'room_charges',
  'invoices',
  'payments',
  'financial_transactions',
  'suppliers',
  'stock_items',
  'stock_movements',
  'employees',
  'employee_attendance',
  'employee_leaves',
  'housekeeping_tasks',
  'maintenance_tickets',
  'guest_registration_cards',
] as const;

export async function createBackupSnapshot(type: 'Automático' | 'Manual', createdBy: string) {
  const snapshot: Record<string, unknown[]> = {};
  for (const t of BACKUP_TABLES) {
    snapshot[t] = await db.all(`SELECT * FROM ${t} ORDER BY id ASC`);
  }
  const payload = JSON.stringify({ exported_at: new Date().toISOString(), version: 1, tables: snapshot });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `aurelia_hms_backup_${stamp}.json`;
  const sizeBytes = Buffer.byteLength(payload, 'utf8');
  const row = await db.get<{ id: number; created_at: string }>(
    `INSERT INTO backups (filename, type, size_bytes, data_json, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id, created_at`,
    [filename, type, sizeBytes, payload, createdBy],
  );
  return {
    id: Number(row!.id),
    filename,
    type,
    size_bytes: sizeBytes,
    created_by: createdBy,
    created_at: row!.created_at,
  };
}

export async function seedInitialHotelData(): Promise<void> {
  const settingsCount = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM hotel_settings`);
  if ((settingsCount?.c ?? 0) > 0) return;

  if (process.env.SEED_DEMO_DATA === 'false') {
    await db.run(
      `INSERT INTO hotel_settings (
        id, hotel_name, logo_url, address, phone, email, nif, currency, exchange_rates_json,
        language, timezone, tax_rate, invoice_prefix, receipt_prefix, note_prefix, next_doc_number,
        invoice_template, checkin_time, checkout_time, cancellation_policy, booking_rules, payment_methods_json, auto_backup_hours
      ) VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)`,
      [
        'Aurelia HMS',
        '',
        '',
        '',
        '',
        '',
        'AOA',
        JSON.stringify({ AOA: 1, USD: 0.00108, EUR: 0.00101 }),
        'pt-AO',
        'Africa/Luanda',
        14,
        'FT',
        'RC',
        'NP',
        1,
        'executive',
        '14:00',
        '12:00',
        '',
        '',
        JSON.stringify(['Dinheiro', 'Transferência Bancária', 'Multicaixa', 'Cartão de Débito', 'Cartão de Crédito']),
        24,
      ],
    );
    return;
  }

  const today = luandaToday();
  const yesterday = luandaDateOffset(-1);
  const twoDaysAgo = luandaDateOffset(-2);
  const fiveDaysAgo = luandaDateOffset(-5);
  const tomorrow = luandaDateOffset(1);
  const plus2 = luandaDateOffset(2);
  const plus3 = luandaDateOffset(3);
  const plus5 = luandaDateOffset(5);

  await withTransaction(async (tx) => {
    await tx.run(
      `INSERT INTO hotel_settings (
        id, hotel_name, logo_url, address, phone, email, nif, currency, exchange_rates_json,
        language, timezone, tax_rate, invoice_prefix, receipt_prefix, note_prefix, next_doc_number,
        invoice_template, checkin_time, checkout_time, cancellation_policy, booking_rules, payment_methods_json, auto_backup_hours,
        hotel_tagline, hotel_description, whatsapp, city, country, hotel_photos_json, hotel_services_json
      ) VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29)`,
      [
        'Hotel Atlântico Luanda',
        '/src/assets/images/hotel_hero_lobby_1797092823132.jpg',
        'Av. 4 de Fevereiro, Marginal de Luanda, Edifício Atlântico, Luanda, Angola',
        '+244 222 041 800',
        'reservas@hotelatlanticoluanda.ao',
        '5410008912',
        'AOA',
        JSON.stringify({ AOA: 1, USD: 0.00108, EUR: 0.00101 }),
        'pt-AO',
        'Africa/Luanda',
        14,
        'FT',
        'RC',
        'NP',
        7,
        'executive',
        '14:00',
        '12:00',
        'Cancelamento gratuito até 48 horas antes da data de check-in. Cancelamentos tardios ou no-show implicam cobrança da primeira noite.',
        'Check-in a partir das 14h00 mediante apresentação de BI ou Passaporte válido. Crianças até 6 anos grátis no quarto dos pais.',
        JSON.stringify([
          'Dinheiro',
          'Transferência Bancária',
          'Multicaixa',
          'Cartão de Débito',
          'Cartão de Crédito',
          'Pagamento Digital',
          'Outros',
        ]),
        24,
        'Hospitalidade de Excelência à Beira da Baía',
        'Localizado numa posição privilegiada com vista panorâmica sobre a baía, o Hotel Atlântico Luanda combina arquitetura contemporânea, serviço personalizado 24 horas e conforto superior para estadias executivas e de lazer.',
        '+244 222 041 800',
        'Luanda',
        'Angola',
        JSON.stringify([
          { title: 'Fachada & Entrada Principal', url: '/src/assets/images/hotel_hero_exterior.jpg' },
          { title: 'Átrio & Receção 24h', url: '/src/assets/images/hotel_hero_lobby_1797092823132.jpg' },
          { title: 'Suites Panorâmicas', url: '/src/assets/images/room_suite_1797092826477.jpg' },
          { title: 'Alojamento Deluxe', url: '/src/assets/images/room_deluxe_1797092826741.jpg' },
        ]),
        JSON.stringify([
          { name: 'Pequeno-Almoço Buffet', description: 'Servido diariamente no restaurante principal com produtos frescos locais e internacionais.', included: true },
          { name: 'Wi-Fi Fibra de Alta Velocidade', description: 'Cobertura integral em todos os quartos, áreas comuns e salas de reunião.', included: true },
          { name: 'Receção & Concierge 24h', description: 'Equipa multilingue disponível a qualquer hora para apoio durante a sua estadia.', included: true },
          { name: 'Transfer Aeroporto', description: 'Serviço privativo de recolha e entrega no Aeroporto Internacional mediante agendamento.', included: false },
          { name: 'Restaurante & Lounge Bar', description: 'Gastronomia angolana e internacional com carta de vinhos selecionada.', included: false },
          { name: 'Lavandaria & Engomadoria Express', description: 'Recolha e entrega no próprio dia para maior comodidade executiva.', included: false },
        ]),
      ],
    );

    const categories = [
      ['Standard', 'Quarto confortável com cama de casal ou duas individuais, secretária e Wi-Fi fibra.', 65000, 2, 1, '["Wi-Fi Fibra","Ar Condicionado","TV 4K","Cofre","Minibar"]', '/src/assets/images/room_standard_1797092823439.jpg'],
      ['Deluxe Vista Baía', 'Quarto amplo com vista panorâmica para a Baía de Luanda e varanda privativa.', 98000, 3, 1, '["Vista Mar","Varanda","Máquina Expresso","Wi-Fi Fibra","Ar Condicionado","TV 55\\""]', '/src/assets/images/room_deluxe_1797092826741.jpg'],
      ['Executiva', 'Projetado para executivos com área de trabalho dedicada e acesso ao Lounge.', 135000, 2, 1, '["Acesso Lounge","Sala de Reuniões","Engomadoria Express","Vista Cidade","Minibar Premium"]', '/src/assets/images/room_deluxe_1797092826741.jpg'],
      ['Suite Presidencial', 'Suite de alto padrão com sala de estar independente, sala de jantar e terraço.', 260000, 4, 2, '["Sala Privativa","Terraço Panorâmico","Mordomo 24h","Jacuzzi","Transfer Aeroporto"]', '/src/assets/images/room_suite_1797092826477.jpg'],
    ];

    for (const c of categories) {
      await tx.run(
        `INSERT INTO room_categories (name, description, base_price, max_capacity, default_beds, amenities_json, image_url) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        c,
      );
    }

    const roomsData = [
      ['101', 1, 1, 'Ala Marginal', 2, 1, 65000, 'Ocupado', '["Cama Queen","Vista Jardim","Silencioso"]', '/src/assets/images/room_standard_1797092823439.jpg'],
      ['102', 1, 1, 'Ala Marginal', 2, 2, 65000, 'Disponível', '["2 Camas Individuais","Vista Pátio"]', '/src/assets/images/room_standard_1797092823439.jpg'],
      ['103', 1, 1, 'Ala Marginal', 2, 1, 65000, 'Em limpeza', '["Cama Queen","Piso Térreo Acessível"]', '/src/assets/images/room_standard_1797092823439.jpg'],
      ['104', 1, 1, 'Ala Sul', 2, 1, 65000, 'Reservado', '["Cama Queen","Varanda Francesa"]', '/src/assets/images/room_standard_1797092823439.jpg'],
      ['201', 2, 2, 'Ala Baía', 3, 1, 98000, 'Ocupado', '["Cama King","Varanda Baía","Banheira"]', '/src/assets/images/room_deluxe_1797092826741.jpg'],
      ['202', 2, 2, 'Ala Baía', 3, 2, 98000, 'Disponível', '["2 Camas Twin","Varanda Baía"]', '/src/assets/images/room_deluxe_1797092826741.jpg'],
      ['203', 2, 2, 'Ala Baía', 2, 1, 98000, 'Em manutenção', '["Cama King","Smart TV 55\\""]', '/src/assets/images/room_deluxe_1797092826741.jpg'],
      ['204', 2, 2, 'Ala Sul', 2, 1, 98000, 'Reservado', '["Cama King","Secretária Executiva"]', '/src/assets/images/room_deluxe_1797092826741.jpg'],
      ['301', 3, 3, 'Ala Executiva', 2, 1, 135000, 'Ocupado', '["Cama King","Acesso Lounge","Vista Marginal"]', '/src/assets/images/room_deluxe_1797092826741.jpg'],
      ['302', 3, 3, 'Ala Executiva', 2, 1, 135000, 'Disponível', '["Cama King","Acesso Lounge"]', '/src/assets/images/room_deluxe_1797092826741.jpg'],
      ['401', 4, 4, 'Cobertura', 4, 2, 260000, 'Ocupado', '["Suite Completa","Terraço","Mordomo 24h"]', '/src/assets/images/room_suite_1797092826477.jpg'],
      ['402', 4, 4, 'Cobertura', 4, 2, 260000, 'Disponível', '["Suite Completa","Jacuzzi","Vista 270º"]', '/src/assets/images/room_suite_1797092826477.jpg'],
    ];

    for (const r of roomsData) {
      await tx.run(
        `INSERT INTO rooms (number, category_id, floor, location_wing, capacity, beds, price_per_night, status, features_json, photo_url) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        r,
      );
    }

    const mmdd = today.slice(4);
    const guestsData = [
      ['Mateus Domingos Neto', 'Masculino', `1984${mmdd}`, 'Angolana', 'BI', '004829102LA041', '+244 923 410 220', '+244 923 410 220', 'mateus.neto@sonangol-ep.ao', 'Talatona, Condomínio Mirantes', 'Angola', 'Luanda', 'Andar alto, travesseiro hipoalergénico', 'Cliente corporativo VIP', 1],
      ['Catarina Fernandes Silva', 'Feminino', '1990-05-19', 'Portuguesa', 'Passaporte', 'PT9921840', '+351 912 884 310', '+351 912 884 310', 'catarina.silva@lusogest.pt', 'Av. da Liberdade, 210', 'Portugal', 'Lisboa', 'Quarto silencioso, pequeno-almoço sem glúten', 'Estadia trimestral frequente', 1],
      ['João Paulo Kiala', 'Masculino', '1979-11-04', 'Angolana', 'BI', '001928374LA012', '+244 924 118 900', '+244 924 118 900', 'jpkiala@bna-consult.ao', 'Maianga, Rua Amílcar Cabral', 'Angola', 'Luanda', 'Transfer aeroporto', '', 0],
      ['Helena dos Santos Baptista', 'Feminino', '1988-03-22', 'Angolana', 'BI', '007723109BG033', '+244 931 552 810', '+244 931 552 810', 'helena.baptista@benguelalog.ao', 'Praia Morena', 'Angola', 'Benguela', 'Vista baía', '', 0],
      ['David Alistair Vance', 'Masculino', '1975-08-14', 'Britânica', 'Passaporte', 'UK55102938', '+44 7700 900412', '+44 7700 900412', 'd.vance@atlanticenergy.co.uk', '14 Kensington High St', 'Reino Unido', 'Londres', 'Check-in tardio, faturas empresariais', 'Conta corporativa aprovada', 1],
    ];

    for (const g of guestsData) {
      await tx.run(
        `INSERT INTO guests (full_name, gender, birth_date, nationality, doc_type, doc_number, phone, whatsapp, email, address, country, city, preferences, notes, is_vip) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        g,
      );
    }

    const reservationsData = [
      ['RES-2026-0001', 1, 11, 'Presencial', twoDaysAgo, plus2, `${twoDaysAgo}T14:20:00`, null, 2, 0, '["Carla Neto"]', 'Em hospedagem', 260000, 40000, 500000, 1000000, 'Suite Presidencial - Conferência Energia'],
      ['RES-2026-0002', 2, 9, 'Online', yesterday, today, `${yesterday}T15:10:00`, null, 1, 0, '[]', 'Em hospedagem', 135000, 0, 135000, 135000, 'Check-out previsto hoje às 12h'],
      ['RES-2026-0003', 3, 5, 'Telefone', yesterday, plus3, `${yesterday}T16:00:00`, null, 2, 1, '["Ana Kiala"]', 'Em hospedagem', 98000, 0, 196000, 392000, 'Família com berço adicional'],
      ['RES-2026-0004', 4, 1, 'Presencial', twoDaysAgo, today, `${twoDaysAgo}T13:45:00`, null, 1, 0, '[]', 'Em hospedagem', 65000, 0, 65000, 130000, 'Check-out previsto hoje'],
      ['RES-2026-0005', 5, 4, 'Online', today, plus3, null, null, 1, 0, '[]', 'Confirmada', 65000, 0, 0, 195000, 'Chegada prevista hoje às 18h30'],
      ['RES-2026-0006', 1, 8, 'Telefone', tomorrow, plus5, null, null, 2, 0, '[]', 'Confirmada', 98000, 10000, 98000, 382000, 'Reserva corporativa comitiva'],
      ['RES-2026-0007', 3, 3, 'Online', fiveDaysAgo, yesterday, `${fiveDaysAgo}T14:00:00`, `${yesterday}T11:30:00`, 1, 0, '[]', 'Concluída', 65000, 0, 260000, 260000, 'Estadia concluída sem ocorrências'],
      ['RES-2026-0008', 4, 2, 'Online', plus2, plus5, null, null, 1, 0, '[]', 'Cancelada', 65000, 0, 0, 195000, 'Cancelada pelo hóspede com antecedência'],
    ];

    for (const resv of reservationsData) {
      const ins = await tx.get<{ id: number }>(
        `INSERT INTO reservations (code, guest_id, room_id, channel, check_in_date, check_out_date, actual_check_in, actual_check_out, adults, children, companions_json, status, nightly_rate, discount_amount, deposit_paid, total_room_amount, notes, confirmation_sent_at, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19) RETURNING id`,
        [...resv, resv[11] !== 'Cancelada' ? twoDaysAgo : null, 'Sistema'],
      );
      const rId = Number(ins!.id);
      await tx.run(
        `INSERT INTO reservation_guests (reservation_id, guest_id, is_primary, role) VALUES ($1, $2, TRUE, 'Responsável Principal') ON CONFLICT DO NOTHING`,
        [rId, resv[1]],
      );
      if (resv[11] === 'Em hospedagem' || resv[11] === 'Concluída') {
        const seqRow = await tx.get<{ next_id: number }>(`SELECT nextval('stay_code_seq') as next_id`);
        const stayCode = `EST-${today.slice(0, 4)}-${String(Number(seqRow?.next_id ?? 1)).padStart(4, '0')}`;
        const stayIns = await tx.get<{ id: number }>(
          `INSERT INTO stays (stay_code, reservation_id, primary_guest_id, room_id, status, check_in_at, expected_check_out_date, check_out_at, adults, children, nightly_rate, discount_amount, deposit_paid, total_room_amount, notes, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'Sistema') RETURNING id`,
          [
            stayCode,
            rId,
            resv[1],
            resv[2],
            resv[11] === 'Em hospedagem' ? 'Ativa' : 'Concluída',
            resv[6] || `${resv[4]}T14:00:00Z`,
            resv[5],
            resv[7],
            resv[8],
            resv[9],
            resv[12],
            resv[13],
            resv[14],
            resv[15],
            resv[16],
          ],
        );
        await tx.run(
          `INSERT INTO stay_guests (stay_id, guest_id, is_primary, role) VALUES ($1, $2, TRUE, 'Responsável Principal') ON CONFLICT DO NOTHING`,
          [Number(stayIns!.id), resv[1]],
        );
      }
    }

    await tx.run(
      `INSERT INTO room_charges (reservation_id, room_id, source, description, quantity, unit_price, total_amount, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [1, 11, 'Restaurante', 'Jantar Executivo de Lagosta Grelhada (2 pessoas)', 2, 24500, 49000, 'Restaurante'],
    );
    await tx.run(
      `INSERT INTO room_charges (reservation_id, room_id, source, description, quantity, unit_price, total_amount, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [1, 11, 'Lavandaria', 'Engomadoria Express Fato Completo', 2, 7500, 15000, 'Limpeza'],
    );
    await tx.run(
      `INSERT INTO room_charges (reservation_id, room_id, source, description, quantity, unit_price, total_amount, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [2, 9, 'Bar', 'Espresso Duplo & Água das Pedras', 2, 4500, 9000, 'Bar'],
    );

    await tx.run(
      `INSERT INTO suppliers (name, nif, phone, email, address, category) VALUES ($1, $2, $3, $4, $5, $6)`,
      ['AngoDistribuição Alimentar Lda', '5402918271', '+244 923 800 111', 'comercial@angodist.ao', 'Viana, Polo Industrial', 'Alimentos & Bebidas'],
    );
    await tx.run(
      `INSERT INTO suppliers (name, nif, phone, email, address, category) VALUES ($1, $2, $3, $4, $5, $6)`,
      ['Higiene & Hotelaria Angola', '5409912340', '+244 924 610 440', 'vendas@hha.ao', 'Luanda Sul', 'Limpeza & Amenidades'],
    );

    const stockSeed = [
      ['Água Mineral Pura 500ml', 'BEB-001', 'Bebidas', 'un', 140, 48, 350, plus5, 1, 'Bar Central'],
      ['Café Expresso Torrado 1kg', 'ALM-002', 'Alimentos', 'kg', 12, 8, 14500, '2027-06-30', 1, 'Cozinha Principal'],
      ['Vinho Tinto Reserva Douro 750ml', 'BEB-003', 'Bebidas', 'un', 18, 10, 18500, '2028-12-31', 1, 'Garrafeira'],
      ['Kit Amenidades Banho Luxo', 'AMN-004', 'Amenidades', 'pack', 18, 30, 2200, null, 2, 'Governança Piso 1'],
      ['Detergente Multiusos Industrial 5L', 'LMP-005', 'Limpeza', 'L', 4, 10, 6800, null, 2, 'Armazém Limpeza'],
      ['Lâmpada LED 12W E27 Quente', 'MNT-006', 'Manutenção', 'un', 22, 10, 1800, null, 2, 'Oficina Manutenção'],
    ];

    for (const s of stockSeed) {
      await tx.run(
        `INSERT INTO stock_items (name, sku, category, unit, quantity, min_stock, unit_cost, expiry_date, supplier_id, location) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        s,
      );
    }

    await tx.run(
      `INSERT INTO stock_movements (item_id, type, quantity, reason, unit_cost, supplier_id, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [1, 'Entrada', 140, 'Reposição semanal de bar', 350, 1, 'Armazém'],
    );

    const employeesSeed = [
      ['EMP-001', 'António Manuel Sebastião', '1988-05-14', 'Masculino', 'Casado(a)', 'Angolana', 'BI', '005481920LA041', '2021-04-10', '2031-04-09', '005481920LA041', 'INSS-AO-884101', 'Chefe de Receção', 'Receção', '+244 923 111 201', 'antonio.sebastiao@hotelatlanticoluanda.ao', 'Rua da Missão, nº 44, Ingombota', 'Luanda', 'Maria Sebastião (Cônjuge)', '+244 923 550 112', 'Tempo Indeterminado', 420000, 45000, 'Manhã (06h-14h)', 'Seg - Sáb', '2022-03-01', 'Ativo', 'BAI', 'António Manuel Sebastião', '41209931001', 'AO06 0040 0000 4120 9931 0017 4', 'Transferência Bancária'],
      ['EMP-002', 'Beatriz Zola Pedro', '1985-11-22', 'Feminino', 'Casado(a)', 'Angolana', 'BI', '003918274LA038', '2020-08-18', '2030-08-17', '003918274LA038', 'INSS-AO-884102', 'Governanta Executiva', 'Limpeza', '+244 923 111 202', 'beatriz.pedro@hotelatlanticoluanda.ao', 'Bairro Azul, Rua B, casa 19', 'Luanda', 'João Zola (Irmão)', '+244 924 220 310', 'Tempo Indeterminado', 360000, 35000, 'Manhã (06h-14h)', 'Seg - Sáb', '2021-07-15', 'Ativo', 'BFA', 'Beatriz Zola Pedro', '11982044002', 'AO06 0006 0000 1198 2044 0023 1', 'Transferência Bancária'],
      ['EMP-003', 'Carlos Alberto Ngola', '1990-02-09', 'Masculino', 'Solteiro(a)', 'Angolana', 'BI', '006120943LA045', '2022-01-11', '2032-01-10', '006120943LA045', 'INSS-AO-884103', 'Técnico de Manutenção', 'Manutenção', '+244 923 111 203', 'carlos.ngola@hotelatlanticoluanda.ao', 'Talatona, Condomínio Girassol, Bloco 2', 'Luanda', 'Ana Ngola (Mãe)', '+244 912 330 811', 'Tempo Indeterminado', 310000, 30000, 'Administrativo (08h-17h)', 'Seg - Sex', '2023-01-10', 'Ativo', 'Banco Atlântico', 'Carlos Alberto Ngola', '77801233003', 'AO06 0055 0000 7780 1233 0031 8', 'Transferência Bancária'],
      ['EMP-004', 'Teresa Cassinda Lopes', '1991-07-30', 'Feminino', 'Solteiro(a)', 'Angolana', 'BI', '007445129LA049', '2022-06-05', '2032-06-04', '007445129LA049', 'INSS-AO-884104', 'Chefe de Sala & Bar', 'Restaurante', '+244 923 111 204', 'teresa.lopes@hotelatlanticoluanda.ao', 'Alvalade, Rua Comandante Gika, nº 12', 'Luanda', 'Manuel Lopes (Pai)', '+244 923 891 402', 'Tempo Indeterminado', 380000, 40000, 'Tarde (14h-22h)', 'Ter - Dom', '2022-09-01', 'Ativo', 'BIC', 'Teresa Cassinda Lopes', '33019488004', 'AO06 0051 0000 3301 9488 0045 2', 'Transferência Bancária'],
      ['EMP-005', 'Filipe Ndala Muhongo', '1996-09-18', 'Masculino', 'Solteiro(a)', 'Angolana', 'BI', '008991234LA052', '2023-10-12', '2033-10-11', '008991234LA052', 'INSS-AO-884105', 'Camareira / Limpeza', 'Limpeza', '+244 923 111 205', 'filipe.muhongo@hotelatlanticoluanda.ao', 'Samba, Rua Direita, casa 88', 'Luanda', 'Helena Muhongo (Irmã)', '+244 931 440 218', 'Termo Certo', 185000, 20000, 'Manhã (06h-14h)', 'Seg - Sáb', '2024-02-01', 'Ativo', 'Standard Bank Angola', 'Filipe Ndala Muhongo', '55100988005', 'AO06 0060 0000 5510 0988 0059 1', 'Transferência Bancária'],
      ['EMP-006', 'Sílvia Mateus Chissingui', '1984-03-27', 'Feminino', 'Casado(a)', 'Angolana', 'BI', '002849102LA031', '2020-02-20', '2030-02-19', '002849102LA031', 'INSS-AO-884106', 'Contabilista Sénior', 'Contabilidade', '+244 923 111 206', 'silvia.chissingui@hotelatlanticoluanda.ao', 'Miramar, Rua Kwame Nkrumah, nº 71', 'Luanda', 'Pedro Chissingui (Cônjuge)', '+244 923 712 904', 'Tempo Indeterminado', 580000, 65000, 'Administrativo (08h-17h)', 'Seg - Sex', '2020-11-01', 'Ativo', 'BAI', 'Sílvia Mateus Chissingui', '41208840006', 'AO06 0040 0000 4120 8840 0061 9', 'Transferência Bancária'],
    ];

    for (const emp of employeesSeed) {
      await tx.run(
        `INSERT INTO employees (
          employee_code, full_name, birth_date, gender, marital_status, nationality,
          doc_type, doc_number, doc_issue_date, doc_expiry_date, nif, inss_number,
          role_title, department, phone, email, address, city,
          emergency_contact_name, emergency_contact_phone, contract_type,
          salary, allowances, shift, schedule_days, hire_date, status,
          bank_name, bank_account_holder, bank_account_number, iban, payment_preference
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32)`,
        emp,
      );
    }

    for (let eid = 1; eid <= 6; eid++) {
      await tx.run(
        `INSERT INTO employee_attendance (employee_id, date, status, check_in_time, check_out_time, notes) VALUES ($1, $2, $3, $4, $5, $6)`,
        [eid, today, eid === 5 ? 'Atraso' : 'Presente', eid === 5 ? '06:22' : '07:55', '', ''],
      );
    }

    await tx.run(
      `INSERT INTO housekeeping_tasks (room_id, assigned_employee_id, task_type, status, priority, scheduled_date, notes) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [3, 5, 'Limpeza Check-out', 'Em Limpeza', 'Urgente', today, 'Hóspede fez check-out; preparar para nova entrada.'],
    );
    await tx.run(
      `INSERT INTO housekeeping_tasks (room_id, assigned_employee_id, task_type, status, priority, scheduled_date, notes) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [9, 2, 'Limpeza Diária', 'Pendente', 'Normal', today, 'Check-out previsto às 12h00.'],
    );

    await tx.run(
      `INSERT INTO maintenance_tickets (room_id, area, title, description, priority, assigned_employee_id, status, cost, opened_at, notes) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [7, 'Quarto 203', 'Substituição de compressor AC Split', 'Unidade exterior com ruído elevado e baixa refrigeração.', 'Alta', 3, 'Em Progresso', 85000, yesterday, 'Peça em instalação pela equipa técnica.'],
    );

    await tx.run(
      `INSERT INTO invoices (doc_number, doc_type, reservation_id, guest_id, issue_date, due_date, subtotal, discount_amount, tax_rate, tax_amount, total_amount, paid_amount, status, items_json, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [
        'FT 2026/0001',
        'Fatura',
        7,
        3,
        yesterday,
        yesterday,
        260000,
        0,
        14,
        36400,
        296400,
        296400,
        'Pago',
        JSON.stringify([{ description: 'Hospedagem Quarto 103 (4 noites)', quantity: 4, unit_price: 65000, total: 260000 }]),
        'Liquidado no check-out via Multicaixa',
        'Receção',
      ],
    );
    await tx.run(
      `INSERT INTO payments (invoice_id, reservation_id, guest_id, amount, method, reference, payment_date, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [1, 7, 3, 296400, 'Multicaixa', 'MCX-884102', yesterday, 'Liquidação integral', 'Receção'],
    );

    await tx.run(
      `INSERT INTO invoices (doc_number, doc_type, reservation_id, guest_id, issue_date, due_date, subtotal, discount_amount, tax_rate, tax_amount, total_amount, paid_amount, status, items_json, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [
        'FT 2026/0002',
        'Fatura',
        1,
        1,
        twoDaysAgo,
        plus2,
        1000000,
        40000,
        14,
        134400,
        1094400,
        500000,
        'Parcial',
        JSON.stringify([{ description: 'Suite Presidencial 401 (4 noites)', quantity: 4, unit_price: 260000, total: 1040000 }]),
        'Sinal de 500.000 AOA recebido; restante no check-out',
        'Receção',
      ],
    );
    await tx.run(
      `INSERT INTO payments (invoice_id, reservation_id, guest_id, amount, method, reference, payment_date, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [2, 1, 1, 500000, 'Transferência Bancária', 'BAI-992104', twoDaysAgo, 'Sinal corporativo', 'Receção'],
    );

    const monthOffsets = [-5, -4, -3, -2, -1, 0];
    const baseRevs = [6800000, 7450000, 8120000, 7900000, 9200000, 4850000];
    const baseExps = [3200000, 3350000, 3580000, 3490000, 3920000, 2150000];

    for (let idx = 0; idx < monthOffsets.length; idx++) {
      const mOff = monthOffsets[idx];
      const refDate = new Date();
      refDate.setMonth(refDate.getMonth() + mOff);
      const dStr = refDate.toISOString().slice(0, 7) + '-15';
      await tx.run(
        `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        ['Receita', 'Hospedagem', `Faturação consolidada de hospedagem (${dStr.slice(0, 7)})`, Math.round(baseRevs[idx] * 0.72), dStr, dStr, 'Pago', 'Multicaixa', 'Sistema'],
      );
      await tx.run(
        `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        ['Receita', 'Restaurante', `Receitas de Restaurante & Bar (${dStr.slice(0, 7)})`, Math.round(baseRevs[idx] * 0.28), dStr, dStr, 'Pago', 'Dinheiro', 'Sistema'],
      );
      await tx.run(
        `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        ['Despesa', 'Salários', `Folha salarial equipa (${dStr.slice(0, 7)})`, Math.round(baseExps[idx] * 0.6), dStr, dStr, 'Pago', 'Transferência Bancária', 'Sistema'],
      );
      await tx.run(
        `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        ['Despesa', 'Energia', `ENDE & Abastecimento Água (${dStr.slice(0, 7)})`, Math.round(baseExps[idx] * 0.4), dStr, dStr, 'Pago', 'Transferência Bancária', 'Sistema'],
      );
    }

    await tx.run(
      `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      ['Receita', 'Hospedagem', 'Liquidação check-out Quarto 103 (RES-2026-0007)', 296400, today, today, 'Pago', 'Multicaixa', 'Receção'],
    );
    await tx.run(
      `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      ['Despesa', 'Fornecedores', 'Fatura AngoDistribuição Alimentar #442', 345000, yesterday, null, 'Atrasado', 'Transferência Bancária', 'Contabilidade'],
    );
    await tx.run(
      `INSERT INTO financial_transactions (type, category, description, amount, due_date, paid_date, status, payment_method, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      ['Despesa', 'Internet', 'Fatura Link Fibra Empresarial', 95000, plus2, null, 'Pendente', 'Transferência Bancária', 'Contabilidade'],
    );

    await tx.run(
      `SELECT setval('reservation_code_seq', GREATEST(1, COALESCE((SELECT MAX(id) FROM reservations), 0)), true)`,
    );
  });
}
