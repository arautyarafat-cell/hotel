-- Migration 003: Session token versioning and atomic document/code sequences

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;

CREATE SEQUENCE IF NOT EXISTS reservation_code_seq;
CREATE SEQUENCE IF NOT EXISTS pos_order_code_seq;
CREATE SEQUENCE IF NOT EXISTS reg_card_code_seq;

SELECT setval(
  'reservation_code_seq',
  GREATEST(1, COALESCE((SELECT MAX(id) FROM reservations), 0)),
  (SELECT COUNT(*) > 0 FROM reservations)
);

SELECT setval(
  'pos_order_code_seq',
  GREATEST(1, COALESCE((SELECT MAX(id) FROM pos_orders), 0)),
  (SELECT COUNT(*) > 0 FROM pos_orders)
);

SELECT setval(
  'reg_card_code_seq',
  GREATEST(1, COALESCE((SELECT MAX(id) FROM guest_registration_cards), 0)),
  (SELECT COUNT(*) > 0 FROM guest_registration_cards)
);
