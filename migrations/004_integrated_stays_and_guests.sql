-- Migration 004: Full integration between Guests, Reservations, Stays, and Registration Cards
-- Compatible with PostgreSQL 14 - 18+

-- 1. Unique guest identifier (guest_uid) & document uniqueness
CREATE SEQUENCE IF NOT EXISTS guest_uid_seq;

ALTER TABLE guests
  ADD COLUMN IF NOT EXISTS guest_uid TEXT;

UPDATE guests
SET guest_uid = 'HSP-' || lpad(id::text, 5, '0')
WHERE guest_uid IS NULL OR trim(guest_uid) = '';

SELECT setval(
  'guest_uid_seq',
  GREATEST(1, COALESCE((SELECT MAX(id) FROM guests), 0)),
  (SELECT COUNT(*) > 0 FROM guests)
);

ALTER TABLE guests
  ALTER COLUMN guest_uid SET DEFAULT ('HSP-' || lpad(nextval('guest_uid_seq')::text, 5, '0'));

ALTER TABLE guests
  ALTER COLUMN guest_uid SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_guests_uid_unique
  ON guests (guest_uid);

CREATE UNIQUE INDEX IF NOT EXISTS idx_guests_doc_unique
  ON guests (upper(regexp_replace(trim(doc_number), '\s+', '', 'g')))
  WHERE trim(doc_number) <> '';

-- 2. Normalize reservation statuses to match official workflow
UPDATE reservations SET status = 'Em hospedagem' WHERE status = 'Check-in';
UPDATE reservations SET status = 'Concluída' WHERE status = 'Check-out';

ALTER TABLE reservations
  DROP CONSTRAINT IF EXISTS reservations_status_check;

ALTER TABLE reservations
  ADD CONSTRAINT reservations_status_check
  CHECK (status IN ('Pendente', 'Confirmada', 'Cancelada', 'No-show', 'Em hospedagem', 'Concluída'));

-- 3. Multi-guest association on reservations (reservation_guests)
CREATE TABLE IF NOT EXISTS reservation_guests (
  id SERIAL PRIMARY KEY,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  guest_id INTEGER NOT NULL REFERENCES guests(id) ON DELETE RESTRICT,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  role TEXT NOT NULL DEFAULT 'Acompanhante',
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  UNIQUE (reservation_id, guest_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reservation_guests_primary
  ON reservation_guests (reservation_id)
  WHERE is_primary = TRUE;

CREATE INDEX IF NOT EXISTS idx_reservation_guests_guest
  ON reservation_guests (guest_id);

INSERT INTO reservation_guests (reservation_id, guest_id, is_primary, role)
SELECT id, guest_id, TRUE, 'Responsável Principal'
FROM reservations
ON CONFLICT (reservation_id, guest_id) DO NOTHING;

-- 4. Stays table (hospedagens — com ou sem reserva prévia)
CREATE SEQUENCE IF NOT EXISTS stay_code_seq;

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

CREATE UNIQUE INDEX IF NOT EXISTS idx_stays_active_room
  ON stays (room_id)
  WHERE status = 'Ativa';

CREATE INDEX IF NOT EXISTS idx_stays_guest ON stays (primary_guest_id);
CREATE INDEX IF NOT EXISTS idx_stays_status ON stays (status);

-- Backfill stays from existing in-house / completed reservations
INSERT INTO stays (
  stay_code, reservation_id, primary_guest_id, room_id, status,
  check_in_at, expected_check_out_date, check_out_at,
  adults, children, nightly_rate, discount_amount, deposit_paid, total_room_amount,
  notes, created_by, created_at, updated_at
)
SELECT
  'EST-' || substr(r.check_in_date, 1, 4) || '-' || lpad(nextval('stay_code_seq')::text, 4, '0'),
  r.id,
  r.guest_id,
  r.room_id,
  CASE WHEN r.status = 'Em hospedagem' THEN 'Ativa' ELSE 'Concluída' END,
  COALESCE(r.actual_check_in, r.check_in_date || 'T14:00:00Z'),
  r.check_out_date,
  r.actual_check_out,
  r.adults,
  r.children,
  r.nightly_rate,
  r.discount_amount,
  r.deposit_paid,
  r.total_room_amount,
  r.notes,
  r.created_by,
  r.created_at,
  r.updated_at
FROM reservations r
WHERE r.status IN ('Em hospedagem', 'Concluída')
  AND NOT EXISTS (SELECT 1 FROM stays s WHERE s.reservation_id = r.id);

-- 5. Stay guests association (stay_guests)
CREATE TABLE IF NOT EXISTS stay_guests (
  id SERIAL PRIMARY KEY,
  stay_id INTEGER NOT NULL REFERENCES stays(id) ON DELETE CASCADE,
  guest_id INTEGER NOT NULL REFERENCES guests(id) ON DELETE RESTRICT,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  role TEXT NOT NULL DEFAULT 'Acompanhante',
  created_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  UNIQUE (stay_id, guest_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_stay_guests_primary
  ON stay_guests (stay_id)
  WHERE is_primary = TRUE;

CREATE INDEX IF NOT EXISTS idx_stay_guests_guest
  ON stay_guests (guest_id);

INSERT INTO stay_guests (stay_id, guest_id, is_primary, role)
SELECT s.id, s.primary_guest_id, TRUE, 'Responsável Principal'
FROM stays s
ON CONFLICT (stay_id, guest_id) DO NOTHING;

-- 6. Link registration cards to stays and enforce idempotency (no duplicate cards per stay/reservation)
ALTER TABLE guest_registration_cards
  ADD COLUMN IF NOT EXISTS stay_id INTEGER REFERENCES stays(id) ON DELETE SET NULL;

UPDATE guest_registration_cards c
SET stay_id = s.id
FROM stays s
WHERE c.stay_id IS NULL
  AND c.reservation_id IS NOT NULL
  AND s.reservation_id = c.reservation_id;

CREATE INDEX IF NOT EXISTS idx_reg_cards_stay ON guest_registration_cards (stay_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reg_cards_stay_unique
  ON guest_registration_cards (stay_id)
  WHERE stay_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_reg_cards_reservation_unique
  ON guest_registration_cards (reservation_id)
  WHERE reservation_id IS NOT NULL;

-- 7. Support walk-in stays (without reservation) in charges, invoices, payments, and POS orders
ALTER TABLE room_charges
  ALTER COLUMN reservation_id DROP NOT NULL;

ALTER TABLE room_charges
  ADD COLUMN IF NOT EXISTS stay_id INTEGER REFERENCES stays(id) ON DELETE CASCADE;

UPDATE room_charges rc
SET stay_id = s.id
FROM stays s
WHERE rc.stay_id IS NULL
  AND rc.reservation_id IS NOT NULL
  AND s.reservation_id = rc.reservation_id;

CREATE INDEX IF NOT EXISTS idx_room_charges_stay ON room_charges (stay_id);

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS stay_id INTEGER REFERENCES stays(id) ON DELETE SET NULL;

UPDATE invoices i
SET stay_id = s.id
FROM stays s
WHERE i.stay_id IS NULL
  AND i.reservation_id IS NOT NULL
  AND s.reservation_id = i.reservation_id;

CREATE INDEX IF NOT EXISTS idx_invoices_stay ON invoices (stay_id);

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS stay_id INTEGER REFERENCES stays(id) ON DELETE SET NULL;

UPDATE payments p
SET stay_id = s.id
FROM stays s
WHERE p.stay_id IS NULL
  AND p.reservation_id IS NOT NULL
  AND s.reservation_id = p.reservation_id;

CREATE INDEX IF NOT EXISTS idx_payments_stay ON payments (stay_id);

ALTER TABLE pos_orders
  ADD COLUMN IF NOT EXISTS stay_id INTEGER REFERENCES stays(id) ON DELETE SET NULL;

UPDATE pos_orders po
SET stay_id = s.id
FROM stays s
WHERE po.stay_id IS NULL
  AND po.reservation_id IS NOT NULL
  AND s.reservation_id = po.reservation_id;

CREATE INDEX IF NOT EXISTS idx_pos_orders_stay ON pos_orders (stay_id);
