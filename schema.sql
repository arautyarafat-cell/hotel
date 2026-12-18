-- =============================================================================
-- Aurelia HMS — PostgreSQL Schema (Compatible with PostgreSQL 14 - 18+)
-- Vendor-agnostic DDL: works on local PostgreSQL, VPS, Docker, Railway,
-- Neon, Supabase, AWS RDS, or any standard PostgreSQL server.
-- =============================================================================

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  checksum TEXT NOT NULL,
  applied_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS hotel_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  hotel_name TEXT NOT NULL,
  logo_url TEXT DEFAULT '',
  address TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  nif TEXT DEFAULT '5410008912',
  currency TEXT NOT NULL DEFAULT 'AOA',
  exchange_rates_json TEXT NOT NULL DEFAULT '{"AOA":1,"USD":0.00108,"EUR":0.00101}',
  language TEXT NOT NULL DEFAULT 'pt-AO',
  timezone TEXT NOT NULL DEFAULT 'Africa/Luanda',
  tax_rate DOUBLE PRECISION NOT NULL DEFAULT 14,
  invoice_prefix TEXT NOT NULL DEFAULT 'FT',
  receipt_prefix TEXT NOT NULL DEFAULT 'RC',
  note_prefix TEXT NOT NULL DEFAULT 'NP',
  next_doc_number INTEGER NOT NULL DEFAULT 1,
  invoice_template TEXT NOT NULL DEFAULT 'executive',
  checkin_time TEXT NOT NULL DEFAULT '14:00',
  checkout_time TEXT NOT NULL DEFAULT '12:00',
  cancellation_policy TEXT NOT NULL DEFAULT '',
  booking_rules TEXT NOT NULL DEFAULT '',
  payment_methods_json TEXT NOT NULL DEFAULT '[]',
  auto_backup_hours INTEGER NOT NULL DEFAULT 24,
  hotel_tagline TEXT NOT NULL DEFAULT '',
  hotel_description TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT 'Luanda',
  country TEXT NOT NULL DEFAULT 'Angola',
  hotel_photos_json TEXT NOT NULL DEFAULT '[]',
  hotel_services_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  employee_id INTEGER,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL,
  permissions_json TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  token_version INTEGER NOT NULL DEFAULT 1,
  avatar_url TEXT DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  alt_phone TEXT NOT NULL DEFAULT '',
  birth_date TEXT NOT NULL DEFAULT '',
  gender TEXT NOT NULL DEFAULT '',
  nationality TEXT NOT NULL DEFAULT 'Angolana',
  doc_type TEXT NOT NULL DEFAULT 'BI',
  doc_number TEXT NOT NULL DEFAULT '',
  nif TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT 'Luanda',
  department TEXT NOT NULL DEFAULT '',
  job_title TEXT NOT NULL DEFAULT '',
  emergency_contact_name TEXT NOT NULL DEFAULT '',
  emergency_contact_phone TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  last_login TEXT,
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  updated_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS password_resets (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER,
  user_name TEXT NOT NULL,
  user_role TEXT NOT NULL,
  action TEXT NOT NULL,
  module TEXT NOT NULL,
  entity_id TEXT,
  details TEXT NOT NULL,
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS room_categories (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  base_price DOUBLE PRECISION NOT NULL,
  max_capacity INTEGER NOT NULL DEFAULT 2,
  default_beds INTEGER NOT NULL DEFAULT 1,
  amenities_json TEXT NOT NULL DEFAULT '[]',
  image_url TEXT NOT NULL DEFAULT '',
  area_sqm DOUBLE PRECISION NOT NULL DEFAULT 28,
  bed_type TEXT NOT NULL DEFAULT 'Cama Queen',
  included_services_json TEXT NOT NULL DEFAULT '[]',
  gallery_json TEXT NOT NULL DEFAULT '[]',
  conditions TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS rooms (
  id SERIAL PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  category_id INTEGER NOT NULL REFERENCES room_categories(id),
  floor INTEGER NOT NULL DEFAULT 1,
  location_wing TEXT NOT NULL DEFAULT 'Ala Atlântico',
  capacity INTEGER NOT NULL DEFAULT 2,
  beds INTEGER NOT NULL DEFAULT 1,
  price_per_night DOUBLE PRECISION NOT NULL,
  status TEXT NOT NULL DEFAULT 'Disponível',
  features_json TEXT NOT NULL DEFAULT '[]',
  photo_url TEXT NOT NULL DEFAULT '',
  area_sqm DOUBLE PRECISION,
  bed_type TEXT NOT NULL DEFAULT '',
  public_description TEXT NOT NULL DEFAULT '',
  gallery_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT DEFAULT '',
  updated_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE SEQUENCE IF NOT EXISTS guest_uid_seq;
CREATE SEQUENCE IF NOT EXISTS reservation_code_seq;
CREATE SEQUENCE IF NOT EXISTS reg_card_code_seq;
CREATE SEQUENCE IF NOT EXISTS stay_code_seq;

CREATE TABLE IF NOT EXISTS guests (
  id SERIAL PRIMARY KEY,
  guest_uid TEXT NOT NULL UNIQUE DEFAULT ('HSP-' || lpad(nextval('guest_uid_seq')::text, 5, '0')),
  full_name TEXT NOT NULL,
  photo_url TEXT DEFAULT '',
  gender TEXT DEFAULT '',
  birth_date TEXT DEFAULT '',
  nationality TEXT DEFAULT 'Angolana',
  doc_type TEXT NOT NULL DEFAULT 'BI',
  doc_number TEXT NOT NULL,
  phone TEXT NOT NULL,
  whatsapp TEXT DEFAULT '',
  email TEXT DEFAULT '',
  address TEXT DEFAULT '',
  country TEXT DEFAULT 'Angola',
  city TEXT DEFAULT 'Luanda',
  preferences TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  is_vip INTEGER NOT NULL DEFAULT 0,
  registration_source TEXT NOT NULL DEFAULT 'Presencial',
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS reservations (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  guest_id INTEGER REFERENCES guests(id),
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  channel TEXT NOT NULL DEFAULT 'Presencial',
  booking_source TEXT NOT NULL DEFAULT 'Painel Administrativo',
  booking_group_code TEXT NOT NULL DEFAULT '',
  rooms_requested INTEGER NOT NULL DEFAULT 1,
  idempotency_key TEXT,
  check_in_date TEXT NOT NULL,
  check_out_date TEXT NOT NULL,
  actual_check_in TEXT,
  actual_check_out TEXT,
  adults INTEGER NOT NULL DEFAULT 1,
  children INTEGER NOT NULL DEFAULT 0,
  companions_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'Confirmada' CHECK (status IN ('Pendente', 'Confirmada', 'Recusada', 'Cancelada', 'No-show', 'Em hospedagem', 'Concluída')),
  nightly_rate DOUBLE PRECISION NOT NULL,
  discount_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  deposit_paid DOUBLE PRECISION NOT NULL DEFAULT 0,
  total_room_amount DOUBLE PRECISION NOT NULL,
  notes TEXT DEFAULT '',
  online_guest_name TEXT NOT NULL DEFAULT '',
  online_guest_nationality TEXT NOT NULL DEFAULT '',
  online_guest_doc_type TEXT NOT NULL DEFAULT '',
  online_guest_doc_number TEXT NOT NULL DEFAULT '',
  online_guest_phone TEXT NOT NULL DEFAULT '',
  online_guest_email TEXT NOT NULL DEFAULT '',
  online_guest_address TEXT NOT NULL DEFAULT '',
  online_guest_country TEXT NOT NULL DEFAULT '',
  online_guest_city TEXT NOT NULL DEFAULT '',
  special_requests TEXT NOT NULL DEFAULT '',
  rejection_reason TEXT NOT NULL DEFAULT '',
  cancellation_reason TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT,
  confirmed_at TEXT,
  rejected_at TEXT,
  cancelled_at TEXT,
  client_ip_hash TEXT NOT NULL DEFAULT '',
  confirmation_sent_at TEXT,
  created_by TEXT DEFAULT '',
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  updated_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS reservation_history (
  id SERIAL PRIMARY KEY,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  previous_status TEXT NOT NULL DEFAULT '',
  new_status TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  actor_type TEXT NOT NULL DEFAULT 'Sistema',
  actor_id INTEGER,
  actor_name TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS reservation_notifications (
  id SERIAL PRIMARY KEY,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  recipient_email TEXT NOT NULL DEFAULT '',
  recipient_name TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'email',
  subject TEXT NOT NULL DEFAULT '',
  body_preview TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Pendente' CHECK (status IN ('Enviada', 'Falhada', 'Não configurada', 'Pendente')),
  error_message TEXT NOT NULL DEFAULT '',
  sent_at TEXT,
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS reservation_guests (
  id SERIAL PRIMARY KEY,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  guest_id INTEGER NOT NULL REFERENCES guests(id) ON DELETE RESTRICT,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  role TEXT NOT NULL DEFAULT 'Acompanhante',
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  UNIQUE (reservation_id, guest_id)
);

CREATE TABLE IF NOT EXISTS stays (
  id SERIAL PRIMARY KEY,
  stay_code TEXT NOT NULL UNIQUE,
  reservation_id INTEGER UNIQUE REFERENCES reservations(id) ON DELETE SET NULL,
  primary_guest_id INTEGER NOT NULL REFERENCES guests(id) ON DELETE RESTRICT,
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'Ativa' CHECK (status IN ('Ativa', 'Concluída')),
  check_in_at TEXT NOT NULL,
  expected_check_out_date TEXT NOT NULL,
  check_out_at TEXT,
  adults INTEGER NOT NULL DEFAULT 1,
  children INTEGER NOT NULL DEFAULT 0,
  nightly_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
  discount_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  deposit_paid DOUBLE PRECISION NOT NULL DEFAULT 0,
  total_room_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  updated_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS stay_guests (
  id SERIAL PRIMARY KEY,
  stay_id INTEGER NOT NULL REFERENCES stays(id) ON DELETE CASCADE,
  guest_id INTEGER NOT NULL REFERENCES guests(id) ON DELETE RESTRICT,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  role TEXT NOT NULL DEFAULT 'Acompanhante',
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  UNIQUE (stay_id, guest_id)
);

CREATE TABLE IF NOT EXISTS room_charges (
  id SERIAL PRIMARY KEY,
  reservation_id INTEGER REFERENCES reservations(id) ON DELETE CASCADE,
  stay_id INTEGER REFERENCES stays(id) ON DELETE CASCADE,
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  source TEXT NOT NULL,
  description TEXT NOT NULL,
  quantity DOUBLE PRECISION NOT NULL DEFAULT 1,
  unit_price DOUBLE PRECISION NOT NULL,
  total_amount DOUBLE PRECISION NOT NULL,
  reference_id INTEGER,
  created_by TEXT DEFAULT '',
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS invoices (
  id SERIAL PRIMARY KEY,
  doc_number TEXT NOT NULL UNIQUE,
  doc_type TEXT NOT NULL,
  reservation_id INTEGER REFERENCES reservations(id),
  stay_id INTEGER REFERENCES stays(id) ON DELETE SET NULL,
  guest_id INTEGER REFERENCES guests(id),
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  subtotal DOUBLE PRECISION NOT NULL,
  discount_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  tax_rate DOUBLE PRECISION NOT NULL DEFAULT 14,
  tax_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  total_amount DOUBLE PRECISION NOT NULL,
  paid_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Pendente',
  items_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  reservation_id INTEGER REFERENCES reservations(id),
  stay_id INTEGER REFERENCES stays(id) ON DELETE SET NULL,
  guest_id INTEGER REFERENCES guests(id),
  amount DOUBLE PRECISION NOT NULL,
  method TEXT NOT NULL,
  reference TEXT DEFAULT '',
  payment_date TEXT NOT NULL,
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS financial_transactions (
  id SERIAL PRIMARY KEY,
  type TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  amount DOUBLE PRECISION NOT NULL,
  due_date TEXT NOT NULL,
  paid_date TEXT,
  status TEXT NOT NULL DEFAULT 'Pago',
  payment_method TEXT NOT NULL DEFAULT 'Multicaixa',
  reference_type TEXT,
  reference_id INTEGER,
  created_by TEXT DEFAULT '',
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS suppliers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  nif TEXT DEFAULT '',
  phone TEXT NOT NULL,
  email TEXT DEFAULT '',
  address TEXT DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Geral'
);

CREATE TABLE IF NOT EXISTS stock_items (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  sku TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'un',
  quantity DOUBLE PRECISION NOT NULL DEFAULT 0,
  min_stock DOUBLE PRECISION NOT NULL DEFAULT 5,
  unit_cost DOUBLE PRECISION NOT NULL DEFAULT 0,
  expiry_date TEXT,
  supplier_id INTEGER REFERENCES suppliers(id),
  location TEXT DEFAULT 'Armazém Central',
  updated_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id SERIAL PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES stock_items(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  quantity DOUBLE PRECISION NOT NULL,
  reason TEXT NOT NULL,
  unit_cost DOUBLE PRECISION NOT NULL DEFAULT 0,
  supplier_id INTEGER REFERENCES suppliers(id),
  created_by TEXT DEFAULT '',
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS employees (
  id SERIAL PRIMARY KEY,
  employee_code TEXT DEFAULT '',
  full_name TEXT NOT NULL,
  photo_url TEXT DEFAULT '',
  birth_date TEXT DEFAULT '',
  gender TEXT DEFAULT '',
  marital_status TEXT DEFAULT '',
  nationality TEXT DEFAULT 'Angolana',
  doc_type TEXT DEFAULT 'BI',
  doc_number TEXT DEFAULT '',
  doc_issue_date TEXT DEFAULT '',
  doc_expiry_date TEXT DEFAULT '',
  nif TEXT DEFAULT '',
  inss_number TEXT DEFAULT '',
  health_card_expiry TEXT DEFAULT '',
  criminal_record_status TEXT DEFAULT 'Válido',
  role_title TEXT NOT NULL,
  department TEXT NOT NULL,
  phone TEXT NOT NULL,
  alt_phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  address TEXT DEFAULT '',
  city TEXT DEFAULT 'Luanda',
  emergency_contact_name TEXT DEFAULT '',
  emergency_contact_phone TEXT DEFAULT '',
  contract_type TEXT DEFAULT 'Tempo Indeterminado',
  contract_end_date TEXT DEFAULT '',
  salary DOUBLE PRECISION NOT NULL DEFAULT 0,
  allowances DOUBLE PRECISION NOT NULL DEFAULT 0,
  shift TEXT NOT NULL,
  schedule_days TEXT NOT NULL DEFAULT 'Seg - Sáb',
  hire_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Ativo',
  bank_name TEXT DEFAULT '',
  bank_account_holder TEXT DEFAULT '',
  bank_account_number TEXT DEFAULT '',
  iban TEXT DEFAULT '',
  payment_preference TEXT DEFAULT 'Transferência Bancária',
  documents_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS employee_attendance (
  id SERIAL PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  status TEXT NOT NULL,
  check_in_time TEXT DEFAULT '',
  check_out_time TEXT DEFAULT '',
  notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS employee_leaves (
  id SERIAL PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pendente',
  notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS housekeeping_tasks (
  id SERIAL PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  assigned_employee_id INTEGER REFERENCES employees(id),
  task_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pendente',
  priority TEXT NOT NULL DEFAULT 'Normal',
  scheduled_date TEXT NOT NULL,
  completed_at TEXT,
  inspected_by TEXT,
  notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS maintenance_tickets (
  id SERIAL PRIMARY KEY,
  room_id INTEGER REFERENCES rooms(id),
  area TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  photo_url TEXT DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'Média',
  assigned_employee_id INTEGER REFERENCES employees(id),
  status TEXT NOT NULL DEFAULT 'Aberto',
  cost DOUBLE PRECISION NOT NULL DEFAULT 0,
  opened_at TEXT NOT NULL,
  resolved_at TEXT,
  notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS backups (
  id SERIAL PRIMARY KEY,
  filename TEXT NOT NULL,
  type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  data_json TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE TABLE IF NOT EXISTS guest_registration_cards (
  id SERIAL PRIMARY KEY,
  reg_number TEXT NOT NULL UNIQUE,
  guest_id INTEGER REFERENCES guests(id) ON DELETE SET NULL,
  reservation_id INTEGER REFERENCES reservations(id) ON DELETE SET NULL,
  stay_id INTEGER REFERENCES stays(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL DEFAULT '',
  birth_date TEXT NOT NULL DEFAULT '',
  nationality TEXT NOT NULL DEFAULT '',
  gender TEXT NOT NULL DEFAULT '',
  occupation TEXT NOT NULL DEFAULT '',
  doc_type TEXT NOT NULL DEFAULT '',
  doc_number TEXT NOT NULL DEFAULT '',
  doc_expiry_date TEXT NOT NULL DEFAULT '',
  visa_number TEXT NOT NULL DEFAULT '',
  country_entry_date TEXT NOT NULL DEFAULT '',
  residence_city_country TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  company_name TEXT NOT NULL DEFAULT '',
  company_nif TEXT NOT NULL DEFAULT '',
  room_number TEXT NOT NULL DEFAULT '',
  room_type TEXT NOT NULL DEFAULT '',
  adults TEXT NOT NULL DEFAULT '',
  children TEXT NOT NULL DEFAULT '',
  checkin_datetime TEXT NOT NULL DEFAULT '',
  checkout_datetime TEXT NOT NULL DEFAULT '',
  nights TEXT NOT NULL DEFAULT '',
  vehicle_plate TEXT NOT NULL DEFAULT '',
  purpose_of_visit TEXT NOT NULL DEFAULT '',
  daily_rate TEXT NOT NULL DEFAULT '',
  payment_method TEXT NOT NULL DEFAULT '',
  guest_signature_data TEXT NOT NULL DEFAULT '',
  receptionist_name TEXT NOT NULL DEFAULT '',
  receptionist_signature_data TEXT NOT NULL DEFAULT '',
  key_delivered INTEGER NOT NULL DEFAULT 0,
  key_count TEXT NOT NULL DEFAULT '',
  id_copy_attached INTEGER,
  key_returned INTEGER NOT NULL DEFAULT 0,
  checkout_verified_by TEXT NOT NULL DEFAULT '',
  signed_day TEXT NOT NULL DEFAULT '',
  signed_month TEXT NOT NULL DEFAULT '',
  signed_year TEXT NOT NULL DEFAULT '',
  attached_documents_json TEXT NOT NULL DEFAULT '[]',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  updated_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

-- Indexes for common queries
CREATE INDEX IF NOT EXISTS idx_users_lower_email ON users (lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_employee_unique ON users (employee_id) WHERE employee_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_guests_doc_unique ON guests (upper(regexp_replace(trim(doc_number), '\s+', '', 'g'))) WHERE trim(doc_number) <> '';
CREATE INDEX IF NOT EXISTS idx_reservations_dates_status ON reservations (room_id, status, check_in_date, check_out_date);
CREATE INDEX IF NOT EXISTS idx_reservations_guest ON reservations (guest_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reservations_idempotency ON reservations (idempotency_key) WHERE idempotency_key IS NOT NULL AND trim(idempotency_key) <> '';
CREATE INDEX IF NOT EXISTS idx_reservations_source_status ON reservations (booking_source, status, check_in_date);
CREATE INDEX IF NOT EXISTS idx_reservation_history_res ON reservation_history (reservation_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_reservation_notifications_res ON reservation_notifications (reservation_id, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reservation_guests_primary ON reservation_guests (reservation_id) WHERE is_primary = TRUE;
CREATE INDEX IF NOT EXISTS idx_reservation_guests_guest ON reservation_guests (guest_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_stays_active_room ON stays (room_id) WHERE status = 'Ativa';
CREATE INDEX IF NOT EXISTS idx_stays_guest ON stays (primary_guest_id);
CREATE INDEX IF NOT EXISTS idx_stays_status ON stays (status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_stay_guests_primary ON stay_guests (stay_id) WHERE is_primary = TRUE;
CREATE INDEX IF NOT EXISTS idx_stay_guests_guest ON stay_guests (guest_id);
CREATE INDEX IF NOT EXISTS idx_room_charges_reservation ON room_charges (reservation_id);
CREATE INDEX IF NOT EXISTS idx_room_charges_stay ON room_charges (stay_id);
CREATE INDEX IF NOT EXISTS idx_invoices_reservation ON invoices (reservation_id);
CREATE INDEX IF NOT EXISTS idx_invoices_stay ON invoices (stay_id);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments (invoice_id);
CREATE INDEX IF NOT EXISTS idx_payments_guest ON payments (guest_id);
CREATE INDEX IF NOT EXISTS idx_payments_stay ON payments (stay_id);
CREATE INDEX IF NOT EXISTS idx_financial_tx_dates ON financial_transactions (type, status, paid_date, due_date);
CREATE INDEX IF NOT EXISTS idx_stock_movements_item ON stock_movements (item_id);
CREATE INDEX IF NOT EXISTS idx_housekeeping_status ON housekeeping_tasks (status, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_maintenance_status ON maintenance_tickets (status);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (id DESC);
CREATE INDEX IF NOT EXISTS idx_reg_cards_guest ON guest_registration_cards (guest_id);
CREATE INDEX IF NOT EXISTS idx_reg_cards_reservation ON guest_registration_cards (reservation_id);
CREATE INDEX IF NOT EXISTS idx_reg_cards_stay ON guest_registration_cards (stay_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reg_cards_stay_unique ON guest_registration_cards (stay_id) WHERE stay_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_reg_cards_reservation_unique ON guest_registration_cards (reservation_id) WHERE reservation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_reg_cards_created ON guest_registration_cards (id DESC);
