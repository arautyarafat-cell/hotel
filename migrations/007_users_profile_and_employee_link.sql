-- Migration 007: User profile fields and HR employee-to-user relationship
-- Compatible with PostgreSQL 14 - 18+

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS alt_phone TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS birth_date TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS gender TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS nationality TEXT NOT NULL DEFAULT 'Angolana',
  ADD COLUMN IF NOT EXISTS doc_type TEXT NOT NULL DEFAULT 'BI',
  ADD COLUMN IF NOT EXISTS doc_number TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS nif TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS city TEXT NOT NULL DEFAULT 'Luanda',
  ADD COLUMN IF NOT EXISTS department TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS job_title TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS emergency_contact_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS emergency_contact_phone TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS updated_at TEXT DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_employee_unique
  ON users (employee_id)
  WHERE employee_id IS NOT NULL;

-- Safely link existing users and HR employees sharing a unique non-empty email
UPDATE users u
SET employee_id = e.id
FROM employees e
WHERE u.employee_id IS NULL
  AND trim(COALESCE(e.email, '')) <> ''
  AND lower(trim(u.email)) = lower(trim(e.email))
  AND NOT EXISTS (
    SELECT 1 FROM employees e2
    WHERE e2.id <> e.id AND lower(trim(COALESCE(e2.email, ''))) = lower(trim(e.email))
  )
  AND NOT EXISTS (
    SELECT 1 FROM users u2
    WHERE u2.employee_id = e.id
  );

-- Backfill empty profile fields from linked employee records
UPDATE users u
SET
  phone = CASE WHEN trim(u.phone) = '' THEN COALESCE(e.phone, '') ELSE u.phone END,
  alt_phone = CASE WHEN trim(u.alt_phone) = '' THEN COALESCE(e.alt_phone, '') ELSE u.alt_phone END,
  birth_date = CASE WHEN trim(u.birth_date) = '' THEN COALESCE(e.birth_date, '') ELSE u.birth_date END,
  gender = CASE WHEN trim(u.gender) = '' THEN COALESCE(e.gender, '') ELSE u.gender END,
  nationality = CASE WHEN trim(u.nationality) = '' THEN COALESCE(NULLIF(e.nationality, ''), 'Angolana') ELSE u.nationality END,
  doc_type = CASE WHEN trim(u.doc_type) = '' THEN COALESCE(NULLIF(e.doc_type, ''), 'BI') ELSE u.doc_type END,
  doc_number = CASE WHEN trim(u.doc_number) = '' THEN COALESCE(e.doc_number, '') ELSE u.doc_number END,
  nif = CASE WHEN trim(u.nif) = '' THEN COALESCE(e.nif, '') ELSE u.nif END,
  address = CASE WHEN trim(u.address) = '' THEN COALESCE(e.address, '') ELSE u.address END,
  city = CASE WHEN trim(u.city) = '' THEN COALESCE(NULLIF(e.city, ''), 'Luanda') ELSE u.city END,
  department = CASE WHEN trim(u.department) = '' THEN COALESCE(e.department, '') ELSE u.department END,
  job_title = CASE WHEN trim(u.job_title) = '' THEN COALESCE(e.role_title, '') ELSE u.job_title END,
  emergency_contact_name = CASE WHEN trim(u.emergency_contact_name) = '' THEN COALESCE(e.emergency_contact_name, '') ELSE u.emergency_contact_name END,
  emergency_contact_phone = CASE WHEN trim(u.emergency_contact_phone) = '' THEN COALESCE(e.emergency_contact_phone, '') ELSE u.emergency_contact_phone END,
  avatar_url = CASE WHEN COALESCE(trim(u.avatar_url), '') = '' THEN COALESCE(e.photo_url, '') ELSE u.avatar_url END
FROM employees e
WHERE u.employee_id = e.id;
