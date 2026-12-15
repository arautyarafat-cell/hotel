-- Migration 005: Remove Restaurant & Bar POS tables and sequence

DROP TABLE IF EXISTS pos_order_items CASCADE;
DROP TABLE IF EXISTS pos_orders CASCADE;
DROP TABLE IF EXISTS pos_products CASCADE;
DROP TABLE IF EXISTS pos_tables CASCADE;
DROP SEQUENCE IF EXISTS pos_order_code_seq;
