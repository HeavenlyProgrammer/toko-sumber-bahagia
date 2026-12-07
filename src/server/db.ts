import { Pool, types, type PoolClient } from 'pg';
import { DomainError } from './errors';

// Parse PostgreSQL INT8 / BIGINT (OID 20) & NUMERIC (OID 1700) into JS numbers
// so monetary amounts, COUNT(*), and SUM(...) preserve numeric types.
types.setTypeParser(20, (val: string) => Number(val));
types.setTypeParser(1700, (val: string) => Number(val));

export interface DbClient {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<T[]>;
  queryOne<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<T | undefined>;
  execute(
    sql: string,
    params?: unknown[],
  ): Promise<{ rowCount: number; rows: Record<string, unknown>[] }>;
}

interface InternalTxClient extends DbClient {
  readonly __isTxClient: true;
}

function shouldUseSsl(connectionString: string): boolean {
  const lower = connectionString.toLowerCase();
  if (lower.includes('sslmode=disable')) return false;
  if (lower.includes('localhost') || lower.includes('127.0.0.1')) return false;
  return true;
}

let cachedPool: Pool | null = null;
let cachedConnStr: string | null = null;

export function hasDatabaseUrl(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

function normalizeConnectionString(raw: string): string {
  let s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  if (s.startsWith('//')) {
    s = `postgresql:${s}`;
  }
  return s;
}

export function getPool(): Pool {
  const rawConnStr = process.env.DATABASE_URL?.trim();
  if (!rawConnStr) {
    throw new DomainError(
      'INTERNAL',
      'DATABASE_URL belum dikonfigurasi pada environment variable server.',
      500,
    );
  }
  const connStr = normalizeConnectionString(rawConnStr);
  if (!cachedPool || cachedConnStr !== connStr) {
    cachedConnStr = connStr;
    cachedPool = new Pool({
      connectionString: connStr,
      ssl: shouldUseSsl(connStr) ? { rejectUnauthorized: false } : false,
      max: process.env.VERCEL ? 5 : 10,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
    });
    cachedPool.on('error', (err) => {
      console.error('Unexpected PostgreSQL pool error:', err);
    });
  }
  return cachedPool;
}

function createClientAdapter(runner: Pool | PoolClient): DbClient {
  return {
    async query<T extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params: unknown[] = [],
    ): Promise<T[]> {
      const res = await runner.query(sql, params);
      return res.rows as T[];
    },
    async queryOne<T extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params: unknown[] = [],
    ): Promise<T | undefined> {
      const res = await runner.query(sql, params);
      return res.rows[0] as T | undefined;
    },
    async execute(sql: string, params: unknown[] = []) {
      const res = await runner.query(sql, params);
      return {
        rowCount: res.rowCount ?? 0,
        rows: res.rows as Record<string, unknown>[],
      };
    },
  };
}

export const db: DbClient = {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    return createClientAdapter(getPool()).query<T>(sql, params);
  },
  queryOne<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T | undefined> {
    return createClientAdapter(getPool()).queryOne<T>(sql, params);
  },
  execute(sql: string, params: unknown[] = []) {
    return createClientAdapter(getPool()).execute(sql, params);
  },
};

function isTxClient(client?: DbClient): client is InternalTxClient {
  return Boolean(client && '__isTxClient' in client && (client as InternalTxClient).__isTxClient);
}

export async function withTransaction<T>(
  fn: (tx: DbClient) => Promise<T>,
  existingClient?: DbClient,
): Promise<T> {
  if (isTxClient(existingClient)) {
    return fn(existingClient);
  }
  const client = await getPool().connect();
  const baseAdapter = createClientAdapter(client);
  const txClient: InternalTxClient = {
    __isTxClient: true,
    query: baseAdapter.query,
    queryOne: baseAdapter.queryOne,
    execute: baseAdapter.execute,
  };

  try {
    await client.query('BEGIN');
    const result = await fn(txClient);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {
      // ignore rollback errors
    });
    throw err;
  } finally {
    client.release();
  }
}

export const SCHEMA_SQL = `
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
`;

export async function initSchema(): Promise<void> {
  const pool = getPool();
  await pool.query(SCHEMA_SQL);
}
