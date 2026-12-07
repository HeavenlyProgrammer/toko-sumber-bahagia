-- =============================================================================
-- Toko Sumber Bahagia — PostgreSQL / Supabase Complete Schema & Seed Script
-- =============================================================================
-- Cara pakai:
-- 1. Buka Supabase Dashboard -> SQL Editor -> New Query
-- 2. Tempel (paste) seluruh isi file ini dan klik Run.
-- 3. Atur environment variable DATABASE_URL dan SETUP_TOKEN (serta opsional ADMIN_PASSCODE)
--    pada .env lokal atau Environment Variables di server deployment.
-- 4. Setelah selesai, jalankan juga supabase/rls_policies.sql untuk mengaktifkan RLS.
--
-- Catatan Akun Awal:
-- - Email staf: budi@sumberbahagia.id (OWNER), siti@sumberbahagia.id (KASIR),
--   agus@sumberbahagia.id (GUDANG).
-- - password_hash dan supervisor_pin_hash dibiarkan NULL agar halaman Aktivasi Awal
--   (First-Run Setup) muncul untuk menentukan kata sandi & PIN Supervisor Owner (6-8 digit)
--   menggunakan SETUP_TOKEN, ATAU isi ADMIN_PASSCODE di environment variable server.
-- =============================================================================

-- -------------------------
-- 1. SCHEMA TABEL (28 TABEL)
-- -------------------------

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  store_name TEXT NOT NULL,
  address TEXT NOT NULL,
  phone TEXT NOT NULL,
  ppn_bps INTEGER NOT NULL DEFAULT 1100,
  max_manual_discount_bps INTEGER NOT NULL DEFAULT 500,
  timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('OWNER', 'ADMIN', 'KASIR', 'GUDANG', 'KEUANGAN')),
  password_hash TEXT,
  supervisor_pin_hash TEXT,
  avatar_url TEXT,
  active SMALLINT NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id SERIAL PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  user_name TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS product_categories (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('UNIT', 'SPAREPART', 'AKSESORIS'))
);

CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  barcode TEXT UNIQUE,
  name TEXT NOT NULL,
  category_code TEXT NOT NULL REFERENCES product_categories(code),
  scope TEXT NOT NULL CHECK (scope IN ('UNIT', 'SPAREPART', 'AKSESORIS')),
  buy_price BIGINT NOT NULL,
  sell_price BIGINT NOT NULL,
  min_stock INTEGER NOT NULL DEFAULT 3,
  on_hand INTEGER NOT NULL DEFAULT 0,
  image_url TEXT,
  active SMALLINT NOT NULL DEFAULT 1,
  deleted_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS price_history (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  old_buy_price BIGINT NOT NULL,
  new_buy_price BIGINT NOT NULL,
  old_sell_price BIGINT NOT NULL,
  new_sell_price BIGINT NOT NULL,
  changed_by INTEGER REFERENCES users(id),
  changed_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('PURCHASE_IN', 'SALE_OUT', 'RETURN_IN', 'RETURN_OUT', 'ADJUSTMENT', 'OPNAME')),
  ref_type TEXT,
  ref_id TEXT,
  note TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_opnames (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'FINAL')),
  note TEXT,
  created_by INTEGER REFERENCES users(id),
  created_by_name TEXT NOT NULL,
  finalized_by INTEGER REFERENCES users(id),
  finalized_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_opname_lines (
  id SERIAL PRIMARY KEY,
  opname_id INTEGER NOT NULL REFERENCES stock_opnames(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  system_qty INTEGER NOT NULL,
  physical_qty INTEGER NOT NULL,
  diff_qty INTEGER NOT NULL,
  note TEXT,
  UNIQUE(opname_id, product_id)
);

CREATE TABLE IF NOT EXISTS suppliers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  category_desc TEXT,
  pic_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  term_days INTEGER NOT NULL DEFAULT 30,
  active SMALLINT NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id SERIAL PRIMARY KEY,
  po_number TEXT NOT NULL UNIQUE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'ORDERED', 'PARTIAL', 'RECEIVED')),
  total_amount BIGINT NOT NULL DEFAULT 0,
  note TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_order_lines (
  id SERIAL PRIMARY KEY,
  po_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty_ordered INTEGER NOT NULL,
  qty_received INTEGER NOT NULL DEFAULT 0,
  buy_price BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS customer_categories (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  base_discount_bps INTEGER NOT NULL DEFAULT 0,
  scope TEXT NOT NULL DEFAULT 'ALL',
  credit_term_days INTEGER NOT NULL DEFAULT 0,
  credit_limit BIGINT NOT NULL DEFAULT 0,
  auto_upgrade_rule TEXT
);

CREATE TABLE IF NOT EXISTS batch_discount_tiers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('UNIT', 'SPAREPART_AKSESORIS')),
  min_qty INTEGER NOT NULL,
  bps INTEGER NOT NULL,
  applies_to_category_codes TEXT
);

CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  code TEXT,
  category_code TEXT NOT NULL REFERENCES customer_categories(code),
  lifetime_spend_12m BIGINT NOT NULL DEFAULT 0,
  tx_count_12m INTEGER NOT NULL DEFAULT 0,
  credit_limit_override BIGINT,
  active SMALLINT NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cash_shifts (
  id SERIAL PRIMARY KEY,
  cashier_id INTEGER NOT NULL REFERENCES users(id),
  cashier_name TEXT NOT NULL,
  opening_cash BIGINT NOT NULL DEFAULT 0,
  closing_cash BIGINT,
  expected_cash BIGINT,
  variance BIGINT,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSED')),
  opened_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE TABLE IF NOT EXISTS invoice_counters (
  year INTEGER PRIMARY KEY,
  last_seq INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sales (
  id SERIAL PRIMARY KEY,
  invoice_no TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  cashier_id INTEGER NOT NULL REFERENCES users(id),
  cashier_name TEXT NOT NULL,
  shift_id INTEGER REFERENCES cash_shifts(id),
  customer_id INTEGER REFERENCES customers(id),
  customer_name TEXT NOT NULL,
  customer_category_code TEXT NOT NULL,
  subtotal BIGINT NOT NULL,
  discount_total BIGINT NOT NULL,
  manual_discount BIGINT NOT NULL DEFAULT 0,
  taxable BIGINT NOT NULL,
  ppn BIGINT NOT NULL,
  total BIGINT NOT NULL,
  paid_amount BIGINT NOT NULL,
  change_due BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('SELESAI', 'PENDING', 'DIBATALKAN', 'RETUR')),
  pricing_snapshot TEXT NOT NULL,
  void_reason TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sale_lines (
  id SERIAL PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  sku TEXT NOT NULL,
  product_name TEXT NOT NULL,
  product_scope TEXT NOT NULL,
  qty INTEGER NOT NULL,
  returned_qty INTEGER NOT NULL DEFAULT 0,
  unit_price BIGINT NOT NULL,
  cogs_unit BIGINT NOT NULL,
  discount_amount BIGINT NOT NULL,
  discount_source TEXT,
  line_total BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS sale_payments (
  id SERIAL PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('TUNAI', 'QRIS', 'TRANSFER', 'KARTU')),
  amount BIGINT NOT NULL,
  reference TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sale_returns (
  id SERIAL PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL,
  refund_amount BIGINT NOT NULL,
  refund_method TEXT NOT NULL CHECK (refund_method IN ('TUNAI', 'TRANSFER', 'QRIS')),
  restock SMALLINT NOT NULL DEFAULT 1,
  reason TEXT NOT NULL,
  approved_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS held_carts (
  id SERIAL PRIMARY KEY,
  ref_code TEXT NOT NULL UNIQUE,
  cashier_id INTEGER NOT NULL REFERENCES users(id),
  cashier_name TEXT NOT NULL,
  customer_id INTEGER REFERENCES customers(id),
  customer_name TEXT NOT NULL,
  manual_discount BIGINT NOT NULL DEFAULT 0,
  items_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS finance_entries (
  id SERIAL PRIMARY KEY,
  entry_date TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('PEMASUKAN', 'PENGELUARAN')),
  category TEXT NOT NULL,
  account TEXT NOT NULL CHECK (account IN ('KAS', 'BANK', 'QRIS')),
  amount BIGINT NOT NULL,
  description TEXT NOT NULL,
  ref_type TEXT,
  ref_id TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS receivables (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  invoice_no TEXT NOT NULL,
  total_amount BIGINT NOT NULL,
  paid_amount BIGINT NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('BELUM_LUNAS', 'TERLAMBAT', 'LUNAS')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payables (
  id SERIAL PRIMARY KEY,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  po_id INTEGER NOT NULL REFERENCES purchase_orders(id),
  po_number TEXT NOT NULL,
  total_amount BIGINT NOT NULL,
  paid_amount BIGINT NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('BELUM_LUNAS', 'TERLAMBAT', 'LUNAS')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settlement_payments (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('PIUTANG', 'HUTANG')),
  target_id INTEGER NOT NULL,
  amount BIGINT NOT NULL,
  account TEXT NOT NULL CHECK (account IN ('KAS', 'BANK', 'QRIS')),
  note TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('STOK_HABIS', 'STOK_MENIPIS', 'PIUTANG_JATUH_TEMPO', 'SELISIH_KAS', 'VOID_RETUR')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  link_path TEXT NOT NULL,
  dedup_key TEXT NOT NULL UNIQUE,
  read_at TEXT,
  created_at TEXT NOT NULL
);

-- -------------------------
-- 2. INDEX & TRIGGER APPEND-ONLY
-- -------------------------

CREATE INDEX IF NOT EXISTS idx_products_category_active ON products(category_code, active) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_stock_movements_product_created ON stock_movements(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_customer_id ON sales(customer_id);
CREATE INDEX IF NOT EXISTS idx_sale_lines_sale_id ON sale_lines(sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_payments_sale_id ON sale_payments(sale_id);
CREATE INDEX IF NOT EXISTS idx_finance_entries_entry_date ON finance_entries(entry_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_receivables_status_due ON receivables(status, due_date);
CREATE INDEX IF NOT EXISTS idx_payables_status_due ON payables(status, due_date);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);

CREATE OR REPLACE FUNCTION prevent_append_only_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION '% bersifat append-only dan tidak dapat diubah atau dihapus', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'prevent_stock_movement_mutation') THEN
    CREATE TRIGGER prevent_stock_movement_mutation
    BEFORE UPDATE OR DELETE ON stock_movements
    FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'prevent_finance_entry_mutation') THEN
    CREATE TRIGGER prevent_finance_entry_mutation
    BEFORE UPDATE OR DELETE ON finance_entries
    FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
  END IF;
END $$;

-- -------------------------
-- 3. DATA AWAL (SEED IDEMPOTEN)
-- -------------------------

DO $$
DECLARE
  now_utc TIMESTAMP := (NOW() AT TIME ZONE 'UTC');
  wib_year INTEGER := EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Jakarta'))::INTEGER;
  now_iso TEXT := TO_CHAR(now_utc, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  h05_iso TEXT := TO_CHAR(now_utc - INTERVAL '30 minutes', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  h1_iso  TEXT := TO_CHAR(now_utc - INTERVAL '1 hour', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  h15_iso TEXT := TO_CHAR(now_utc - INTERVAL '90 minutes', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  h2_iso  TEXT := TO_CHAR(now_utc - INTERVAL '2 hours', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  h25_iso TEXT := TO_CHAR(now_utc - INTERVAL '150 minutes', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  h3_iso  TEXT := TO_CHAR(now_utc - INTERVAL '3 hours', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  h4_iso  TEXT := TO_CHAR(now_utc - INTERVAL '4 hours', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d1_iso  TEXT := TO_CHAR(now_utc - INTERVAL '1 day', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d2_iso  TEXT := TO_CHAR(now_utc - INTERVAL '2 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d4_iso  TEXT := TO_CHAR(now_utc - INTERVAL '4 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d10_iso TEXT := TO_CHAR(now_utc - INTERVAL '10 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d15_iso TEXT := TO_CHAR(now_utc - INTERVAL '15 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d18_iso TEXT := TO_CHAR(now_utc - INTERVAL '18 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d30_iso TEXT := TO_CHAR(now_utc - INTERVAL '30 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d32_iso TEXT := TO_CHAR(now_utc - INTERVAL '32 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d45_iso TEXT := TO_CHAR(now_utc - INTERVAL '45 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d60_iso TEXT := TO_CHAR(now_utc - INTERVAL '60 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d70_iso TEXT := TO_CHAR(now_utc - INTERVAL '70 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d80_iso TEXT := TO_CHAR(now_utc - INTERVAL '80 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d90_iso TEXT := TO_CHAR(now_utc - INTERVAL '90 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d120_iso TEXT := TO_CHAR(now_utc - INTERVAL '120 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d150_iso TEXT := TO_CHAR(now_utc - INTERVAL '150 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  p15_iso TEXT := TO_CHAR(now_utc + INTERVAL '15 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  p20_iso TEXT := TO_CHAR(now_utc + INTERVAL '20 days', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  IF EXISTS (SELECT 1 FROM settings WHERE id = 1) THEN
    RETURN;
  END IF;

  INSERT INTO settings (id, store_name, address, phone, ppn_bps, max_manual_discount_bps, timezone, updated_at)
  VALUES (1, 'Toko Sumber Bahagia', 'Jl. Raya Sepeda No. 88, Bandung', '(022) 720-8841', 1100, 500, 'Asia/Jakarta', now_iso);

  -- Staf awal (PIN Supervisor diatur saat aktivasi awal atau melalui menu Pengaturan)
  INSERT INTO users (id, name, email, role, password_hash, supervisor_pin_hash, avatar_url, active, failed_attempts, locked_until, created_at)
  VALUES
    (1, 'Budi Santoso', 'budi@sumberbahagia.id', 'OWNER', NULL, NULL, '/images/avatar-budi.jpg', 1, 0, NULL, now_iso),
    (2, 'Siti Rahayu', 'siti@sumberbahagia.id', 'KASIR', NULL, NULL, '/images/avatar-siti.jpg', 1, 0, NULL, now_iso),
    (3, 'Agus Wijaya', 'agus@sumberbahagia.id', 'GUDANG', NULL, NULL, '/images/avatar-agus.jpg', 1, 0, NULL, now_iso);

  -- Kategori produk
  INSERT INTO product_categories (code, name, scope) VALUES
    ('MTB', 'Sepeda Gunung', 'UNIT'),
    ('LIPAT', 'Sepeda Lipat', 'UNIT'),
    ('ROAD', 'Sepeda Road', 'UNIT'),
    ('SPAREPART', 'Sparepart', 'SPAREPART'),
    ('AKSESORIS', 'Aksesoris', 'AKSESORIS');

  -- Katalog produk awal
  INSERT INTO products (id, sku, barcode, name, category_code, scope, buy_price, sell_price, min_stock, on_hand, image_url, active, created_at)
  VALUES
    (1, 'MTB-PLG-006', '8997012001064', 'Polygon Xtrada 6', 'MTB', 'UNIT', 5600000, 6850000, 3, 8, '/images/prod-polygon-xtrada.jpg', 1, d45_iso),
    (2, 'FLD-UNT-008', '8997012003082', 'United Trifold 8S', 'LIPAT', 'UNIT', 3450000, 4250000, 2, 5, '/images/prod-united-trifold.jpg', 1, d45_iso),
    (3, 'RD-THR-002', '8997012002023', 'Thrill Ardent 2.0', 'ROAD', 'UNIT', 7450000, 8900000, 3, 2, '/images/prod-thrill-ardent.jpg', 1, d45_iso),
    (4, 'AKS-PCF-012', '8997012004126', 'Helm Pacific Aero', 'AKSESORIS', 'AKSESORIS', 195000, 285000, 5, 18, '/images/prod-helm-pacific.jpg', 1, d45_iso),
    (5, 'SPR-SHM-054', '4524667723158', 'Rantai Shimano HG54', 'SPAREPART', 'SPAREPART', 235000, 320000, 5, 0, '/images/prod-rantai-shimano.jpg', 1, d45_iso),
    (6, 'AKS-CTY-009', '4990173031764', 'Lampu LED Cateye Volt', 'AKSESORIS', 'AKSESORIS', 150000, 245000, 4, 14, '/images/prod-lampu-cateye.jpg', 1, d45_iso),
    (7, 'MTB-PLG-005', '8997012001057', 'Polygon Premier 5', 'MTB', 'UNIT', 4200000, 5150000, 3, 6, '/images/prod-polygon-premier.jpg', 1, d45_iso),
    (8, 'SPR-SHM-200', '4524667723202', 'Rem Cakram Hidrolik MT200', 'SPAREPART', 'SPAREPART', 420000, 585000, 4, 11, '/images/prod-rem-shimano.jpg', 1, d45_iso);

  -- Mutasi stok awal
  INSERT INTO stock_movements (product_id, qty, type, ref_type, ref_id, note, created_by, created_at)
  VALUES
    (1, 8, 'OPNAME', 'InitialSeed', 'SEED-2026', 'Stok awal pembukaan sistem', 1, d45_iso),
    (2, 5, 'OPNAME', 'InitialSeed', 'SEED-2026', 'Stok awal pembukaan sistem', 1, d45_iso),
    (3, 2, 'OPNAME', 'InitialSeed', 'SEED-2026', 'Stok awal pembukaan sistem', 1, d45_iso),
    (4, 18, 'OPNAME', 'InitialSeed', 'SEED-2026', 'Stok awal pembukaan sistem', 1, d45_iso),
    (6, 14, 'OPNAME', 'InitialSeed', 'SEED-2026', 'Stok awal pembukaan sistem', 1, d45_iso),
    (7, 6, 'OPNAME', 'InitialSeed', 'SEED-2026', 'Stok awal pembukaan sistem', 1, d45_iso),
    (8, 11, 'OPNAME', 'InitialSeed', 'SEED-2026', 'Stok awal pembukaan sistem', 1, d45_iso);

  -- Kategori pelanggan & aturan harga
  INSERT INTO customer_categories (code, name, kind, base_discount_bps, scope, credit_term_days, credit_limit, auto_upgrade_rule)
  VALUES
    ('UMUM', 'Umum (Walk-in)', 'RETAIL', 0, 'ALL', 0, 0, NULL),
    ('MEMBER', 'Member Baru', 'LOYALTY', 200, 'ALL', 0, 0, '{"auto":true}'),
    ('SILVER', 'Member Silver', 'LOYALTY', 300, 'ALL', 0, 0, '{"auto":true}'),
    ('GOLD', 'Member Gold', 'LOYALTY', 500, 'ALL', 0, 0, '{"auto":true}'),
    ('PLATINUM', 'Member Platinum', 'LOYALTY', 700, 'ALL', 0, 0, '{"auto":true}'),
    ('KOMUNITAS', 'Klub / Komunitas Sepeda', 'COMMUNITY', 500, 'ALL', 0, 0, NULL),
    ('PELAJAR', 'Pelajar / Mahasiswa', 'SEGMENT', 300, 'SPAREPART_AKSESORIS', 0, 0, NULL),
    ('BENGKEL', 'Mitra Bengkel / Mekanik', 'B2B', 1000, 'SPAREPART', 14, 10000000, NULL),
    ('RESELLER', 'Reseller / Dealer', 'BATCH', 0, 'ALL', 30, 25000000, NULL),
    ('INSTANSI', 'Instansi / Korporat / Sekolah', 'B2B', 600, 'ALL', 30, 50000000, NULL),
    ('KARYAWAN', 'Karyawan', 'INTERNAL', 1000, 'ALL', 0, 0, NULL);

  -- Diskon batch / grosir
  INSERT INTO batch_discount_tiers (id, name, scope, min_qty, bps, applies_to_category_codes)
  VALUES
    (1, 'Unit 5-9', 'UNIT', 5, 500, '["RESELLER","INSTANSI"]'),
    (2, 'Unit 10-24', 'UNIT', 10, 800, '["RESELLER","INSTANSI"]'),
    (3, 'Unit >= 25', 'UNIT', 25, 1200, '["RESELLER","INSTANSI"]'),
    (4, 'Part/Aks >= 6', 'SPAREPART_AKSESORIS', 6, 300, NULL),
    (5, 'Part/Aks >= 12', 'SPAREPART_AKSESORIS', 12, 600, NULL),
    (6, 'Part/Aks >= 24', 'SPAREPART_AKSESORIS', 24, 1000, NULL);

  -- Pelanggan awal
  INSERT INTO customers (id, name, phone, code, category_code, lifetime_spend_12m, tx_count_12m, credit_limit_override, active, created_at)
  VALUES
    (1, 'Toko Sepeda Nusantara', '0812-8800-1122', 'RSL-004', 'RESELLER', 118500000, 14, 25000000, 1, d90_iso),
    (2, 'Bengkel Maju Jaya', '0856-7721-9040', 'BKL-012', 'BENGKEL', 42300000, 19, 10000000, 1, d80_iso),
    (3, 'Hendra Wijaya', '0813-4420-8812', 'MBR-108', 'GOLD', 34800000, 8, NULL, 1, d70_iso),
    (4, 'Komunitas Gowes Pagi', '0817-9901-3345', 'KGP-2026', 'KOMUNITAS', 21650000, 6, NULL, 1, d60_iso);

  -- Supplier awal
  INSERT INTO suppliers (id, name, category_desc, pic_name, phone, term_days, active, created_at)
  VALUES
    (1, 'PT Insera Sena (Polygon)', 'Sidoarjo · Unit Sepeda MTB & Road', 'Hendra Kusuma', '0812-3400-8811', 30, 1, d120_iso),
    (2, 'PT Terang Dunia Internusa (United)', 'Tangerang · Sepeda Lipat & Aksesoris', 'Dewi Lestari', '0811-9023-4410', 30, 1, d120_iso),
    (3, 'CV Shimano Parts Nusantara', 'Jakarta Barat · Rantai, Rem, Groupset', 'Rudi Hartono', '0813-8872-1900', 14, 1, d120_iso),
    (4, 'UD Makmur Jaya Aksesoris', 'Bandung · Helm, Lampu LED, Gembok', 'Yanti Suryani', '0852-2190-5501', 0, 1, d120_iso);

  -- Purchase Orders & Hutang Supplier
  INSERT INTO purchase_orders (id, po_number, supplier_id, status, total_amount, note, created_by, created_at)
  VALUES
    (1, 'PO-2026-104', 1, 'RECEIVED', 16800000, 'Restok unit MTB Polygon Xtrada 6', 3, d15_iso),
    (2, 'PO-2026-105', 2, 'RECEIVED', 11650000, 'Restok unit United Trifold 8S', 3, d10_iso),
    (3, 'PO-2026-106', 3, 'ORDERED', 4700000, 'Pemesanan ulang Rantai Shimano HG54 (20 pcs)', 3, d1_iso);

  INSERT INTO purchase_order_lines (po_id, product_id, qty_ordered, qty_received, buy_price)
  VALUES
    (1, 1, 3, 3, 5600000),
    (2, 2, 3, 3, 3450000),
    (3, 5, 20, 0, 235000);

  INSERT INTO payables (supplier_id, po_id, po_number, total_amount, paid_amount, due_date, status, created_at)
  VALUES
    (1, 1, 'PO-2026-104', 16800000, 0, p15_iso, 'BELUM_LUNAS', d15_iso),
    (2, 2, 'PO-2026-105', 11650000, 0, p20_iso, 'BELUM_LUNAS', d10_iso);

  -- Shift Kasir Aktif (Budi Santoso)
  INSERT INTO cash_shifts (id, cashier_id, cashier_name, opening_cash, status, opened_at)
  VALUES (1, 1, 'Budi Santoso', 1500000, 'OPEN', h4_iso);

  -- Counter Invoice
  INSERT INTO invoice_counters (year, last_seq) VALUES (wib_year, 843);

  -- Penjualan Historis
  INSERT INTO sales (
    id, invoice_no, idempotency_key, cashier_id, cashier_name, shift_id,
    customer_id, customer_name, customer_category_code,
    subtotal, discount_total, manual_discount, taxable, ppn, total,
    paid_amount, change_due, status, pricing_snapshot, created_at
  ) VALUES
    (1, 'INV-' || wib_year || '-790', 'seed-790', 1, 'Budi Santoso', 1, 1, 'Toko Sepeda Nusantara', 'RESELLER', 10500000, 0, 0, 10500000, 0, 10500000, 0, 0, 'SELESAI', '{}', d32_iso),
    (2, 'INV-' || wib_year || '-838', 'seed-838', 2, 'Siti Rahayu', 1, 2, 'Bengkel Maju Jaya', 'BENGKEL', 3700000, 0, 0, 3700000, 0, 3700000, 0, 0, 'SELESAI', '{}', d18_iso),
    (3, 'INV-' || wib_year || '-840', 'seed-840', 2, 'Siti Rahayu', 1, 4, 'Komunitas Gowes Pagi', 'KOMUNITAS', 6850000, 342500, 0, 6507500, 715825, 7223325, 7223325, 0, 'SELESAI', '{}', d1_iso),
    (4, 'INV-' || wib_year || '-841', 'seed-841', 1, 'Budi Santoso', 1, NULL, 'Umum (Walk-in)', 'UMUM', 2450000, 0, 0, 2450000, 0, 2450000, 2450000, 0, 'SELESAI', '{}', h2_iso),
    (5, 'INV-' || wib_year || '-843', 'seed-843', 3, 'Agus Wijaya', 1, NULL, 'Umum (Walk-in)', 'UMUM', 875000, 0, 0, 875000, 0, 875000, 875000, 0, 'DIBATALKAN', '{}', h3_iso);

  INSERT INTO sale_lines (sale_id, product_id, sku, product_name, product_scope, qty, returned_qty, unit_price, cogs_unit, discount_amount, discount_source, line_total)
  VALUES
    (1, 2, 'FLD-UNT-008', 'United Trifold 8S', 'UNIT', 3, 0, 3500000, 3450000, 0, NULL, 10500000),
    (2, 8, 'SPR-SHM-200', 'Rem Cakram Hidrolik MT200', 'SPAREPART', 7, 0, 585000, 420000, 395000, 'KATEGORI', 3700000),
    (3, 1, 'MTB-PLG-006', 'Polygon Xtrada 6', 'UNIT', 1, 0, 6850000, 5600000, 342500, 'KATEGORI', 6507500),
    (4, 4, 'AKS-PCF-012', 'Helm Pacific Aero', 'AKSESORIS', 4, 0, 285000, 195000, 0, NULL, 1140000),
    (4, 6, 'AKS-CTY-009', 'Lampu LED Cateye Volt', 'AKSESORIS', 5, 0, 245000, 150000, 0, NULL, 1225000),
    (5, 8, 'SPR-SHM-200', 'Rem Cakram Hidrolik MT200', 'SPAREPART', 1, 0, 585000, 420000, 0, NULL, 585000);

  INSERT INTO sale_payments (sale_id, method, amount, created_at)
  VALUES
    (3, 'QRIS', 7223325, d1_iso),
    (4, 'TUNAI', 2450000, h2_iso);

  INSERT INTO receivables (id, customer_id, sale_id, invoice_no, total_amount, paid_amount, due_date, status, created_at)
  VALUES
    (1, 1, 1, 'INV-' || wib_year || '-790', 10500000, 0, d2_iso, 'TERLAMBAT', d32_iso),
    (2, 2, 2, 'INV-' || wib_year || '-838', 3700000, 0, d4_iso, 'TERLAMBAT', d18_iso);

  -- Keranjang ditahan (Pending)
  INSERT INTO held_carts (ref_code, cashier_id, cashier_name, customer_id, customer_name, manual_discount, items_json, created_at)
  VALUES ('INV-' || wib_year || '-842', 2, 'Siti Rahayu', 3, 'Hendra Wijaya', 0, '[{"productId":2,"qty":1},{"productId":4,"qty":1}]', h25_iso);

  -- Buku Kas & Keuangan (6 bulan terakhir + hari ini)
  INSERT INTO finance_entries (entry_date, type, category, account, amount, description, ref_type, ref_id, created_by, created_at)
  VALUES
    (d150_iso, 'PEMASUKAN', 'Penjualan Unit', 'BANK', 78500000, 'Akumulasi Penjualan Bulan Lalu (-5)', 'Seed', 'SEED', 1, d150_iso),
    (d150_iso, 'PENGELUARAN', 'Pembelian Supplier', 'BANK', 52000000, 'Restok Sepeda & Sparepart (-5)', 'Seed', 'SEED', 1, d150_iso),
    (d120_iso, 'PEMASUKAN', 'Penjualan Unit', 'BANK', 94200000, 'Akumulasi Penjualan Bulan Lalu (-4)', 'Seed', 'SEED', 1, d120_iso),
    (d120_iso, 'PENGELUARAN', 'Pembelian Supplier', 'BANK', 61500000, 'Restok Sepeda & Sparepart (-4)', 'Seed', 'SEED', 1, d120_iso),
    (d90_iso,  'PEMASUKAN', 'Penjualan Unit', 'BANK', 74800000, 'Akumulasi Penjualan Bulan Lalu (-3)', 'Seed', 'SEED', 1, d90_iso),
    (d90_iso,  'PENGELUARAN', 'Pembelian Supplier', 'BANK', 48200000, 'Restok Sepeda & Sparepart (-3)', 'Seed', 'SEED', 1, d90_iso),
    (d60_iso,  'PEMASUKAN', 'Penjualan Unit', 'BANK', 108400000, 'Akumulasi Penjualan Bulan Lalu (-2)', 'Seed', 'SEED', 1, d60_iso),
    (d60_iso,  'PENGELUARAN', 'Pembelian Supplier', 'BANK', 66000000, 'Restok Sepeda & Sparepart (-2)', 'Seed', 'SEED', 1, d60_iso),
    (d30_iso,  'PEMASUKAN', 'Penjualan Unit', 'BANK', 88600000, 'Akumulasi Penjualan Bulan Lalu (-1)', 'Seed', 'SEED', 1, d30_iso),
    (d30_iso,  'PENGELUARAN', 'Pembelian Supplier', 'BANK', 54000000, 'Restok Sepeda & Sparepart (-1)', 'Seed', 'SEED', 1, d30_iso),
    (d1_iso,   'PEMASUKAN', 'Penjualan Unit', 'QRIS', 7223325, 'Penjualan QRIS INV-' || wib_year || '-840 — Komunitas Gowes Pagi', 'Seed', 'SEED', 1, d1_iso),
    (d1_iso,   'PEMASUKAN', 'Servis & Sparepart', 'KAS', 2716675, 'Servis Tune-up & Ganti Ban Dalam (6 unit)', 'Seed', 'SEED', 1, d1_iso),
    (d1_iso,   'PENGELUARAN', 'Operasional Toko', 'BANK', 810000, 'Tagihan Listrik & Internet Toko Bulan November', 'Seed', 'SEED', 1, d1_iso),
    (d1_iso,   'PENGELUARAN', 'Pembelian Supplier', 'BANK', 4430000, 'Restok Ban & Kabel Rem — CV Shimano Parts', 'Seed', 'SEED', 1, d1_iso),
    (h2_iso,   'PEMASUKAN', 'Penjualan Unit', 'KAS', 7010000, 'Penjualan Polygon Xtrada 6 & Aksesoris', 'Seed', 'SEED', 1, h2_iso),
    (h15_iso,  'PEMASUKAN', 'Penjualan Sparepart', 'KAS', 2450000, 'Penjualan Tunai INV-' || wib_year || '-841 — Umum', 'Seed', 'SEED', 1, h15_iso),
    (h3_iso,   'PENGELUARAN', 'Pembelian Supplier', 'BANK', 5200000, 'Pembayaran PO-2026-104 (PT Insera Sena)', 'Seed', 'SEED', 1, h3_iso),
    (h25_iso,  'PENGELUARAN', 'Listrik & Internet', 'KAS', 460000, 'Tagihan Internet & Kebersihan Toko', 'Seed', 'SEED', 1, h25_iso);

  -- Draft Stock Opname
  INSERT INTO stock_opnames (id, code, status, note, created_by, created_by_name, created_at)
  VALUES (1, 'OPN-2026-12', 'DRAFT', 'Opname berkala rak sepeda dan aksesoris', 3, 'Agus Wijaya', h1_iso);

  INSERT INTO stock_opname_lines (opname_id, product_id, system_qty, physical_qty, diff_qty, note)
  VALUES
    (1, 1, 8, 8, 0, ''),
    (1, 3, 2, 2, 0, ''),
    (1, 4, 18, 16, -2, '2 pcs display rusak kemasan'),
    (1, 6, 14, 13, -1, 'Selisih hitung rak aksesoris');

  -- Notifikasi Awal
  INSERT INTO notifications (type, title, message, link_path, dedup_key, read_at, created_at)
  VALUES
    ('STOK_HABIS', 'Stok Habis: Rantai Shimano HG54', 'SKU SPR-SHM-054 mencapai 0 pcs (minimum stok 5 pcs) setelah penjualan terakhir di Kasir.', '/stok', 'stock-out-5', NULL, h05_iso),
    ('PIUTANG_JATUH_TEMPO', 'Piutang Jatuh Tempo: Toko Sepeda Nusantara', 'Tagihan INV-' || wib_year || '-790 sebesar Rp 10.500.000 (termin 30 hari) telah melewati jatuh tempo.', '/pelanggan', 'receivable-overdue-1', NULL, h3_iso),
    ('STOK_MENIPIS', 'Stok Menipis: Thrill Ardent 2.0', 'Sisa 2 unit di gudang (di bawah batas minimum 3 unit).', '/stok', 'stock-low-3', NULL, h1_iso),
    ('VOID_RETUR', 'Pembatalan Transaksi INV-' || wib_year || '-843', 'Kasir Agus Wijaya membatalkan transaksi senilai Rp 875.000 dengan persetujuan supervisor.', '/riwayat-transaksi', 'void-sale-5', NULL, h2_iso),
    ('SELISIH_KAS', 'Tutup Shift Kasir Kemarin Selesai', 'Shift Siti Rahayu ditutup dengan selisih kas Rp 0 (sesuai expected cash Rp 4.820.000).', '/riwayat-transaksi', 'seed-shift-ok', d1_iso, d1_iso);
END $$;

-- -------------------------
-- 4. SINKRONISASI SEQUENCE SERIAL
-- -------------------------

SELECT setval(pg_get_serial_sequence('users', 'id'), COALESCE((SELECT MAX(id) FROM users), 1), true);
SELECT setval(pg_get_serial_sequence('sessions', 'id'), COALESCE((SELECT MAX(id) FROM sessions), 1), true);
SELECT setval(pg_get_serial_sequence('audit_logs', 'id'), COALESCE((SELECT MAX(id) FROM audit_logs), 1), true);
SELECT setval(pg_get_serial_sequence('products', 'id'), COALESCE((SELECT MAX(id) FROM products), 1), true);
SELECT setval(pg_get_serial_sequence('price_history', 'id'), COALESCE((SELECT MAX(id) FROM price_history), 1), true);
SELECT setval(pg_get_serial_sequence('stock_movements', 'id'), COALESCE((SELECT MAX(id) FROM stock_movements), 1), true);
SELECT setval(pg_get_serial_sequence('stock_opnames', 'id'), COALESCE((SELECT MAX(id) FROM stock_opnames), 1), true);
SELECT setval(pg_get_serial_sequence('stock_opname_lines', 'id'), COALESCE((SELECT MAX(id) FROM stock_opname_lines), 1), true);
SELECT setval(pg_get_serial_sequence('suppliers', 'id'), COALESCE((SELECT MAX(id) FROM suppliers), 1), true);
SELECT setval(pg_get_serial_sequence('purchase_orders', 'id'), COALESCE((SELECT MAX(id) FROM purchase_orders), 1), true);
SELECT setval(pg_get_serial_sequence('purchase_order_lines', 'id'), COALESCE((SELECT MAX(id) FROM purchase_order_lines), 1), true);
SELECT setval(pg_get_serial_sequence('batch_discount_tiers', 'id'), COALESCE((SELECT MAX(id) FROM batch_discount_tiers), 1), true);
SELECT setval(pg_get_serial_sequence('customers', 'id'), COALESCE((SELECT MAX(id) FROM customers), 1), true);
SELECT setval(pg_get_serial_sequence('cash_shifts', 'id'), COALESCE((SELECT MAX(id) FROM cash_shifts), 1), true);
SELECT setval(pg_get_serial_sequence('sales', 'id'), COALESCE((SELECT MAX(id) FROM sales), 1), true);
SELECT setval(pg_get_serial_sequence('sale_lines', 'id'), COALESCE((SELECT MAX(id) FROM sale_lines), 1), true);
SELECT setval(pg_get_serial_sequence('sale_payments', 'id'), COALESCE((SELECT MAX(id) FROM sale_payments), 1), true);
SELECT setval(pg_get_serial_sequence('sale_returns', 'id'), COALESCE((SELECT MAX(id) FROM sale_returns), 1), true);
SELECT setval(pg_get_serial_sequence('held_carts', 'id'), COALESCE((SELECT MAX(id) FROM held_carts), 1), true);
SELECT setval(pg_get_serial_sequence('finance_entries', 'id'), COALESCE((SELECT MAX(id) FROM finance_entries), 1), true);
SELECT setval(pg_get_serial_sequence('receivables', 'id'), COALESCE((SELECT MAX(id) FROM receivables), 1), true);
SELECT setval(pg_get_serial_sequence('payables', 'id'), COALESCE((SELECT MAX(id) FROM payables), 1), true);
SELECT setval(pg_get_serial_sequence('settlement_payments', 'id'), COALESCE((SELECT MAX(id) FROM settlement_payments), 1), true);
SELECT setval(pg_get_serial_sequence('notifications', 'id'), COALESCE((SELECT MAX(id) FROM notifications), 1), true);
