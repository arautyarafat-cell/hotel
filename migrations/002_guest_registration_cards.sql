-- Migration 002: Hotel Pedras Negras Guest Registration Cards
-- Adds full digital storage for the official A4 Guest Registration Card

CREATE TABLE IF NOT EXISTS guest_registration_cards (
  id SERIAL PRIMARY KEY,
  reg_number TEXT NOT NULL UNIQUE,
  guest_id INTEGER REFERENCES guests(id) ON DELETE SET NULL,
  reservation_id INTEGER REFERENCES reservations(id) ON DELETE SET NULL,

  -- Section 1: Dados Pessoais do Hóspede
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

  -- Section 2: Instituição / Empresa
  company_name TEXT NOT NULL DEFAULT '',
  company_nif TEXT NOT NULL DEFAULT '',

  -- Section 3: Dados da Estadia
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

  -- Section 4: Assinaturas Digitais
  guest_signature_data TEXT NOT NULL DEFAULT '',
  receptionist_name TEXT NOT NULL DEFAULT '',
  receptionist_signature_data TEXT NOT NULL DEFAULT '',

  -- Section 5: Uso Exclusivo da Receção
  key_delivered INTEGER NOT NULL DEFAULT 0,
  key_count TEXT NOT NULL DEFAULT '',
  id_copy_attached INTEGER,
  key_returned INTEGER NOT NULL DEFAULT 0,
  checkout_verified_by TEXT NOT NULL DEFAULT '',
  signed_day TEXT NOT NULL DEFAULT '',
  signed_month TEXT NOT NULL DEFAULT '',
  signed_year TEXT NOT NULL DEFAULT '',

  -- Documentos digitalizados anexados
  attached_documents_json TEXT NOT NULL DEFAULT '[]',

  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  updated_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);

CREATE INDEX IF NOT EXISTS idx_reg_cards_guest ON guest_registration_cards (guest_id);
CREATE INDEX IF NOT EXISTS idx_reg_cards_reservation ON guest_registration_cards (reservation_id);
CREATE INDEX IF NOT EXISTS idx_reg_cards_created ON guest_registration_cards (id DESC);
