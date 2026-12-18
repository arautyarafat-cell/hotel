-- Migration 008: Online Reservation System, Public Hotel Catalog, History & Email Notifications
-- Compatible with PostgreSQL 14 - 18+

-- 1. Extend hotel_settings for public hotel presentation & services
ALTER TABLE hotel_settings
  ADD COLUMN IF NOT EXISTS hotel_tagline TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS hotel_description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS whatsapp TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS city TEXT NOT NULL DEFAULT 'Luanda',
  ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT 'Angola',
  ADD COLUMN IF NOT EXISTS hotel_photos_json TEXT NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS hotel_services_json TEXT NOT NULL DEFAULT '[]';

UPDATE hotel_settings
SET
  hotel_tagline = CASE
    WHEN trim(hotel_tagline) = '' THEN 'Hospitalidade de Excelência à Beira da Baía'
    ELSE hotel_tagline
  END,
  hotel_description = CASE
    WHEN trim(hotel_description) = '' THEN 'Localizado numa posição privilegiada com vista panorâmica sobre a baía, o nosso hotel combina arquitetura contemporânea, serviço personalizado 24 horas e conforto superior para estadias executivas e de lazer.'
    ELSE hotel_description
  END,
  whatsapp = CASE
    WHEN trim(whatsapp) = '' THEN phone
    ELSE whatsapp
  END,
  hotel_photos_json = CASE
    WHEN trim(hotel_photos_json) IN ('', '[]') THEN '[
      {"title":"Fachada & Entrada Principal","url":"/src/assets/images/hotel_hero_exterior.jpg"},
      {"title":"Átrio & Receção 24h","url":"/src/assets/images/hotel_hero_lobby_1797092823132.jpg"},
      {"title":"Suites Panorâmicas","url":"/src/assets/images/room_suite_1797092826477.jpg"},
      {"title":"Alojamento Deluxe","url":"/src/assets/images/room_deluxe_1797092826741.jpg"}
    ]'
    ELSE hotel_photos_json
  END,
  hotel_services_json = CASE
    WHEN trim(hotel_services_json) IN ('', '[]') THEN '[
      {"name":"Pequeno-Almoço Buffet","description":"Servido diariamente no restaurante principal com produtos frescos locais e internacionais.","included":true},
      {"name":"Wi-Fi Fibra de Alta Velocidade","description":"Cobertura integral em todos os quartos, áreas comuns e salas de reunião.","included":true},
      {"name":"Receção & Concierge 24h","description":"Equipa multilingue disponível a qualquer hora para apoio durante a sua estadia.","included":true},
      {"name":"Transfer Aeroporto","description":"Serviço privativo de recolha e entrega no Aeroporto Internacional mediante agendamento.","included":false},
      {"name":"Restaurante & Lounge Bar","description":"Gastronomia angolana e internacional com carta de vinhos selecionada.","included":false},
      {"name":"Lavandaria & Engomadoria Express","description":"Recolha e entrega no próprio dia para maior comodidade executiva.","included":false}
    ]'
    ELSE hotel_services_json
  END
WHERE id = 1;

-- 2. Extend room_categories & rooms for rich public catalog
ALTER TABLE room_categories
  ADD COLUMN IF NOT EXISTS area_sqm DOUBLE PRECISION NOT NULL DEFAULT 28,
  ADD COLUMN IF NOT EXISTS bed_type TEXT NOT NULL DEFAULT 'Cama Queen',
  ADD COLUMN IF NOT EXISTS included_services_json TEXT NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS gallery_json TEXT NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS conditions TEXT NOT NULL DEFAULT '';

UPDATE room_categories
SET
  area_sqm = CASE
    WHEN lower(name) LIKE '%presid%' OR lower(name) LIKE '%suite%' THEN 85
    WHEN lower(name) LIKE '%execut%' THEN 42
    WHEN lower(name) LIKE '%deluxe%' THEN 36
    ELSE 28
  END,
  bed_type = CASE
    WHEN lower(name) LIKE '%presid%' OR lower(name) LIKE '%suite%' THEN '1 Cama King + Sala Independente'
    WHEN lower(name) LIKE '%execut%' OR lower(name) LIKE '%deluxe%' THEN '1 Cama King ou 2 Camas Twin'
    ELSE '1 Cama Queen ou 2 Camas Individuais'
  END,
  included_services_json = CASE
    WHEN trim(included_services_json) IN ('', '[]') THEN
      CASE
        WHEN lower(name) LIKE '%presid%' OR lower(name) LIKE '%suite%' THEN '["Pequeno-almoço incluído","Transfer aeroporto incluído","Mordomo 24h","Acesso VIP Lounge","Wi-Fi Fibra"]'
        WHEN lower(name) LIKE '%execut%' THEN '["Pequeno-almoço incluído","Acesso Executive Lounge","Engomadoria Express (2 peças)","Wi-Fi Fibra"]'
        ELSE '["Pequeno-almoço incluído","Limpeza diária","Wi-Fi Fibra gratuito","Acesso ao ginásio"]'
      END
    ELSE included_services_json
  END,
  gallery_json = CASE
    WHEN trim(gallery_json) IN ('', '[]') AND trim(image_url) <> '' THEN json_build_array(image_url)::text
    ELSE gallery_json
  END
WHERE area_sqm = 28 AND trim(included_services_json) IN ('', '[]');

ALTER TABLE rooms
  ADD COLUMN IF NOT EXISTS area_sqm DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS bed_type TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS public_description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS gallery_json TEXT NOT NULL DEFAULT '[]';

-- 3. Track guest registration source
ALTER TABLE guests
  ADD COLUMN IF NOT EXISTS registration_source TEXT NOT NULL DEFAULT 'Presencial';

-- 4. Extend reservations for online requests, nullable guest_id until confirmation, idempotency & reasons
ALTER TABLE reservations
  ALTER COLUMN guest_id DROP NOT NULL;

ALTER TABLE reservations
  DROP CONSTRAINT IF EXISTS reservations_status_check;

ALTER TABLE reservations
  ADD CONSTRAINT reservations_status_check
  CHECK (status IN ('Pendente', 'Confirmada', 'Recusada', 'Cancelada', 'No-show', 'Em hospedagem', 'Concluída'));

ALTER TABLE reservations
  ADD COLUMN IF NOT EXISTS booking_source TEXT NOT NULL DEFAULT 'Painel Administrativo',
  ADD COLUMN IF NOT EXISTS booking_group_code TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS rooms_requested INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS online_guest_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS online_guest_nationality TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS online_guest_doc_type TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS online_guest_doc_number TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS online_guest_phone TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS online_guest_email TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS online_guest_address TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS online_guest_country TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS online_guest_city TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS special_requests TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS reviewed_by TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS reviewed_at TEXT,
  ADD COLUMN IF NOT EXISTS confirmed_at TEXT,
  ADD COLUMN IF NOT EXISTS rejected_at TEXT,
  ADD COLUMN IF NOT EXISTS cancelled_at TEXT,
  ADD COLUMN IF NOT EXISTS client_ip_hash TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_reservations_idempotency
  ON reservations (idempotency_key)
  WHERE idempotency_key IS NOT NULL AND trim(idempotency_key) <> '';

CREATE INDEX IF NOT EXISTS idx_reservations_source_status
  ON reservations (booking_source, status, check_in_date);

-- 5. Reservation history table (confirmations, rejections, cancellations, edits)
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

CREATE INDEX IF NOT EXISTS idx_reservation_history_res
  ON reservation_history (reservation_id, id DESC);

-- 6. Reservation email notifications log table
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

CREATE INDEX IF NOT EXISTS idx_reservation_notifications_res
  ON reservation_notifications (reservation_id, id DESC);
