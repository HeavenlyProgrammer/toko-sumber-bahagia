var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/server/errors.ts
var DomainError;
var init_errors = __esm({
  "src/server/errors.ts"() {
    DomainError = class _DomainError extends Error {
      constructor(code, message, status) {
        super(message);
        this.name = "DomainError";
        this.code = code;
        this.status = status ?? _DomainError.defaultStatus(code);
      }
      static defaultStatus(code) {
        switch (code) {
          case "UNAUTHORIZED":
            return 401;
          case "FORBIDDEN":
            return 403;
          case "NOT_FOUND":
            return 404;
          case "CONFLICT":
          case "DUPLICATE_SKU":
          case "INSUFFICIENT_STOCK":
            return 409;
          case "LOCKED":
            return 423;
          case "INTERNAL":
            return 500;
          case "BELOW_COST":
          case "MANUAL_OVER_LIMIT":
          case "VALIDATION":
          default:
            return 400;
        }
      }
    };
  }
});

// src/server/db.ts
function shouldUseSsl(connectionString) {
  const lower = connectionString.toLowerCase();
  if (lower.includes("sslmode=disable")) return false;
  if (lower.includes("localhost") || lower.includes("127.0.0.1")) return false;
  return true;
}
function hasDatabaseUrl() {
  return Boolean(process.env.DATABASE_URL?.trim());
}
function normalizeConnectionString(raw) {
  let s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"') || s.startsWith("'") && s.endsWith("'")) {
    s = s.slice(1, -1).trim();
  }
  if (s.startsWith("//")) {
    s = `postgresql:${s}`;
  }
  return s;
}
function getPool() {
  const rawConnStr = process.env.DATABASE_URL?.trim();
  if (!rawConnStr) {
    throw new DomainError(
      "INTERNAL",
      "DATABASE_URL belum dikonfigurasi pada environment variable server.",
      500
    );
  }
  const connStr = normalizeConnectionString(rawConnStr);
  if (!cachedPool || cachedConnStr !== connStr) {
    cachedConnStr = connStr;
    cachedPool = new import_pg.Pool({
      connectionString: connStr,
      ssl: shouldUseSsl(connStr) ? { rejectUnauthorized: false } : false,
      max: process.env.VERCEL ? 5 : 10,
      idleTimeoutMillis: 2e4,
      connectionTimeoutMillis: 1e4
    });
    cachedPool.on("error", (err) => {
      console.error("Unexpected PostgreSQL pool error:", err);
    });
  }
  return cachedPool;
}
function createClientAdapter(runner) {
  return {
    async query(sql, params = []) {
      const res = await runner.query(sql, params);
      return res.rows;
    },
    async queryOne(sql, params = []) {
      const res = await runner.query(sql, params);
      return res.rows[0];
    },
    async execute(sql, params = []) {
      const res = await runner.query(sql, params);
      return {
        rowCount: res.rowCount ?? 0,
        rows: res.rows
      };
    }
  };
}
function isTxClient(client) {
  return Boolean(client && "__isTxClient" in client && client.__isTxClient);
}
async function withTransaction(fn, existingClient) {
  if (isTxClient(existingClient)) {
    return fn(existingClient);
  }
  const client = await getPool().connect();
  const baseAdapter = createClientAdapter(client);
  const txClient = {
    __isTxClient: true,
    query: baseAdapter.query,
    queryOne: baseAdapter.queryOne,
    execute: baseAdapter.execute
  };
  try {
    await client.query("BEGIN");
    const result = await fn(txClient);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {
    });
    throw err;
  } finally {
    client.release();
  }
}
async function initSchema() {
  const pool = getPool();
  await pool.query(SCHEMA_SQL);
}
var import_pg, cachedPool, cachedConnStr, db, SCHEMA_SQL;
var init_db = __esm({
  "src/server/db.ts"() {
    import_pg = require("pg");
    init_errors();
    import_pg.types.setTypeParser(20, (val) => Number(val));
    import_pg.types.setTypeParser(1700, (val) => Number(val));
    cachedPool = null;
    cachedConnStr = null;
    db = {
      query(sql, params = []) {
        return createClientAdapter(getPool()).query(sql, params);
      },
      queryOne(sql, params = []) {
        return createClientAdapter(getPool()).queryOne(sql, params);
      },
      execute(sql, params = []) {
        return createClientAdapter(getPool()).execute(sql, params);
      }
    };
    SCHEMA_SQL = `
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
  }
});

// src/shared/rbac.ts
function can(role, permission) {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}
var ROLE_PERMISSIONS;
var init_rbac = __esm({
  "src/shared/rbac.ts"() {
    ROLE_PERMISSIONS = {
      OWNER: [
        "dashboard:read",
        "sale:create",
        "sale:read",
        "sale:void",
        "sale:return",
        "shift:manage",
        "product:read",
        "product:write",
        "product:price:update",
        "stock:read",
        "stock:adjust",
        "stock:opname",
        "supplier:read",
        "supplier:write",
        "po:manage",
        "customer:read",
        "customer:write",
        "finance:read",
        "finance:write",
        "report:read",
        "report:export",
        "notification:read",
        "settings:read",
        "settings:write",
        "staff:manage",
        "audit:read",
        "override:below_cost"
      ],
      ADMIN: [
        "dashboard:read",
        "sale:read",
        "sale:void",
        "sale:return",
        "product:read",
        "product:write",
        "product:price:update",
        "stock:read",
        "stock:adjust",
        "supplier:read",
        "supplier:write",
        "po:manage",
        "customer:read",
        "customer:write",
        "finance:read",
        "report:read",
        "report:export",
        "notification:read",
        "settings:read",
        "settings:write",
        "audit:read"
      ],
      KASIR: [
        "dashboard:read",
        "sale:create",
        "sale:read",
        "shift:manage",
        "product:read",
        "stock:read",
        "customer:read",
        "customer:write",
        "notification:read"
      ],
      GUDANG: [
        "dashboard:read",
        "product:read",
        "product:write",
        "stock:read",
        "stock:adjust",
        "stock:opname",
        "supplier:read",
        "po:manage",
        "notification:read"
      ],
      KEUANGAN: [
        "dashboard:read",
        "sale:read",
        "supplier:read",
        "customer:read",
        "finance:read",
        "finance:write",
        "report:read",
        "report:export",
        "notification:read"
      ]
    };
  }
});

// src/server/auth.ts
function hashSecret(raw) {
  const salt = import_crypto.default.randomBytes(16).toString("hex");
  const derived = import_crypto.default.scryptSync(raw, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}
function verifySecret(raw, storedHash) {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, expectedHex] = storedHash.split(":");
  if (!salt || !expectedHex) return false;
  const actualBuf = import_crypto.default.scryptSync(raw, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  return import_crypto.default.timingSafeEqual(actualBuf, expectedBuf);
}
function hashToken(token) {
  return import_crypto.default.createHash("sha256").update(token).digest("hex");
}
async function needsInitialSetup() {
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
    return false;
  }
  const owner = await db.queryOne(
    `SELECT id, password_hash FROM users WHERE role = 'OWNER' AND active = 1 ORDER BY id ASC LIMIT 1`
  );
  if (!owner) return true;
  return !owner.password_hash;
}
async function claimInitialOwnerPassword(password, supervisorPin) {
  if (!await needsInitialSetup()) {
    throw new DomainError("CONFLICT", "Akun Owner sudah diaktifkan sebelumnya.");
  }
  const owner = await db.queryOne(
    `SELECT id, name, email, role, avatar_url FROM users WHERE role = 'OWNER' AND active = 1 ORDER BY id ASC LIMIT 1`
  );
  if (!owner) {
    throw new DomainError("NOT_FOUND", "Data Owner tidak ditemukan.");
  }
  const pwHash = hashSecret(password);
  const pinHash = hashSecret(supervisorPin);
  await withTransaction(async (tx) => {
    await tx.execute(
      `UPDATE users SET password_hash = $1, supervisor_pin_hash = $2, failed_attempts = 0, locked_until = NULL WHERE id = $3`,
      [pwHash, pinHash, owner.id]
    );
  });
  return {
    id: owner.id,
    name: owner.name,
    email: owner.email,
    role: owner.role,
    avatarUrl: owner.avatar_url
  };
}
async function authenticateUser(email, password) {
  const normalizedEmail = email.trim().toLowerCase();
  const row = await db.queryOne(
    `SELECT id, name, email, role, password_hash, avatar_url, active, failed_attempts, locked_until FROM users WHERE LOWER(email) = $1`,
    [normalizedEmail]
  );
  if (!row || !row.active) {
    throw new DomainError("UNAUTHORIZED", "Email atau kata sandi salah.");
  }
  const now = Date.now();
  if (row.locked_until && new Date(row.locked_until).getTime() > now) {
    const minsLeft = Math.ceil((new Date(row.locked_until).getTime() - now) / 6e4);
    throw new DomainError(
      "LOCKED",
      `Akun terkunci sementara karena terlalu banyak percobaan gagal. Coba lagi dalam ${minsLeft} menit.`
    );
  }
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  const validViaEnv = Boolean(envPasscode && row.role === "OWNER" && password === envPasscode);
  const validViaHash = verifySecret(password, row.password_hash);
  if (!validViaEnv && !validViaHash) {
    const nextAttempts = (row.failed_attempts ?? 0) + 1;
    if (nextAttempts >= MAX_FAILED_ATTEMPTS) {
      const lockUntil = new Date(now + LOCK_DURATION_MS).toISOString();
      await db.execute(
        `UPDATE users SET failed_attempts = $1, locked_until = $2 WHERE id = $3`,
        [nextAttempts, lockUntil, row.id]
      );
      throw new DomainError(
        "LOCKED",
        "Akun terkunci otomatis 15 menit setelah 5 kali percobaan gagal."
      );
    } else {
      await db.execute(`UPDATE users SET failed_attempts = $1 WHERE id = $2`, [nextAttempts, row.id]);
      throw new DomainError(
        "UNAUTHORIZED",
        `Email atau kata sandi salah (${nextAttempts}/${MAX_FAILED_ATTEMPTS}).`
      );
    }
  }
  await db.execute(`UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = $1`, [row.id]);
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    avatarUrl: row.avatar_url
  };
}
async function createSession(userId) {
  const now = /* @__PURE__ */ new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DURATION_MS).toISOString();
  const rawToken = import_crypto.default.randomBytes(32).toString("base64url");
  await db.execute(`DELETE FROM sessions WHERE expires_at < $1`, [now.toISOString()]);
  await db.execute(
    `INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES ($1, $2, $3, $4)`,
    [hashToken(rawToken), userId, expiresAt, now.toISOString()]
  );
  return { rawToken, expiresAt };
}
async function getSessionUser(rawToken) {
  if (!rawToken) return null;
  const row = await db.queryOne(
    `
      SELECT u.id, u.name, u.email, u.role, u.avatar_url
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > $2 AND u.active = 1
    `,
    [hashToken(rawToken), (/* @__PURE__ */ new Date()).toISOString()]
  );
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    avatarUrl: row.avatar_url
  };
}
async function revokeSession(rawToken) {
  if (!rawToken) return;
  await db.execute(`DELETE FROM sessions WHERE token_hash = $1`, [hashToken(rawToken)]);
}
async function verifySupervisorPin(pin, byUserId, client = db) {
  const now = Date.now();
  const rec = pinFails.get(byUserId);
  if (rec && rec.lockedUntil > now) {
    throw new DomainError("LOCKED", "Terlalu banyak PIN salah. Coba lagi dalam 15 menit.");
  }
  const supervisors = await client.query(
    `SELECT id, name, email, role, avatar_url, supervisor_pin_hash FROM users WHERE role IN ('OWNER', 'ADMIN') AND active = 1 AND supervisor_pin_hash IS NOT NULL`
  );
  for (const sup of supervisors) {
    if (verifySecret(pin, sup.supervisor_pin_hash)) {
      pinFails.delete(byUserId);
      return {
        id: sup.id,
        name: sup.name,
        email: sup.email,
        role: sup.role,
        avatarUrl: sup.avatar_url
      };
    }
  }
  const count = (rec && rec.lockedUntil === 0 ? rec.count : 0) + 1;
  pinFails.set(byUserId, {
    count,
    lockedUntil: count >= MAX_FAILED_ATTEMPTS ? now + LOCK_DURATION_MS : 0
  });
  return null;
}
function extractTokenFromRequest(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieToken = req.cookies?.sb_session;
  if (typeof cookieToken === "string" && cookieToken.length > 0) {
    return cookieToken;
  }
  return void 0;
}
function requireAuth(req, _res, next) {
  const token = extractTokenFromRequest(req);
  getSessionUser(token).then((user) => {
    if (!user) {
      next(
        new DomainError("UNAUTHORIZED", "Sesi tidak valid atau telah berakhir. Silakan masuk kembali.")
      );
      return;
    }
    req.user = user;
    req.sessionToken = token;
    next();
  }).catch(next);
}
function requirePermission(permission) {
  return (req, _res, next) => {
    if (!req.user) {
      next(new DomainError("UNAUTHORIZED", "Silakan masuk terlebih dahulu."));
      return;
    }
    if (!can(req.user.role, permission)) {
      next(new DomainError("FORBIDDEN", "Anda tidak memiliki izin untuk melakukan tindakan ini."));
      return;
    }
    next();
  };
}
var import_crypto, SESSION_DURATION_MS, LOCK_DURATION_MS, MAX_FAILED_ATTEMPTS, pinFails;
var init_auth = __esm({
  "src/server/auth.ts"() {
    import_crypto = __toESM(require("crypto"), 1);
    init_db();
    init_errors();
    init_rbac();
    SESSION_DURATION_MS = 12 * 60 * 60 * 1e3;
    LOCK_DURATION_MS = 15 * 60 * 1e3;
    MAX_FAILED_ATTEMPTS = 5;
    pinFails = /* @__PURE__ */ new Map();
  }
});

// src/shared/money.ts
function percentBps(amount, bps) {
  const a = Math.round(amount);
  const b = Math.round(bps);
  if (a <= 0 || b <= 0) return 0;
  return Math.floor((a * b + 5e3) / 1e4);
}
var init_money = __esm({
  "src/shared/money.ts"() {
  }
});

// src/shared/pricing.ts
function matchesDiscountScope(productScope, ruleScope) {
  if (ruleScope === "ALL") return true;
  if (ruleScope === "UNIT") return productScope === "UNIT";
  if (ruleScope === "SPAREPART") return productScope === "SPAREPART";
  if (ruleScope === "SPAREPART_AKSESORIS") {
    return productScope === "SPAREPART" || productScope === "AKSESORIS";
  }
  return false;
}
function priceCart(input, rules = DEFAULT_PRICING_RULES) {
  const warnings = /* @__PURE__ */ new Set();
  const catRule = rules.customerCategories.find((c) => c.code === input.customerCategoryCode) ?? rules.customerCategories.find((c) => c.code === "UMUM") ?? DEFAULT_PRICING_RULES.customerCategories[0];
  const baseLines = input.lines.map((line) => {
    const qty = Math.max(0, Math.round(line.qty));
    const unitPrice = Math.max(0, Math.round(line.unitPrice));
    const buyPrice = Math.max(0, Math.round(line.buyPrice));
    const lineSubtotal = unitPrice * qty;
    const categoryBps = matchesDiscountScope(line.productCategory, catRule.scope) ? catRule.baseDiscountBps : 0;
    let batchBps = 0;
    for (const tier of rules.batchTiers) {
      if (!matchesDiscountScope(line.productCategory, tier.scope)) continue;
      if (tier.appliesToCategoryCodes && !tier.appliesToCategoryCodes.includes(catRule.code)) {
        continue;
      }
      if (qty >= tier.minQty && tier.bps > batchBps) {
        batchBps = tier.bps;
      }
    }
    let discountBps = 0;
    let discountSource = null;
    if (batchBps > categoryBps && batchBps > 0) {
      discountBps = batchBps;
      discountSource = "BATCH";
    } else if (categoryBps > 0) {
      discountBps = categoryBps;
      discountSource = "KATEGORI";
    }
    const autoDiscountAmount = percentBps(lineSubtotal, discountBps);
    return {
      ...line,
      qty,
      unitPrice,
      buyPrice,
      lineSubtotal,
      discountBps,
      autoDiscountAmount,
      manualDiscountShare: 0,
      discountAmount: autoDiscountAmount,
      discountSource,
      lineTotal: Math.max(0, lineSubtotal - autoDiscountAmount),
      belowCost: false
    };
  });
  const subtotal = baseLines.reduce((sum, l) => sum + l.lineSubtotal, 0);
  const rawManual = Math.max(0, Math.round(input.manualDiscount ?? 0));
  const maxManualAllowed = percentBps(subtotal, rules.maxManualDiscountBps);
  if (rawManual > maxManualAllowed && rawManual > 0) {
    warnings.add("MANUAL_OVER_LIMIT");
  }
  const remainingTotal = baseLines.reduce((sum, l) => sum + l.lineTotal, 0);
  const requestedManual = Math.min(rawManual, remainingTotal);
  if (requestedManual > 0 && remainingTotal > 0) {
    let allocated = 0;
    let largestIdx = 0;
    let largestVal = -1;
    baseLines.forEach((l, idx) => {
      if (l.lineTotal > largestVal) {
        largestVal = l.lineTotal;
        largestIdx = idx;
      }
      const share = Math.floor(requestedManual * l.lineTotal / remainingTotal);
      l.manualDiscountShare = share;
      allocated += share;
    });
    const remainder = requestedManual - allocated;
    if (remainder > 0 && baseLines[largestIdx]) {
      baseLines[largestIdx].manualDiscountShare += remainder;
    }
  }
  const hasOverride = Boolean(input.override?.by);
  for (const l of baseLines) {
    const floorTotal = l.buyPrice * l.qty;
    const totalLineDiscount = l.autoDiscountAmount + l.manualDiscountShare;
    const proposedTotal = Math.max(0, l.lineSubtotal - totalLineDiscount);
    if (l.qty > 0 && proposedTotal < floorTotal) {
      warnings.add("BELOW_COST");
      l.belowCost = true;
      if (!hasOverride) {
        const maxAllowedDiscount = Math.max(0, l.lineSubtotal - floorTotal);
        l.discountAmount = Math.min(totalLineDiscount, maxAllowedDiscount);
        l.lineTotal = l.lineSubtotal - l.discountAmount;
      } else {
        l.discountAmount = totalLineDiscount;
        l.lineTotal = proposedTotal;
      }
    } else {
      l.discountAmount = totalLineDiscount;
      l.lineTotal = proposedTotal;
    }
  }
  const discountTotal = baseLines.reduce((sum, l) => sum + l.discountAmount, 0);
  const autoDiscountTotal = baseLines.reduce((sum, l) => sum + l.autoDiscountAmount, 0);
  const manualDiscountApplied = Math.max(0, discountTotal - autoDiscountTotal);
  const taxable = Math.max(0, subtotal - discountTotal);
  const ppn = percentBps(taxable, input.ppnBps);
  const total = Math.max(0, taxable + ppn);
  return {
    lines: baseLines,
    subtotal,
    autoDiscountTotal,
    manualDiscountApplied,
    discountTotal,
    taxable,
    ppn,
    total,
    warnings: Array.from(warnings)
  };
}
var DEFAULT_PRICING_RULES;
var init_pricing = __esm({
  "src/shared/pricing.ts"() {
    init_money();
    DEFAULT_PRICING_RULES = {
      maxManualDiscountBps: 500,
      customerCategories: [
        { code: "UMUM", name: "Umum (Walk-in)", kind: "RETAIL", baseDiscountBps: 0, scope: "ALL", creditTermDays: 0, creditLimit: 0 },
        { code: "MEMBER", name: "Member Baru", kind: "LOYALTY", baseDiscountBps: 200, scope: "ALL", creditTermDays: 0, creditLimit: 0 },
        { code: "SILVER", name: "Member Silver", kind: "LOYALTY", baseDiscountBps: 300, scope: "ALL", creditTermDays: 0, creditLimit: 0 },
        { code: "GOLD", name: "Member Gold", kind: "LOYALTY", baseDiscountBps: 500, scope: "ALL", creditTermDays: 0, creditLimit: 0 },
        { code: "PLATINUM", name: "Member Platinum", kind: "LOYALTY", baseDiscountBps: 700, scope: "ALL", creditTermDays: 0, creditLimit: 0 },
        { code: "KOMUNITAS", name: "Klub / Komunitas Sepeda", kind: "COMMUNITY", baseDiscountBps: 500, scope: "ALL", creditTermDays: 0, creditLimit: 0 },
        { code: "PELAJAR", name: "Pelajar / Mahasiswa", kind: "SEGMENT", baseDiscountBps: 300, scope: "SPAREPART_AKSESORIS", creditTermDays: 0, creditLimit: 0 },
        { code: "BENGKEL", name: "Mitra Bengkel / Mekanik", kind: "B2B", baseDiscountBps: 1e3, scope: "SPAREPART", creditTermDays: 14, creditLimit: 1e7 },
        { code: "RESELLER", name: "Reseller / Dealer", kind: "BATCH", baseDiscountBps: 0, scope: "ALL", creditTermDays: 30, creditLimit: 25e6 },
        { code: "INSTANSI", name: "Instansi / Korporat / Sekolah", kind: "B2B", baseDiscountBps: 600, scope: "ALL", creditTermDays: 30, creditLimit: 5e7 },
        { code: "KARYAWAN", name: "Karyawan", kind: "INTERNAL", baseDiscountBps: 1e3, scope: "ALL", creditTermDays: 0, creditLimit: 0 }
      ],
      batchTiers: [
        { name: "Unit 5-9", scope: "UNIT", minQty: 5, bps: 500, appliesToCategoryCodes: ["RESELLER", "INSTANSI"] },
        { name: "Unit 10-24", scope: "UNIT", minQty: 10, bps: 800, appliesToCategoryCodes: ["RESELLER", "INSTANSI"] },
        { name: "Unit >= 25", scope: "UNIT", minQty: 25, bps: 1200, appliesToCategoryCodes: ["RESELLER", "INSTANSI"] },
        { name: "Part/Aks >= 6", scope: "SPAREPART_AKSESORIS", minQty: 6, bps: 300, appliesToCategoryCodes: null },
        { name: "Part/Aks >= 12", scope: "SPAREPART_AKSESORIS", minQty: 12, bps: 600, appliesToCategoryCodes: null },
        { name: "Part/Aks >= 24", scope: "SPAREPART_AKSESORIS", minQty: 24, bps: 1e3, appliesToCategoryCodes: null }
      ]
    };
  }
});

// src/server/seed.ts
async function migrateLegacySeedImages(client) {
  for (const [sku, img] of Object.entries(SKU_IMAGE_MAP)) {
    await client.execute(
      `UPDATE products SET image_url = $1 WHERE sku = $2 AND (image_url IS NULL OR image_url LIKE '%lh3.googleusercontent.com/aida/%' OR image_url LIKE '/images/%.svg')`,
      [img, sku]
    );
  }
  await client.execute(
    `UPDATE users SET avatar_url = $1 WHERE LOWER(email) = 'budi@sumberbahagia.id' AND (avatar_url IS NULL OR avatar_url LIKE '%lh3.googleusercontent.com/aida/%' OR avatar_url LIKE '/images/%.svg')`,
    [AVATAR_BUDI]
  );
  await client.execute(
    `UPDATE users SET avatar_url = $1 WHERE LOWER(email) = 'siti@sumberbahagia.id' AND (avatar_url IS NULL OR avatar_url LIKE '%lh3.googleusercontent.com/aida/%' OR avatar_url LIKE '/images/%.svg')`,
    [AVATAR_SITI]
  );
  await client.execute(
    `UPDATE users SET avatar_url = $1 WHERE LOWER(email) = 'agus@sumberbahagia.id' AND (avatar_url IS NULL OR avatar_url LIKE '%lh3.googleusercontent.com/aida/%' OR avatar_url LIKE '/images/%.svg')`,
    [AVATAR_AGUS]
  );
}
async function seedIfEmpty() {
  const existingSetting = await db.queryOne(
    `SELECT id FROM settings WHERE id = 1`
  );
  if (existingSetting) {
    await migrateLegacySeedImages(db);
    return;
  }
  const now = /* @__PURE__ */ new Date();
  const nowIso = now.toISOString();
  const hoursAgo = (h) => new Date(now.getTime() - h * 36e5).toISOString();
  const daysAgo = (d) => new Date(now.getTime() - d * 864e5).toISOString();
  await withTransaction(async (tx) => {
    await tx.execute(
      `
        INSERT INTO settings (id, store_name, address, phone, ppn_bps, max_manual_discount_bps, timezone, updated_at)
        VALUES (1, 'Toko Sumber Bahagia', 'Jl. Raya Sepeda No. 88, Bandung', '(022) 720-8841', 1100, 500, 'Asia/Jakarta', $1)
      `,
      [nowIso]
    );
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const initialHash = envPasscode ? hashSecret(envPasscode) : null;
    const budiRow = await tx.queryOne(
      `INSERT INTO users (name, email, role, password_hash, supervisor_pin_hash, avatar_url, active, created_at)
       VALUES ('Budi Santoso', 'budi@sumberbahagia.id', 'OWNER', $1, NULL, $2, 1, $3)
       RETURNING id`,
      [initialHash, AVATAR_BUDI, nowIso]
    );
    const sitiRow = await tx.queryOne(
      `INSERT INTO users (name, email, role, password_hash, supervisor_pin_hash, avatar_url, active, created_at)
       VALUES ('Siti Rahayu', 'siti@sumberbahagia.id', 'KASIR', $1, NULL, $2, 1, $3)
       RETURNING id`,
      [initialHash, AVATAR_SITI, nowIso]
    );
    const agusRow = await tx.queryOne(
      `INSERT INTO users (name, email, role, password_hash, supervisor_pin_hash, avatar_url, active, created_at)
       VALUES ('Agus Wijaya', 'agus@sumberbahagia.id', 'GUDANG', $1, NULL, $2, 1, $3)
       RETURNING id`,
      [initialHash, AVATAR_AGUS, nowIso]
    );
    const budiId = budiRow.id;
    const sitiId = sitiRow.id;
    const agusId = agusRow.id;
    await tx.execute(`
      INSERT INTO product_categories (code, name, scope) VALUES
        ('MTB', 'Sepeda Gunung', 'UNIT'),
        ('LIPAT', 'Sepeda Lipat', 'UNIT'),
        ('ROAD', 'Sepeda Road', 'UNIT'),
        ('SPAREPART', 'Sparepart', 'SPAREPART'),
        ('AKSESORIS', 'Aksesoris', 'AKSESORIS')
    `);
    const products = [
      { sku: "MTB-PLG-006", barcode: "8997012001064", name: "Polygon Xtrada 6", cat: "MTB", scope: "UNIT", buy: 56e5, sell: 685e4, min: 3, stock: 8, img: IMG_POLYGON_XTRADA },
      { sku: "FLD-UNT-008", barcode: "8997012003082", name: "United Trifold 8S", cat: "LIPAT", scope: "UNIT", buy: 345e4, sell: 425e4, min: 2, stock: 5, img: IMG_UNITED },
      { sku: "RD-THR-002", barcode: "8997012002023", name: "Thrill Ardent 2.0", cat: "ROAD", scope: "UNIT", buy: 745e4, sell: 89e5, min: 3, stock: 2, img: IMG_THRILL },
      { sku: "AKS-PCF-012", barcode: "8997012004126", name: "Helm Pacific Aero", cat: "AKSESORIS", scope: "AKSESORIS", buy: 195e3, sell: 285e3, min: 5, stock: 18, img: IMG_HELM },
      { sku: "SPR-SHM-054", barcode: "4524667723158", name: "Rantai Shimano HG54", cat: "SPAREPART", scope: "SPAREPART", buy: 235e3, sell: 32e4, min: 5, stock: 0, img: IMG_RANTAI },
      { sku: "AKS-CTY-009", barcode: "4990173031764", name: "Lampu LED Cateye Volt", cat: "AKSESORIS", scope: "AKSESORIS", buy: 15e4, sell: 245e3, min: 4, stock: 14, img: IMG_LAMPU },
      { sku: "MTB-PLG-005", barcode: "8997012001057", name: "Polygon Premier 5", cat: "MTB", scope: "UNIT", buy: 42e5, sell: 515e4, min: 3, stock: 6, img: IMG_POLYGON_PREMIER },
      { sku: "SPR-SHM-200", barcode: "4524667723202", name: "Rem Cakram Hidrolik MT200", cat: "SPAREPART", scope: "SPAREPART", buy: 42e4, sell: 585e3, min: 4, stock: 11, img: IMG_REM }
    ];
    const prodIds = {};
    for (const p of products) {
      const res = await tx.queryOne(
        `
          INSERT INTO products (sku, barcode, name, category_code, scope, buy_price, sell_price, min_stock, on_hand, image_url, active, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11)
          RETURNING id
        `,
        [p.sku, p.barcode, p.name, p.cat, p.scope, p.buy, p.sell, p.min, p.stock, p.img, daysAgo(45)]
      );
      const pid = res.id;
      prodIds[p.sku] = pid;
      if (p.stock > 0) {
        await tx.execute(
          `
            INSERT INTO stock_movements (product_id, qty, type, ref_type, ref_id, note, created_by, created_at)
            VALUES ($1, $2, 'OPNAME', 'InitialSeed', 'SEED-2026', 'Stok awal pembukaan sistem', $3, $4)
          `,
          [pid, p.stock, budiId, daysAgo(45)]
        );
      }
    }
    for (const c of DEFAULT_PRICING_RULES.customerCategories) {
      await tx.execute(
        `
          INSERT INTO customer_categories (code, name, kind, base_discount_bps, scope, credit_term_days, credit_limit, auto_upgrade_rule)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        `,
        [
          c.code,
          c.name,
          c.kind,
          c.baseDiscountBps,
          c.scope,
          c.creditTermDays,
          c.creditLimit,
          c.kind === "LOYALTY" ? JSON.stringify({ auto: true }) : null
        ]
      );
    }
    for (const t of DEFAULT_PRICING_RULES.batchTiers) {
      await tx.execute(
        `
          INSERT INTO batch_discount_tiers (name, scope, min_qty, bps, applies_to_category_codes)
          VALUES ($1, $2, $3, $4, $5)
        `,
        [
          t.name,
          t.scope,
          t.minQty,
          t.bps,
          t.appliesToCategoryCodes ? JSON.stringify(t.appliesToCategoryCodes) : null
        ]
      );
    }
    const cust1 = await tx.queryOne(
      `INSERT INTO customers (name, phone, code, category_code, lifetime_spend_12m, tx_count_12m, credit_limit_override, active, created_at)
       VALUES ('Toko Sepeda Nusantara', '0812-8800-1122', 'RSL-004', 'RESELLER', 118500000, 14, 25000000, 1, $1) RETURNING id`,
      [daysAgo(90)]
    );
    const cust2 = await tx.queryOne(
      `INSERT INTO customers (name, phone, code, category_code, lifetime_spend_12m, tx_count_12m, credit_limit_override, active, created_at)
       VALUES ('Bengkel Maju Jaya', '0856-7721-9040', 'BKL-012', 'BENGKEL', 42300000, 19, 10000000, 1, $1) RETURNING id`,
      [daysAgo(80)]
    );
    const cust3 = await tx.queryOne(
      `INSERT INTO customers (name, phone, code, category_code, lifetime_spend_12m, tx_count_12m, credit_limit_override, active, created_at)
       VALUES ('Hendra Wijaya', '0813-4420-8812', 'MBR-108', 'GOLD', 34800000, 8, NULL, 1, $1) RETURNING id`,
      [daysAgo(70)]
    );
    const cust4 = await tx.queryOne(
      `INSERT INTO customers (name, phone, code, category_code, lifetime_spend_12m, tx_count_12m, credit_limit_override, active, created_at)
       VALUES ('Komunitas Gowes Pagi', '0817-9901-3345', 'KGP-2026', 'KOMUNITAS', 21650000, 6, NULL, 1, $1) RETURNING id`,
      [daysAgo(60)]
    );
    const cust1Id = cust1.id;
    const cust2Id = cust2.id;
    const cust3Id = cust3.id;
    const cust4Id = cust4.id;
    const sup1 = await tx.queryOne(
      `INSERT INTO suppliers (name, category_desc, pic_name, phone, term_days, active, created_at)
       VALUES ('PT Insera Sena (Polygon)', 'Sidoarjo \xB7 Unit Sepeda MTB & Road', 'Hendra Kusuma', '0812-3400-8811', 30, 1, $1) RETURNING id`,
      [daysAgo(120)]
    );
    const sup2 = await tx.queryOne(
      `INSERT INTO suppliers (name, category_desc, pic_name, phone, term_days, active, created_at)
       VALUES ('PT Terang Dunia Internusa (United)', 'Tangerang \xB7 Sepeda Lipat & Aksesoris', 'Dewi Lestari', '0811-9023-4410', 30, 1, $1) RETURNING id`,
      [daysAgo(120)]
    );
    const sup3 = await tx.queryOne(
      `INSERT INTO suppliers (name, category_desc, pic_name, phone, term_days, active, created_at)
       VALUES ('CV Shimano Parts Nusantara', 'Jakarta Barat \xB7 Rantai, Rem, Groupset', 'Rudi Hartono', '0813-8872-1900', 14, 1, $1) RETURNING id`,
      [daysAgo(120)]
    );
    await tx.execute(
      `INSERT INTO suppliers (name, category_desc, pic_name, phone, term_days, active, created_at)
       VALUES ('UD Makmur Jaya Aksesoris', 'Bandung \xB7 Helm, Lampu LED, Gembok', 'Yanti Suryani', '0852-2190-5501', 0, 1, $1)`,
      [daysAgo(120)]
    );
    const sup1Id = sup1.id;
    const sup2Id = sup2.id;
    const sup3Id = sup3.id;
    const po1 = await tx.queryOne(
      `INSERT INTO purchase_orders (po_number, supplier_id, status, total_amount, note, created_by, created_at)
       VALUES ('PO-2026-104', $1, 'RECEIVED', 16800000, 'Restok unit MTB Polygon Xtrada 6', $2, $3) RETURNING id`,
      [sup1Id, agusId, daysAgo(15)]
    );
    const po2 = await tx.queryOne(
      `INSERT INTO purchase_orders (po_number, supplier_id, status, total_amount, note, created_by, created_at)
       VALUES ('PO-2026-105', $1, 'RECEIVED', 11650000, 'Restok unit United Trifold 8S', $2, $3) RETURNING id`,
      [sup2Id, agusId, daysAgo(10)]
    );
    const po3 = await tx.queryOne(
      `INSERT INTO purchase_orders (po_number, supplier_id, status, total_amount, note, created_by, created_at)
       VALUES ('PO-2026-106', $1, 'ORDERED', 4700000, 'Pemesanan ulang Rantai Shimano HG54 (20 pcs)', $2, $3) RETURNING id`,
      [sup3Id, agusId, daysAgo(1)]
    );
    await tx.execute(
      `
        INSERT INTO purchase_order_lines (po_id, product_id, qty_ordered, qty_received, buy_price)
        VALUES
          ($1, $4, 3, 3, 5600000),
          ($2, $5, 3, 3, 3450000),
          ($3, $6, 20, 0, 235000)
      `,
      [
        po1.id,
        po2.id,
        po3.id,
        prodIds["MTB-PLG-006"],
        prodIds["FLD-UNT-008"],
        prodIds["SPR-SHM-054"]
      ]
    );
    await tx.execute(
      `
        INSERT INTO payables (supplier_id, po_id, po_number, total_amount, paid_amount, due_date, status, created_at)
        VALUES
          ($1, $2, 'PO-2026-104', 16800000, 0, $3, 'BELUM_LUNAS', $4),
          ($5, $6, 'PO-2026-105', 11650000, 0, $7, 'BELUM_LUNAS', $8)
      `,
      [
        sup1Id,
        po1.id,
        new Date(now.getTime() + 15 * 864e5).toISOString(),
        daysAgo(15),
        sup2Id,
        po2.id,
        new Date(now.getTime() + 20 * 864e5).toISOString(),
        daysAgo(10)
      ]
    );
    const shiftRow = await tx.queryOne(
      `
        INSERT INTO cash_shifts (cashier_id, cashier_name, opening_cash, status, opened_at)
        VALUES ($1, 'Budi Santoso', 1500000, 'OPEN', $2)
        RETURNING id
      `,
      [budiId, hoursAgo(4)]
    );
    const shiftId = shiftRow.id;
    const wibYear = new Date(Date.now() + 7 * 36e5).getUTCFullYear();
    await tx.execute(`INSERT INTO invoice_counters (year, last_seq) VALUES ($1, 843)`, [wibYear]);
    const salesSeed = [
      { inv: `INV-${wibYear}-790`, key: "seed-790", cid: cust1Id, cname: "Toko Sepeda Nusantara", ccat: "RESELLER", cashierId: budiId, cashierName: "Budi Santoso", sub: 105e5, disc: 0, tax: 105e5, ppn: 0, total: 105e5, paid: 0, status: "SELESAI", at: daysAgo(32) },
      { inv: `INV-${wibYear}-838`, key: "seed-838", cid: cust2Id, cname: "Bengkel Maju Jaya", ccat: "BENGKEL", cashierId: sitiId, cashierName: "Siti Rahayu", sub: 37e5, disc: 0, tax: 37e5, ppn: 0, total: 37e5, paid: 0, status: "SELESAI", at: daysAgo(18) },
      { inv: `INV-${wibYear}-840`, key: "seed-840", cid: cust4Id, cname: "Komunitas Gowes Pagi", ccat: "KOMUNITAS", cashierId: sitiId, cashierName: "Siti Rahayu", sub: 685e4, disc: 342500, tax: 6507500, ppn: 715825, total: 7223325, paid: 7223325, status: "SELESAI", at: daysAgo(1) },
      { inv: `INV-${wibYear}-841`, key: "seed-841", cid: null, cname: "Umum (Walk-in)", ccat: "UMUM", cashierId: budiId, cashierName: "Budi Santoso", sub: 245e4, disc: 0, tax: 245e4, ppn: 0, total: 245e4, paid: 245e4, status: "SELESAI", at: hoursAgo(2) },
      { inv: `INV-${wibYear}-843`, key: "seed-843", cid: null, cname: "Umum (Walk-in)", ccat: "UMUM", cashierId: agusId, cashierName: "Agus Wijaya", sub: 875e3, disc: 0, tax: 875e3, ppn: 0, total: 875e3, paid: 875e3, status: "DIBATALKAN", at: hoursAgo(3) }
    ];
    let rec1Id = 1;
    let voidSaleId = 5;
    for (const s of salesSeed) {
      const saleRow = await tx.queryOne(
        `
          INSERT INTO sales (
            invoice_no, idempotency_key, cashier_id, cashier_name, shift_id,
            customer_id, customer_name, customer_category_code,
            subtotal, discount_total, manual_discount, taxable, ppn, total,
            paid_amount, change_due, status, pricing_snapshot, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, $11, $12, $13, $14, 0, $15, '{}', $16)
          RETURNING id
        `,
        [
          s.inv,
          s.key,
          s.cashierId,
          s.cashierName,
          shiftId,
          s.cid,
          s.cname,
          s.ccat,
          s.sub,
          s.disc,
          s.tax,
          s.ppn,
          s.total,
          s.paid,
          s.status,
          s.at
        ]
      );
      const saleId = saleRow.id;
      if (s.inv.endsWith("841")) {
        await tx.execute(
          `
            INSERT INTO sale_lines (sale_id, product_id, sku, product_name, product_scope, qty, returned_qty, unit_price, cogs_unit, discount_amount, discount_source, line_total)
            VALUES ($1, $2, 'AKS-PCF-012', 'Helm Pacific Aero', 'AKSESORIS', 4, 0, 285000, 195000, 0, NULL, 1140000),
                   ($1, $3, 'AKS-CTY-009', 'Lampu LED Cateye Volt', 'AKSESORIS', 5, 0, 245000, 150000, 0, NULL, 1225000)
          `,
          [saleId, prodIds["AKS-PCF-012"], prodIds["AKS-CTY-009"]]
        );
        await tx.execute(
          `INSERT INTO sale_payments (sale_id, method, amount, created_at) VALUES ($1, 'TUNAI', 2450000, $2)`,
          [saleId, s.at]
        );
      } else if (s.inv.endsWith("840")) {
        await tx.execute(
          `
            INSERT INTO sale_lines (sale_id, product_id, sku, product_name, product_scope, qty, returned_qty, unit_price, cogs_unit, discount_amount, discount_source, line_total)
            VALUES ($1, $2, 'MTB-PLG-006', 'Polygon Xtrada 6', 'UNIT', 1, 0, 6850000, 5600000, 342500, 'KATEGORI', 6507500)
          `,
          [saleId, prodIds["MTB-PLG-006"]]
        );
        await tx.execute(
          `INSERT INTO sale_payments (sale_id, method, amount, created_at) VALUES ($1, 'QRIS', 7223325, $2)`,
          [saleId, s.at]
        );
      } else if (s.inv.endsWith("790")) {
        await tx.execute(
          `
            INSERT INTO sale_lines (sale_id, product_id, sku, product_name, product_scope, qty, returned_qty, unit_price, cogs_unit, discount_amount, discount_source, line_total)
            VALUES ($1, $2, 'FLD-UNT-008', 'United Trifold 8S', 'UNIT', 3, 0, 3500000, 3450000, 0, NULL, 10500000)
          `,
          [saleId, prodIds["FLD-UNT-008"]]
        );
        const recRow = await tx.queryOne(
          `
            INSERT INTO receivables (customer_id, sale_id, invoice_no, total_amount, paid_amount, due_date, status, created_at)
            VALUES ($1, $2, $3, 10500000, 0, $4, 'TERLAMBAT', $5)
            RETURNING id
          `,
          [cust1Id, saleId, s.inv, daysAgo(2), s.at]
        );
        rec1Id = recRow.id;
      } else if (s.inv.endsWith("838")) {
        await tx.execute(
          `
            INSERT INTO sale_lines (sale_id, product_id, sku, product_name, product_scope, qty, returned_qty, unit_price, cogs_unit, discount_amount, discount_source, line_total)
            VALUES ($1, $2, 'SPR-SHM-200', 'Rem Cakram Hidrolik MT200', 'SPAREPART', 7, 0, 585000, 420000, 395000, 'KATEGORI', 3700000)
          `,
          [saleId, prodIds["SPR-SHM-200"]]
        );
        await tx.execute(
          `
            INSERT INTO receivables (customer_id, sale_id, invoice_no, total_amount, paid_amount, due_date, status, created_at)
            VALUES ($1, $2, $3, 3700000, 0, $4, 'TERLAMBAT', $5)
          `,
          [cust2Id, saleId, s.inv, daysAgo(4), s.at]
        );
      } else {
        voidSaleId = saleId;
        await tx.execute(
          `
            INSERT INTO sale_lines (sale_id, product_id, sku, product_name, product_scope, qty, returned_qty, unit_price, cogs_unit, discount_amount, discount_source, line_total)
            VALUES ($1, $2, 'SPR-SHM-200', 'Rem Cakram Hidrolik MT200', 'SPAREPART', 1, 0, 585000, 420000, 0, NULL, 585000)
          `,
          [saleId, prodIds["SPR-SHM-200"]]
        );
      }
    }
    await tx.execute(
      `
        INSERT INTO held_carts (ref_code, cashier_id, cashier_name, customer_id, customer_name, manual_discount, items_json, created_at)
        VALUES ($1, $2, 'Siti Rahayu', $3, 'Hendra Wijaya', 0, $4, $5)
      `,
      [
        `INV-${wibYear}-842`,
        sitiId,
        cust3Id,
        JSON.stringify([
          { productId: prodIds["FLD-UNT-008"], qty: 1 },
          { productId: prodIds["AKS-PCF-012"], qty: 1 }
        ]),
        hoursAgo(2.5)
      ]
    );
    const finSeed = [
      { date: daysAgo(150), type: "PEMASUKAN", cat: "Penjualan Unit", acc: "BANK", amt: 785e5, desc: "Akumulasi Penjualan Bulan Lalu (-5)" },
      { date: daysAgo(150), type: "PENGELUARAN", cat: "Pembelian Supplier", acc: "BANK", amt: 52e6, desc: "Restok Sepeda & Sparepart (-5)" },
      { date: daysAgo(120), type: "PEMASUKAN", cat: "Penjualan Unit", acc: "BANK", amt: 942e5, desc: "Akumulasi Penjualan Bulan Lalu (-4)" },
      { date: daysAgo(120), type: "PENGELUARAN", cat: "Pembelian Supplier", acc: "BANK", amt: 615e5, desc: "Restok Sepeda & Sparepart (-4)" },
      { date: daysAgo(90), type: "PEMASUKAN", cat: "Penjualan Unit", acc: "BANK", amt: 748e5, desc: "Akumulasi Penjualan Bulan Lalu (-3)" },
      { date: daysAgo(90), type: "PENGELUARAN", cat: "Pembelian Supplier", acc: "BANK", amt: 482e5, desc: "Restok Sepeda & Sparepart (-3)" },
      { date: daysAgo(60), type: "PEMASUKAN", cat: "Penjualan Unit", acc: "BANK", amt: 1084e5, desc: "Akumulasi Penjualan Bulan Lalu (-2)" },
      { date: daysAgo(60), type: "PENGELUARAN", cat: "Pembelian Supplier", acc: "BANK", amt: 66e6, desc: "Restok Sepeda & Sparepart (-2)" },
      { date: daysAgo(30), type: "PEMASUKAN", cat: "Penjualan Unit", acc: "BANK", amt: 886e5, desc: "Akumulasi Penjualan Bulan Lalu (-1)" },
      { date: daysAgo(30), type: "PENGELUARAN", cat: "Pembelian Supplier", acc: "BANK", amt: 54e6, desc: "Restok Sepeda & Sparepart (-1)" },
      { date: daysAgo(1), type: "PEMASUKAN", cat: "Penjualan Unit", acc: "QRIS", amt: 7223325, desc: `Penjualan QRIS INV-${wibYear}-840 \u2014 Komunitas Gowes Pagi` },
      { date: daysAgo(1), type: "PEMASUKAN", cat: "Servis & Sparepart", acc: "KAS", amt: 2716675, desc: "Servis Tune-up & Ganti Ban Dalam (6 unit)" },
      { date: daysAgo(1), type: "PENGELUARAN", cat: "Operasional Toko", acc: "BANK", amt: 81e4, desc: "Tagihan Listrik & Internet Toko Bulan November" },
      { date: daysAgo(1), type: "PENGELUARAN", cat: "Pembelian Supplier", acc: "BANK", amt: 443e4, desc: "Restok Ban & Kabel Rem \u2014 CV Shimano Parts" },
      { date: hoursAgo(2), type: "PEMASUKAN", cat: "Penjualan Unit", acc: "KAS", amt: 701e4, desc: "Penjualan Polygon Xtrada 6 & Aksesoris" },
      { date: hoursAgo(1.5), type: "PEMASUKAN", cat: "Penjualan Sparepart", acc: "KAS", amt: 245e4, desc: `Penjualan Tunai INV-${wibYear}-841 \u2014 Umum` },
      { date: hoursAgo(3), type: "PENGELUARAN", cat: "Pembelian Supplier", acc: "BANK", amt: 52e5, desc: "Pembayaran PO-2026-104 (PT Insera Sena)" },
      { date: hoursAgo(2.5), type: "PENGELUARAN", cat: "Listrik & Internet", acc: "KAS", amt: 46e4, desc: "Tagihan Internet & Kebersihan Toko" }
    ];
    for (const f of finSeed) {
      await tx.execute(
        `
          INSERT INTO finance_entries (entry_date, type, category, account, amount, description, ref_type, ref_id, created_by, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, 'Seed', 'SEED', $7, $8)
        `,
        [f.date, f.type, f.cat, f.acc, f.amt, f.desc, budiId, f.date]
      );
    }
    const opnRes = await tx.queryOne(
      `
        INSERT INTO stock_opnames (code, status, note, created_by, created_by_name, created_at)
        VALUES ('OPN-2026-12', 'DRAFT', 'Opname berkala rak sepeda dan aksesoris', $1, 'Agus Wijaya', $2)
        RETURNING id
      `,
      [agusId, hoursAgo(1)]
    );
    const opnId = opnRes.id;
    await tx.execute(
      `
        INSERT INTO stock_opname_lines (opname_id, product_id, system_qty, physical_qty, diff_qty, note)
        VALUES
          ($1, $2, 8, 8, 0, ''),
          ($1, $3, 2, 2, 0, ''),
          ($1, $4, 18, 16, -2, '2 pcs display rusak kemasan'),
          ($1, $5, 14, 13, -1, 'Selisih hitung rak aksesoris')
      `,
      [
        opnId,
        prodIds["MTB-PLG-006"],
        prodIds["RD-THR-002"],
        prodIds["AKS-PCF-012"],
        prodIds["AKS-CTY-009"]
      ]
    );
    await tx.execute(
      `
        INSERT INTO notifications (type, title, message, link_path, dedup_key, read_at, created_at)
        VALUES
          ('STOK_HABIS', 'Stok Habis: Rantai Shimano HG54', 'SKU SPR-SHM-054 mencapai 0 pcs (minimum stok 5 pcs) setelah penjualan terakhir di Kasir.', '/stok', $1, NULL, $6),
          ('PIUTANG_JATUH_TEMPO', 'Piutang Jatuh Tempo: Toko Sepeda Nusantara', 'Tagihan INV-${wibYear}-790 sebesar Rp 10.500.000 (termin 30 hari) telah melewati jatuh tempo.', '/pelanggan', $2, NULL, $7),
          ('STOK_MENIPIS', 'Stok Menipis: Thrill Ardent 2.0', 'Sisa 2 unit di gudang (di bawah batas minimum 3 unit).', '/stok', $3, NULL, $8),
          ('VOID_RETUR', 'Pembatalan Transaksi INV-${wibYear}-843', 'Kasir Agus Wijaya membatalkan transaksi senilai Rp 875.000 dengan persetujuan supervisor.', '/riwayat-transaksi', $4, NULL, $9),
          ('SELISIH_KAS', 'Tutup Shift Kasir Kemarin Selesai', 'Shift Siti Rahayu ditutup dengan selisih kas Rp 0 (sesuai expected cash Rp 4.820.000).', '/riwayat-transaksi', 'seed-shift-ok', $10, $11)
      `,
      [
        `stock-out-${prodIds["SPR-SHM-054"]}`,
        `receivable-overdue-${rec1Id}`,
        `stock-low-${prodIds["RD-THR-002"]}`,
        `void-sale-${voidSaleId}`,
        hoursAgo(0.5),
        hoursAgo(3),
        hoursAgo(1),
        hoursAgo(2),
        daysAgo(1),
        daysAgo(1)
      ]
    );
  });
}
var AVATAR_BUDI, AVATAR_SITI, AVATAR_AGUS, IMG_POLYGON_XTRADA, IMG_POLYGON_PREMIER, IMG_UNITED, IMG_THRILL, IMG_HELM, IMG_RANTAI, IMG_LAMPU, IMG_REM, SKU_IMAGE_MAP;
var init_seed = __esm({
  "src/server/seed.ts"() {
    init_db();
    init_auth();
    init_pricing();
    AVATAR_BUDI = "/images/avatar-budi.jpg";
    AVATAR_SITI = "/images/avatar-siti.jpg";
    AVATAR_AGUS = "/images/avatar-agus.jpg";
    IMG_POLYGON_XTRADA = "/images/prod-polygon-xtrada.jpg";
    IMG_POLYGON_PREMIER = "/images/prod-polygon-premier.jpg";
    IMG_UNITED = "/images/prod-united-trifold.jpg";
    IMG_THRILL = "/images/prod-thrill-ardent.jpg";
    IMG_HELM = "/images/prod-helm-pacific.jpg";
    IMG_RANTAI = "/images/prod-rantai-shimano.jpg";
    IMG_LAMPU = "/images/prod-lampu-cateye.jpg";
    IMG_REM = "/images/prod-rem-shimano.jpg";
    SKU_IMAGE_MAP = {
      "MTB-PLG-006": IMG_POLYGON_XTRADA,
      "MTB-PLG-005": IMG_POLYGON_PREMIER,
      "FLD-UNT-008": IMG_UNITED,
      "RD-THR-002": IMG_THRILL,
      "AKS-PCF-012": IMG_HELM,
      "SPR-SHM-054": IMG_RANTAI,
      "AKS-CTY-009": IMG_LAMPU,
      "SPR-SHM-200": IMG_REM
    };
  }
});

// src/server/audit.ts
async function writeAudit(input, client = db) {
  await client.execute(
    `
      INSERT INTO audit_logs (user_id, user_name, action, entity, entity_id, before_json, after_json, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    `,
    [
      input.userId ?? null,
      input.userName,
      input.action,
      input.entity,
      String(input.entityId),
      input.before !== void 0 ? JSON.stringify(input.before) : null,
      input.after !== void 0 ? JSON.stringify(input.after) : null,
      (/* @__PURE__ */ new Date()).toISOString()
    ]
  );
}
var init_audit = __esm({
  "src/server/audit.ts"() {
    init_db();
  }
});

// src/server/domain/pricing-loader.ts
async function loadPricingRules(client = db) {
  const settings = await client.queryOne(
    `SELECT max_manual_discount_bps FROM settings WHERE id = 1`
  );
  const cats = await client.query(
    `SELECT code, name, kind, base_discount_bps, scope, credit_term_days, credit_limit FROM customer_categories`
  );
  const tiers = await client.query(
    `SELECT id, name, scope, min_qty, bps, applies_to_category_codes FROM batch_discount_tiers ORDER BY min_qty ASC`
  );
  return {
    maxManualDiscountBps: settings?.max_manual_discount_bps ?? 500,
    customerCategories: cats.map((c) => ({
      code: c.code,
      name: c.name,
      kind: c.kind,
      baseDiscountBps: c.base_discount_bps,
      scope: c.scope,
      creditTermDays: c.credit_term_days,
      creditLimit: c.credit_limit
    })),
    batchTiers: tiers.map((t) => ({
      id: t.id,
      name: t.name,
      scope: t.scope,
      minQty: t.min_qty,
      bps: t.bps,
      appliesToCategoryCodes: t.applies_to_category_codes ? JSON.parse(t.applies_to_category_codes) : null
    }))
  };
}
async function getStoreSettings(client = db) {
  const row = await client.queryOne(
    `SELECT store_name, address, phone, ppn_bps, max_manual_discount_bps, timezone, updated_at FROM settings WHERE id = 1`
  );
  if (!row) {
    return {
      storeName: "Toko Sumber Bahagia",
      address: "Jl. Raya Sepeda No. 88, Bandung",
      phone: "(022) 720-8841",
      ppnBps: 1100,
      maxManualDiscountBps: 500,
      timezone: "Asia/Jakarta",
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  return {
    storeName: row.store_name,
    address: row.address,
    phone: row.phone,
    ppnBps: row.ppn_bps,
    maxManualDiscountBps: row.max_manual_discount_bps,
    timezone: row.timezone,
    updatedAt: row.updated_at
  };
}
var init_pricing_loader = __esm({
  "src/server/domain/pricing-loader.ts"() {
    init_db();
  }
});

// src/server/domain/notifications.ts
async function upsertNotification(input, client = db) {
  await client.execute(
    `
      INSERT INTO notifications (type, title, message, link_path, dedup_key, created_at)
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (dedup_key) DO UPDATE SET
        title = EXCLUDED.title,
        message = EXCLUDED.message
    `,
    [
      input.type,
      input.title,
      input.message,
      input.linkPath,
      input.dedupKey,
      (/* @__PURE__ */ new Date()).toISOString()
    ]
  );
}
async function checkProductStockAlert(productId, client = db) {
  const p = await client.queryOne(
    `SELECT id, sku, name, on_hand, min_stock, deleted_at FROM products WHERE id = $1`,
    [productId]
  );
  if (!p || p.deleted_at) return;
  if (p.on_hand <= 0) {
    await upsertNotification(
      {
        type: "STOK_HABIS",
        title: `Stok Habis: ${p.name}`,
        message: `SKU ${p.sku} mencapai 0 unit (minimum stok ${p.min_stock} unit). Segera lakukan pemesanan ulang.`,
        linkPath: "/stok",
        dedupKey: `stock-out-${p.id}`
      },
      client
    );
  } else if (p.on_hand <= p.min_stock) {
    await upsertNotification(
      {
        type: "STOK_MENIPIS",
        title: `Stok Menipis: ${p.name}`,
        message: `Sisa ${p.on_hand} unit di gudang (di bawah batas minimum ${p.min_stock} unit).`,
        linkPath: "/stok",
        dedupKey: `stock-low-${p.id}`
      },
      client
    );
  }
}
async function syncOverdueReceivables(client = db) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  await client.execute(
    `
      UPDATE receivables
      SET status = 'TERLAMBAT'
      WHERE status = 'BELUM_LUNAS' AND due_date < $1
    `,
    [nowIso]
  );
  await client.execute(
    `
      UPDATE payables
      SET status = 'TERLAMBAT'
      WHERE status = 'BELUM_LUNAS' AND due_date < $1
    `,
    [nowIso]
  );
  const overdueList = await client.query(
    `
      SELECT r.id, r.invoice_no, r.total_amount, r.paid_amount, c.name AS customer_name
      FROM receivables r
      JOIN customers c ON c.id = r.customer_id
      WHERE r.status = 'TERLAMBAT'
    `
  );
  for (const r of overdueList) {
    const remaining = r.total_amount - r.paid_amount;
    if (remaining > 0) {
      await upsertNotification(
        {
          type: "PIUTANG_JATUH_TEMPO",
          title: `Piutang Jatuh Tempo: ${r.customer_name}`,
          message: `Tagihan ${r.invoice_no} sisa Rp ${remaining.toLocaleString("id-ID")} telah melewati tanggal jatuh tempo.`,
          linkPath: "/pelanggan",
          dedupKey: `receivable-overdue-${r.id}`
        },
        client
      );
    }
  }
}
var init_notifications = __esm({
  "src/server/domain/notifications.ts"() {
    init_db();
  }
});

// src/server/domain/inventory.ts
function stockStatus(onHand, minStock) {
  if (onHand <= 0) return "HABIS";
  if (onHand <= minStock) return "MENIPIS";
  return "AMAN";
}
async function postStockMovement(input, client = db) {
  const product = await client.queryOne(`SELECT id, name, on_hand, deleted_at FROM products WHERE id = $1`, [input.productId]);
  if (!product || product.deleted_at) {
    throw new DomainError("NOT_FOUND", "Produk tidak ditemukan atau sudah dinonaktifkan.");
  }
  const nextOnHand = product.on_hand + input.qty;
  if (nextOnHand < 0) {
    throw new DomainError(
      "INSUFFICIENT_STOCK",
      `Stok tidak cukup untuk ${product.name} (tersedia ${product.on_hand}, diminta ${Math.abs(input.qty)}).`
    );
  }
  await client.execute(
    `
      INSERT INTO stock_movements (product_id, qty, type, ref_type, ref_id, note, created_by, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    `,
    [
      input.productId,
      input.qty,
      input.type,
      input.refType ?? null,
      input.refId !== void 0 ? String(input.refId) : null,
      input.note ?? null,
      input.actorId ?? null,
      (/* @__PURE__ */ new Date()).toISOString()
    ]
  );
  await client.execute(`UPDATE products SET on_hand = $1 WHERE id = $2`, [
    nextOnHand,
    input.productId
  ]);
  await checkProductStockAlert(input.productId, client);
  return { onHand: nextOnHand };
}
async function saveOpnameLines(opnameId, lines, actor) {
  const opname = await db.queryOne(
    `SELECT id, status, code FROM stock_opnames WHERE id = $1`,
    [opnameId]
  );
  if (!opname) throw new DomainError("NOT_FOUND", "Dokumen opname tidak ditemukan.");
  if (opname.status === "FINAL") {
    throw new DomainError("CONFLICT", "Opname sudah difinalisasi dan tidak dapat diubah.");
  }
  await withTransaction(async (tx) => {
    for (const line of lines) {
      const p = await tx.queryOne(
        `SELECT id, on_hand FROM products WHERE id = $1 AND deleted_at IS NULL`,
        [line.productId]
      );
      if (!p) continue;
      const diff = line.physicalQty - p.on_hand;
      await tx.execute(
        `
          INSERT INTO stock_opname_lines (opname_id, product_id, system_qty, physical_qty, diff_qty, note)
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT (opname_id, product_id) DO UPDATE SET
            system_qty = EXCLUDED.system_qty,
            physical_qty = EXCLUDED.physical_qty,
            diff_qty = EXCLUDED.diff_qty,
            note = EXCLUDED.note
        `,
        [opnameId, line.productId, p.on_hand, line.physicalQty, diff, line.note ?? ""]
      );
    }
    await writeAudit(
      {
        userId: actor.id,
        userName: actor.name,
        action: "OPNAME_DRAFT_SAVED",
        entity: "StockOpname",
        entityId: opname.code,
        after: { lineCount: lines.length }
      },
      tx
    );
  });
}
async function finalizeOpname(opnameId, actor) {
  return withTransaction(async (tx) => {
    const opname = await tx.queryOne(
      `SELECT id, status, code FROM stock_opnames WHERE id = $1`,
      [opnameId]
    );
    if (!opname) throw new DomainError("NOT_FOUND", "Dokumen opname tidak ditemukan.");
    if (opname.status === "FINAL") {
      throw new DomainError("CONFLICT", "Opname yang sudah final tidak bisa difinalkan lagi.");
    }
    const lines = await tx.query(`SELECT id, product_id, physical_qty, note FROM stock_opname_lines WHERE opname_id = $1`, [
      opnameId
    ]);
    let adjustments = 0;
    for (const l of lines) {
      const prod = await tx.queryOne(
        `SELECT on_hand FROM products WHERE id = $1`,
        [l.product_id]
      );
      if (!prod) continue;
      const diff = l.physical_qty - prod.on_hand;
      await tx.execute(
        `UPDATE stock_opname_lines SET system_qty = $1, diff_qty = $2 WHERE id = $3`,
        [prod.on_hand, diff, l.id]
      );
      if (diff !== 0) {
        await postStockMovement(
          {
            productId: l.product_id,
            qty: diff,
            type: "OPNAME",
            refType: "StockOpname",
            refId: opname.code,
            note: l.note || `Finalisasi ${opname.code}`,
            actorId: actor.id
          },
          tx
        );
        adjustments += 1;
      }
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    await tx.execute(
      `UPDATE stock_opnames SET status = 'FINAL', finalized_by = $1, finalized_at = $2 WHERE id = $3`,
      [actor.id, nowIso, opnameId]
    );
    await writeAudit(
      {
        userId: actor.id,
        userName: actor.name,
        action: "OPNAME_FINALIZED",
        entity: "StockOpname",
        entityId: opname.code,
        after: { adjustments }
      },
      tx
    );
    return { adjustments };
  });
}
async function receivePurchaseOrder(poId, input, actor) {
  await withTransaction(async (tx) => {
    const po = await tx.queryOne(
      `
        SELECT po.id, po.po_number, po.supplier_id, po.status, s.name AS supplier_name, s.term_days
        FROM purchase_orders po
        JOIN suppliers s ON s.id = po.supplier_id
        WHERE po.id = $1
      `,
      [poId]
    );
    if (!po) throw new DomainError("NOT_FOUND", "Purchase Order tidak ditemukan.");
    if (po.status === "RECEIVED") {
      throw new DomainError("CONFLICT", "Purchase Order ini sudah diterima penuh.");
    }
    let receivedValue = 0;
    for (const item of input.lines) {
      if (item.qtyReceived <= 0) continue;
      const line = await tx.queryOne(
        `SELECT id, product_id, qty_ordered, qty_received, buy_price FROM purchase_order_lines WHERE id = $1 AND po_id = $2`,
        [item.lineId, poId]
      );
      if (!line) throw new DomainError("NOT_FOUND", "Baris PO tidak ditemukan.");
      if (line.qty_received + item.qtyReceived > line.qty_ordered) {
        throw new DomainError("VALIDATION", "Jumlah diterima melebihi jumlah pesanan pada PO.");
      }
      const prod = await tx.queryOne(`SELECT id, on_hand, buy_price, sell_price FROM products WHERE id = $1`, [
        line.product_id
      ]);
      if (!prod) throw new DomainError("NOT_FOUND", "Produk pada PO tidak ditemukan.");
      if (input.updateBuyPrice) {
        const totalQty = prod.on_hand + item.qtyReceived;
        const newWeightedBuy = totalQty > 0 ? Math.round(
          (prod.on_hand * prod.buy_price + item.qtyReceived * item.buyPrice) / totalQty
        ) : item.buyPrice;
        if (newWeightedBuy !== prod.buy_price) {
          await tx.execute(`UPDATE products SET buy_price = $1 WHERE id = $2`, [
            newWeightedBuy,
            prod.id
          ]);
          await tx.execute(
            `
              INSERT INTO price_history (product_id, old_buy_price, new_buy_price, old_sell_price, new_sell_price, changed_by, changed_by_name, created_at)
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            `,
            [
              prod.id,
              prod.buy_price,
              newWeightedBuy,
              prod.sell_price,
              prod.sell_price,
              actor.id,
              actor.name,
              (/* @__PURE__ */ new Date()).toISOString()
            ]
          );
        }
      }
      await postStockMovement(
        {
          productId: line.product_id,
          qty: item.qtyReceived,
          type: "PURCHASE_IN",
          refType: "PurchaseOrder",
          refId: po.po_number,
          note: `Penerimaan ${po.po_number} (${po.supplier_name})`,
          actorId: actor.id
        },
        tx
      );
      await tx.execute(
        `UPDATE purchase_order_lines SET qty_received = qty_received + $1, buy_price = $2 WHERE id = $3`,
        [item.qtyReceived, item.buyPrice, line.id]
      );
      receivedValue += item.qtyReceived * item.buyPrice;
    }
    if (receivedValue <= 0) {
      throw new DomainError(
        "VALIDATION",
        "Minimal satu barang harus memiliki jumlah terima lebih dari 0."
      );
    }
    const updatedLines = await tx.query(
      `SELECT qty_ordered, qty_received FROM purchase_order_lines WHERE po_id = $1`,
      [poId]
    );
    const allReceived = updatedLines.every((l) => l.qty_received >= l.qty_ordered);
    const nextStatus = allReceived ? "RECEIVED" : "PARTIAL";
    await tx.execute(`UPDATE purchase_orders SET status = $1 WHERE id = $2`, [nextStatus, poId]);
    const now = /* @__PURE__ */ new Date();
    const dueDate = new Date(now.getTime() + po.term_days * 24 * 60 * 60 * 1e3).toISOString();
    if (po.term_days === 0) {
      await tx.execute(
        `
          INSERT INTO finance_entries (entry_date, type, category, account, amount, description, ref_type, ref_id, created_by, created_at)
          VALUES ($1, 'PENGELUARAN', 'Pembelian Supplier', 'KAS', $2, $3, 'PurchaseOrder', $4, $5, $6)
        `,
        [
          now.toISOString(),
          receivedValue,
          `Pembelian COD ${po.po_number} \u2014 ${po.supplier_name}`,
          po.po_number,
          actor.id,
          now.toISOString()
        ]
      );
    } else {
      const existingPayable = await tx.queryOne(
        `SELECT id, total_amount FROM payables WHERE po_id = $1`,
        [poId]
      );
      if (existingPayable) {
        await tx.execute(`UPDATE payables SET total_amount = total_amount + $1 WHERE id = $2`, [
          receivedValue,
          existingPayable.id
        ]);
      } else {
        await tx.execute(
          `
            INSERT INTO payables (supplier_id, po_id, po_number, total_amount, paid_amount, due_date, status, created_at)
            VALUES ($1, $2, $3, $4, 0, $5, 'BELUM_LUNAS', $6)
          `,
          [po.supplier_id, poId, po.po_number, receivedValue, dueDate, now.toISOString()]
        );
      }
    }
    await writeAudit(
      {
        userId: actor.id,
        userName: actor.name,
        action: "PO_RECEIVED",
        entity: "PurchaseOrder",
        entityId: po.po_number,
        after: { status: nextStatus, receivedValue }
      },
      tx
    );
  });
}
var init_inventory = __esm({
  "src/server/domain/inventory.ts"() {
    init_db();
    init_errors();
    init_audit();
    init_notifications();
  }
});

// src/server/domain/customers.ts
function evaluateCustomerTier(stats) {
  if (MANUAL_ONLY_CATEGORIES.has(stats.categoryCode)) {
    return stats.categoryCode;
  }
  if (stats.lifetimeSpend12m >= 75e6) return "PLATINUM";
  if (stats.lifetimeSpend12m >= 3e7) return "GOLD";
  if (stats.lifetimeSpend12m >= 1e7 || stats.txCount12m >= 5) return "SILVER";
  return stats.categoryCode === "UMUM" ? "UMUM" : "MEMBER";
}
async function runTierEvaluation(actor) {
  const rows = await db.query(
    `SELECT id, name, category_code, lifetime_spend_12m, tx_count_12m FROM customers WHERE active = 1`
  );
  let upgraded = 0;
  await withTransaction(async (tx) => {
    for (const c of rows) {
      const nextCode = evaluateCustomerTier({
        categoryCode: c.category_code,
        lifetimeSpend12m: c.lifetime_spend_12m,
        txCount12m: c.tx_count_12m
      });
      if (nextCode !== c.category_code) {
        await tx.execute(`UPDATE customers SET category_code = $1 WHERE id = $2`, [nextCode, c.id]);
        upgraded += 1;
        await writeAudit(
          {
            userId: actor?.id ?? null,
            userName: actor?.name ?? "Sistem Tier Otomatis",
            action: "CUSTOMER_TIER_UPDATED",
            entity: "Customer",
            entityId: c.id,
            before: { categoryCode: c.category_code },
            after: { categoryCode: nextCode }
          },
          tx
        );
      }
    }
  });
  return { upgraded };
}
var MANUAL_ONLY_CATEGORIES;
var init_customers = __esm({
  "src/server/domain/customers.ts"() {
    init_db();
    init_audit();
    MANUAL_ONLY_CATEGORIES = /* @__PURE__ */ new Set([
      "KOMUNITAS",
      "PELAJAR",
      "BENGKEL",
      "RESELLER",
      "INSTANSI",
      "KARYAWAN"
    ]);
  }
});

// src/shared/time.ts
function toWIBClock(d) {
  return new Date(d.getTime() + WIB_OFFSET_MS);
}
function todayRangeWIB(now = /* @__PURE__ */ new Date()) {
  const wib = toWIBClock(now);
  const y = wib.getUTCFullYear();
  const m = wib.getUTCMonth();
  const day = wib.getUTCDate();
  const startUtcMs = Date.UTC(y, m, day, 0, 0, 0, 0) - WIB_OFFSET_MS;
  const endUtcMs = Date.UTC(y, m, day, 23, 59, 59, 999) - WIB_OFFSET_MS;
  return { start: new Date(startUtcMs), end: new Date(endUtcMs) };
}
function yesterdayRangeWIB(now = /* @__PURE__ */ new Date()) {
  const { start, end } = todayRangeWIB(now);
  return {
    start: new Date(start.getTime() - DAY_MS),
    end: new Date(end.getTime() - DAY_MS)
  };
}
function lastWeekRangeWIB(now = /* @__PURE__ */ new Date()) {
  const { start, end } = todayRangeWIB(now);
  return {
    start: new Date(start.getTime() - 7 * DAY_MS),
    end: new Date(end.getTime() - DAY_MS)
  };
}
function monthRangeWIB(now = /* @__PURE__ */ new Date()) {
  const wib = toWIBClock(now);
  const y = wib.getUTCFullYear();
  const m = wib.getUTCMonth();
  const startUtcMs = Date.UTC(y, m, 1, 0, 0, 0, 0) - WIB_OFFSET_MS;
  const nextMonthStartMs = Date.UTC(y, m + 1, 1, 0, 0, 0, 0) - WIB_OFFSET_MS;
  return { start: new Date(startUtcMs), end: new Date(nextMonthStartMs - 1) };
}
function dateKeyWIB(d = /* @__PURE__ */ new Date()) {
  const wib = toWIBClock(d);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, "0");
  const day = String(wib.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
var WIB_OFFSET_MS, DAY_MS;
var init_time = __esm({
  "src/shared/time.ts"() {
    WIB_OFFSET_MS = 7 * 60 * 60 * 1e3;
    DAY_MS = 24 * 60 * 60 * 1e3;
  }
});

// src/server/domain/finance.ts
async function postFinanceEntry(input, client = db) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const entryDate = input.entryDate ? new Date(input.entryDate).toISOString() : nowIso;
  const row = await client.queryOne(
    `
      INSERT INTO finance_entries (entry_date, type, category, account, amount, description, ref_type, ref_id, created_by, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING id
    `,
    [
      entryDate,
      input.type,
      input.category,
      input.account,
      Math.round(input.amount),
      input.description,
      input.refType ?? null,
      input.refId ?? null,
      input.actorId ?? null,
      nowIso
    ]
  );
  const entryId = row.id;
  await writeAudit(
    {
      userId: input.actorId ?? null,
      userName: input.actorName ?? "Sistem",
      action: "FINANCE_ENTRY_CREATED",
      entity: "FinanceEntry",
      entityId: entryId,
      after: {
        type: input.type,
        category: input.category,
        account: input.account,
        amount: input.amount,
        description: input.description
      }
    },
    client
  );
  return entryId;
}
async function reverseFinanceEntry(entryId, reason, actor) {
  return withTransaction(async (tx) => {
    const original = await tx.queryOne(
      `SELECT id, type, category, account, amount, description FROM finance_entries WHERE id = $1`,
      [entryId]
    );
    if (!original) {
      throw new DomainError("NOT_FOUND", "Entri keuangan tidak ditemukan.");
    }
    const alreadyReversed = await tx.queryOne(
      `SELECT id FROM finance_entries WHERE ref_type = 'FinanceCorrection' AND ref_id = $1`,
      [String(entryId)]
    );
    if (alreadyReversed) {
      throw new DomainError("CONFLICT", "Entri ini sudah pernah dikoreksi sebelumnya.");
    }
    const reversedType = original.type === "PEMASUKAN" ? "PENGELUARAN" : "PEMASUKAN";
    return postFinanceEntry(
      {
        type: reversedType,
        category: original.category,
        account: original.account,
        amount: original.amount,
        description: `[Koreksi #${original.id}] ${reason || original.description}`,
        refType: "FinanceCorrection",
        refId: String(original.id),
        actorId: actor.id,
        actorName: actor.name
      },
      tx
    );
  });
}
async function settleDebt(input, actor) {
  await withTransaction(async (tx) => {
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    if (input.kind === "PIUTANG") {
      const rec = await tx.queryOne(
        `
          SELECT r.id, r.invoice_no, r.total_amount, r.paid_amount, r.status, c.name AS party_name
          FROM receivables r
          JOIN customers c ON c.id = r.customer_id
          WHERE r.id = $1
        `,
        [input.id]
      );
      if (!rec) throw new DomainError("NOT_FOUND", "Data piutang tidak ditemukan.");
      const remaining = rec.total_amount - rec.paid_amount;
      if (remaining <= 0) throw new DomainError("CONFLICT", "Piutang ini sudah lunas.");
      if (input.amount > remaining) {
        throw new DomainError("VALIDATION", `Nominal melebihi sisa piutang (${remaining}).`);
      }
      const nextPaid = rec.paid_amount + input.amount;
      const nextStatus = nextPaid >= rec.total_amount ? "LUNAS" : rec.status;
      await tx.execute(
        `UPDATE receivables SET paid_amount = $1, status = $2 WHERE id = $3`,
        [nextPaid, nextStatus, rec.id]
      );
      await tx.execute(
        `
          INSERT INTO settlement_payments (kind, target_id, amount, account, note, created_by, created_at)
          VALUES ('PIUTANG', $1, $2, $3, $4, $5, $6)
        `,
        [rec.id, input.amount, input.account, input.note ?? null, actor.id, nowIso]
      );
      await postFinanceEntry(
        {
          type: "PEMASUKAN",
          category: "Pelunasan Piutang",
          account: input.account,
          amount: input.amount,
          description: `Pelunasan Piutang ${rec.invoice_no} \u2014 ${rec.party_name}`,
          refType: "Receivable",
          refId: String(rec.id),
          actorId: actor.id,
          actorName: actor.name
        },
        tx
      );
    } else {
      const pay = await tx.queryOne(
        `
          SELECT p.id, p.po_number, p.total_amount, p.paid_amount, p.status, s.name AS party_name
          FROM payables p
          JOIN suppliers s ON s.id = p.supplier_id
          WHERE p.id = $1
        `,
        [input.id]
      );
      if (!pay) throw new DomainError("NOT_FOUND", "Data hutang supplier tidak ditemukan.");
      const remaining = pay.total_amount - pay.paid_amount;
      if (remaining <= 0) throw new DomainError("CONFLICT", "Hutang ini sudah lunas.");
      if (input.amount > remaining) {
        throw new DomainError("VALIDATION", `Nominal melebihi sisa hutang (${remaining}).`);
      }
      const nextPaid = pay.paid_amount + input.amount;
      const nextStatus = nextPaid >= pay.total_amount ? "LUNAS" : pay.status;
      await tx.execute(
        `UPDATE payables SET paid_amount = $1, status = $2 WHERE id = $3`,
        [nextPaid, nextStatus, pay.id]
      );
      await tx.execute(
        `
          INSERT INTO settlement_payments (kind, target_id, amount, account, note, created_by, created_at)
          VALUES ('HUTANG', $1, $2, $3, $4, $5, $6)
        `,
        [pay.id, input.amount, input.account, input.note ?? null, actor.id, nowIso]
      );
      await postFinanceEntry(
        {
          type: "PENGELUARAN",
          category: "Pembelian Supplier",
          account: input.account,
          amount: input.amount,
          description: `Pembayaran Hutang ${pay.po_number} \u2014 ${pay.party_name}`,
          refType: "Payable",
          refId: String(pay.id),
          actorId: actor.id,
          actorName: actor.name
        },
        tx
      );
    }
  });
}
async function getAccountBalances(client = db) {
  const rows = await client.query(
    `
      SELECT
        account,
        SUM(CASE WHEN type = 'PEMASUKAN' THEN amount ELSE -amount END) AS balance
      FROM finance_entries
      GROUP BY account
    `
  );
  const map = { KAS: 0, BANK: 0, QRIS: 0 };
  for (const r of rows) {
    map[r.account] = r.balance ?? 0;
  }
  return map;
}
async function getFinanceOverview(now = /* @__PURE__ */ new Date()) {
  await syncOverdueReceivables();
  const { start, end } = monthRangeWIB(now);
  const monthTotals = await db.queryOne(
    `
      SELECT
        COALESCE(SUM(CASE WHEN type = 'PEMASUKAN' THEN amount ELSE 0 END), 0) AS income,
        COALESCE(SUM(CASE WHEN type = 'PENGELUARAN' THEN amount ELSE 0 END), 0) AS expense,
        COALESCE(SUM(CASE WHEN type = 'PEMASUKAN' THEN 1 ELSE 0 END), 0) AS income_count
      FROM finance_entries
      WHERE entry_date >= $1 AND entry_date <= $2
    `,
    [start.toISOString(), end.toISOString()]
  ) ?? { income: 0, expense: 0, income_count: 0 };
  const cogsRow = await db.queryOne(
    `
      SELECT COALESCE(SUM((sl.qty - sl.returned_qty) * sl.cogs_unit), 0) AS cogs
      FROM sale_lines sl
      JOIN sales s ON s.id = sl.sale_id
      WHERE s.status IN ('SELESAI', 'RETUR') AND s.created_at >= $1 AND s.created_at <= $2
    `,
    [start.toISOString(), end.toISOString()]
  ) ?? { cogs: 0 };
  const openReceivables = await db.queryOne(
    `
      SELECT
        COALESCE(SUM(total_amount - paid_amount), 0) AS remaining,
        COUNT(*) AS active_count
      FROM receivables
      WHERE status != 'LUNAS'
    `
  ) ?? { remaining: 0, active_count: 0 };
  const WIB_MS = 7 * 60 * 60 * 1e3;
  const wibNow = new Date(now.getTime() + WIB_MS);
  const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  const cashFlow = [];
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(wibNow.getUTCFullYear(), wibNow.getUTCMonth() - i, 1));
    const mStart = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0) - WIB_MS);
    const mEnd = new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0) - WIB_MS - 1
    );
    const row = await db.queryOne(
      `
        SELECT
          COALESCE(SUM(CASE WHEN type = 'PEMASUKAN' THEN amount ELSE 0 END), 0) AS income,
          COALESCE(SUM(CASE WHEN type = 'PENGELUARAN' THEN amount ELSE 0 END), 0) AS expense
        FROM finance_entries
        WHERE entry_date >= $1 AND entry_date <= $2
      `,
      [mStart.toISOString(), mEnd.toISOString()]
    ) ?? { income: 0, expense: 0 };
    cashFlow.push({
      label: BULAN[d.getUTCMonth()],
      income: row.income,
      expense: row.expense
    });
  }
  return {
    netProfit: monthTotals.income - monthTotals.expense,
    totalIncome: monthTotals.income,
    incomeCount: monthTotals.income_count,
    totalExpense: monthTotals.expense,
    cogs: cogsRow.cogs,
    openReceivableAmount: openReceivables.remaining,
    openReceivableCount: openReceivables.active_count,
    accountBalances: await getAccountBalances(),
    cashFlow
  };
}
var init_finance = __esm({
  "src/server/domain/finance.ts"() {
    init_db();
    init_errors();
    init_audit();
    init_time();
    init_notifications();
  }
});

// src/server/domain/sales.ts
function paymentAccountForMethod(method) {
  if (method === "TUNAI") return "KAS";
  if (method === "QRIS") return "QRIS";
  return "BANK";
}
async function getActiveShift(cashierId, client = db) {
  return client.queryOne(
    `SELECT id, cashier_id, cashier_name, opening_cash, status, opened_at FROM cash_shifts WHERE cashier_id = $1 AND status = 'OPEN' ORDER BY id DESC LIMIT 1`,
    [cashierId]
  );
}
async function openShift(cashier, openingCash) {
  const existing = await getActiveShift(cashier.id);
  if (existing) {
    throw new DomainError("CONFLICT", "Anda sudah memiliki shift kasir yang masih terbuka.");
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  await withTransaction(async (tx) => {
    const res = await tx.queryOne(
      `INSERT INTO cash_shifts (cashier_id, cashier_name, opening_cash, status, opened_at) VALUES ($1, $2, $3, 'OPEN', $4) RETURNING id`,
      [cashier.id, cashier.name, Math.max(0, Math.round(openingCash)), nowIso]
    );
    await writeAudit(
      {
        userId: cashier.id,
        userName: cashier.name,
        action: "SHIFT_OPENED",
        entity: "CashShift",
        entityId: res.id,
        after: { openingCash }
      },
      tx
    );
  });
  return getActiveShift(cashier.id);
}
async function closeShift(shiftId, countedCash, actor) {
  return withTransaction(async (tx) => {
    const shift = await tx.queryOne(
      `SELECT id, cashier_id, cashier_name, opening_cash, status, opened_at FROM cash_shifts WHERE id = $1`,
      [shiftId]
    );
    if (!shift) throw new DomainError("NOT_FOUND", "Shift kasir tidak ditemukan.");
    if (shift.status === "CLOSED") {
      throw new DomainError("CONFLICT", "Shift kasir sudah ditutup sebelumnya.");
    }
    const cashSalesRow = await tx.queryOne(
      `
        SELECT COALESCE(SUM(
          CASE
            WHEN sp.method = 'TUNAI' THEN
              CASE WHEN sp.amount > s.change_due THEN sp.amount - s.change_due ELSE 0 END
            ELSE 0
          END
        ), 0) AS net_cash_sales
        FROM sale_payments sp
        JOIN sales s ON s.id = sp.sale_id
        WHERE s.shift_id = $1 AND s.status IN ('SELESAI', 'RETUR')
      `,
      [shiftId]
    ) ?? { net_cash_sales: 0 };
    const cashReturnsRow = await tx.queryOne(
      `
        SELECT COALESCE(SUM(sr.refund_amount), 0) AS cash_refunds
        FROM sale_returns sr
        JOIN sales s ON s.id = sr.sale_id
        WHERE s.shift_id = $1 AND sr.refund_method = 'TUNAI'
      `,
      [shiftId]
    ) ?? { cash_refunds: 0 };
    const expectedCash = shift.opening_cash + cashSalesRow.net_cash_sales - cashReturnsRow.cash_refunds;
    const cleanCounted = Math.max(0, Math.round(countedCash));
    const variance = cleanCounted - expectedCash;
    const closedAt = (/* @__PURE__ */ new Date()).toISOString();
    await tx.execute(
      `UPDATE cash_shifts SET closing_cash = $1, expected_cash = $2, variance = $3, status = 'CLOSED', closed_at = $4 WHERE id = $5`,
      [cleanCounted, expectedCash, variance, closedAt, shiftId]
    );
    if (variance !== 0) {
      await upsertNotification(
        {
          type: "SELISIH_KAS",
          title: `Selisih Kas Shift: ${shift.cashier_name}`,
          message: `Shift ditutup dengan selisih Rp ${variance.toLocaleString("id-ID")} (Ekspektasi Rp ${expectedCash.toLocaleString("id-ID")}, Terhitung Rp ${cleanCounted.toLocaleString("id-ID")}).`,
          linkPath: "/riwayat-transaksi",
          dedupKey: `shift-variance-${shiftId}`
        },
        tx
      );
    }
    await writeAudit(
      {
        userId: actor.id,
        userName: actor.name,
        action: "SHIFT_CLOSED",
        entity: "CashShift",
        entityId: shiftId,
        after: { expectedCash, closingCash: cleanCounted, variance }
      },
      tx
    );
    return { expectedCash, closingCash: cleanCounted, variance };
  });
}
async function nextInvoiceNumber(client) {
  const wibYear = new Date(Date.now() + 7 * 60 * 60 * 1e3).getUTCFullYear();
  const row = await client.queryOne(
    `
      INSERT INTO invoice_counters (year, last_seq) VALUES ($1, 1)
      ON CONFLICT (year) DO UPDATE SET last_seq = invoice_counters.last_seq + 1
      RETURNING last_seq
    `,
    [wibYear]
  );
  return `INV-${wibYear}-${row.last_seq}`;
}
async function createSale(input, cashier) {
  return withTransaction(async (tx) => {
    const existingSale = await tx.queryOne(`SELECT id, invoice_no, change_due FROM sales WHERE idempotency_key = $1`, [
      input.idempotencyKey
    ]);
    if (existingSale) {
      return {
        saleId: existingSale.id,
        invoiceNo: existingSale.invoice_no,
        changeDue: existingSale.change_due
      };
    }
    const shift = await getActiveShift(cashier.id, tx);
    if (!shift) {
      throw new DomainError(
        "CONFLICT",
        "Buka shift kasir terlebih dahulu sebelum memproses transaksi."
      );
    }
    const settings = await getStoreSettings(tx);
    const rules = await loadPricingRules(tx);
    let customerName = "Umum (Walk-in)";
    let customerCategoryCode = "UMUM";
    let customerCreditLimitOverride = null;
    if (input.customerId) {
      const cust = await tx.queryOne(`SELECT id, name, category_code, credit_limit_override, active FROM customers WHERE id = $1`, [
        input.customerId
      ]);
      if (!cust || !cust.active) {
        throw new DomainError("NOT_FOUND", "Pelanggan tidak ditemukan.");
      }
      customerName = cust.name;
      customerCategoryCode = cust.category_code;
      customerCreditLimitOverride = cust.credit_limit_override;
    }
    const sortedLines = [...input.lines].sort((a, b) => a.productId - b.productId);
    const dbProducts = /* @__PURE__ */ new Map();
    for (const l of sortedLines) {
      const p = await tx.queryOne(
        `SELECT id, sku, name, scope, buy_price, sell_price, on_hand, deleted_at, active FROM products WHERE id = $1`,
        [l.productId]
      );
      if (!p || p.deleted_at || !p.active) {
        throw new DomainError("NOT_FOUND", "Salah satu produk tidak tersedia.");
      }
      dbProducts.set(p.id, p);
    }
    const cartLines = sortedLines.map((l) => {
      const p = dbProducts.get(l.productId);
      return {
        productId: p.id,
        sku: p.sku,
        name: p.name,
        productCategory: p.scope,
        unitPrice: p.sell_price,
        buyPrice: p.buy_price,
        qty: l.qty
      };
    });
    const initialPriced = priceCart(
      {
        lines: cartLines,
        customerCategoryCode,
        manualDiscount: input.manualDiscount ?? 0,
        ppnBps: settings.ppnBps
      },
      rules
    );
    let supervisorUser = null;
    if (initialPriced.warnings.length > 0) {
      if (!input.supervisorPin) {
        if (initialPriced.warnings.includes("BELOW_COST")) {
          throw new DomainError(
            "BELOW_COST",
            "Diskon menyebabkan harga di bawah harga beli. Diperlukan PIN Owner untuk melanjutkan."
          );
        }
        throw new DomainError(
          "MANUAL_OVER_LIMIT",
          "Diskon manual melebihi batas kasir. Diperlukan PIN Supervisor untuk melanjutkan."
        );
      }
      supervisorUser = await verifySupervisorPin(input.supervisorPin, cashier.id, tx);
      if (!supervisorUser) {
        throw new DomainError("FORBIDDEN", "PIN Supervisor tidak valid.");
      }
      if (initialPriced.warnings.includes("BELOW_COST") && supervisorUser.role !== "OWNER") {
        throw new DomainError(
          "FORBIDDEN",
          "Override harga di bawah harga beli hanya dapat disetujui oleh Owner."
        );
      }
    }
    const finalPriced = supervisorUser ? priceCart(
      {
        lines: cartLines,
        customerCategoryCode,
        manualDiscount: input.manualDiscount ?? 0,
        ppnBps: settings.ppnBps,
        override: { by: supervisorUser.name }
      },
      rules
    ) : initialPriced;
    const totalPaid = input.payments.reduce((sum, p) => sum + Math.max(0, Math.round(p.amount)), 0);
    const catRule = rules.customerCategories.find((c) => c.code === customerCategoryCode);
    const creditTermDays = catRule?.creditTermDays ?? 0;
    const effectiveCreditLimit = customerCreditLimitOverride ?? catRule?.creditLimit ?? 0;
    let changeDue = 0;
    let creditShortfall = 0;
    if (totalPaid < finalPriced.total) {
      creditShortfall = finalPriced.total - totalPaid;
      if (!input.allowCredit || !input.customerId || creditTermDays <= 0) {
        throw new DomainError(
          "VALIDATION",
          `Pembayaran kurang dari total tagihan (kurang Rp ${creditShortfall.toLocaleString("id-ID")}).`
        );
      }
      const openRecRow = await tx.queryOne(
        `SELECT COALESCE(SUM(total_amount - paid_amount), 0) AS open_balance FROM receivables WHERE customer_id = $1 AND status != 'LUNAS'`,
        [input.customerId]
      ) ?? { open_balance: 0 };
      if (openRecRow.open_balance + creditShortfall > effectiveCreditLimit) {
        throw new DomainError(
          "VALIDATION",
          `Limit piutang pelanggan terlampaui (Sisa piutang saat ini Rp ${openRecRow.open_balance.toLocaleString("id-ID")}, limit Rp ${effectiveCreditLimit.toLocaleString("id-ID")}).`
        );
      }
    } else {
      changeDue = totalPaid - finalPriced.total;
    }
    const invoiceNo = await nextInvoiceNumber(tx);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const saleRes = await tx.queryOne(
      `
        INSERT INTO sales (
          invoice_no, idempotency_key, cashier_id, cashier_name, shift_id,
          customer_id, customer_name, customer_category_code,
          subtotal, discount_total, manual_discount, taxable, ppn, total,
          paid_amount, change_due, status, pricing_snapshot, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'SELESAI', $17, $18)
        RETURNING id
      `,
      [
        invoiceNo,
        input.idempotencyKey,
        cashier.id,
        cashier.name,
        shift.id,
        input.customerId ?? null,
        customerName,
        customerCategoryCode,
        finalPriced.subtotal,
        finalPriced.discountTotal,
        finalPriced.manualDiscountApplied,
        finalPriced.taxable,
        finalPriced.ppn,
        finalPriced.total,
        totalPaid,
        changeDue,
        JSON.stringify({
          ppnBps: settings.ppnBps,
          customerCategoryCode,
          warnings: finalPriced.warnings
        }),
        nowIso
      ]
    );
    const saleId = saleRes.id;
    for (const l of finalPriced.lines) {
      const prod = dbProducts.get(l.productId);
      await tx.execute(
        `
          INSERT INTO sale_lines (
            sale_id, product_id, sku, product_name, product_scope,
            qty, returned_qty, unit_price, cogs_unit, discount_amount, discount_source, line_total
          ) VALUES ($1, $2, $3, $4, $5, $6, 0, $7, $8, $9, $10, $11)
        `,
        [
          saleId,
          prod.id,
          prod.sku,
          prod.name,
          prod.scope,
          l.qty,
          l.unitPrice,
          prod.buy_price,
          l.discountAmount,
          l.discountSource,
          l.lineTotal
        ]
      );
      await postStockMovement(
        {
          productId: prod.id,
          qty: -l.qty,
          type: "SALE_OUT",
          refType: "Sale",
          refId: invoiceNo,
          note: `Penjualan ${invoiceNo}`,
          actorId: cashier.id
        },
        tx
      );
    }
    let remainingChange = changeDue;
    const primaryScope = finalPriced.lines.some((l) => l.productCategory === "UNIT") ? "Penjualan Unit" : "Penjualan Sparepart";
    for (const pay of input.payments) {
      if (pay.amount <= 0) continue;
      await tx.execute(
        `INSERT INTO sale_payments (sale_id, method, amount, reference, created_at) VALUES ($1, $2, $3, $4, $5)`,
        [saleId, pay.method, pay.amount, pay.reference ?? null, nowIso]
      );
      let netAmount = pay.amount;
      if (pay.method === "TUNAI" && remainingChange > 0) {
        const deduct = Math.min(netAmount, remainingChange);
        netAmount -= deduct;
        remainingChange -= deduct;
      }
      if (netAmount > 0) {
        await postFinanceEntry(
          {
            entryDate: nowIso,
            type: "PEMASUKAN",
            category: primaryScope,
            account: paymentAccountForMethod(pay.method),
            amount: netAmount,
            description: `Penjualan ${pay.method} ${invoiceNo} \u2014 ${customerName}`,
            refType: "Sale",
            refId: invoiceNo,
            actorId: cashier.id,
            actorName: cashier.name
          },
          tx
        );
      }
    }
    if (creditShortfall > 0 && input.customerId) {
      const dueDate = new Date(Date.now() + creditTermDays * 24 * 60 * 60 * 1e3).toISOString();
      await tx.execute(
        `
          INSERT INTO receivables (customer_id, sale_id, invoice_no, total_amount, paid_amount, due_date, status, created_at)
          VALUES ($1, $2, $3, $4, 0, $5, 'BELUM_LUNAS', $6)
        `,
        [input.customerId, saleId, invoiceNo, creditShortfall, dueDate, nowIso]
      );
    }
    if (input.customerId) {
      const custStats = await tx.queryOne(
        `SELECT category_code, lifetime_spend_12m, tx_count_12m FROM customers WHERE id = $1`,
        [input.customerId]
      );
      const nextSpend = custStats.lifetime_spend_12m + finalPriced.total;
      const nextCount = custStats.tx_count_12m + 1;
      const nextTier = evaluateCustomerTier({
        categoryCode: custStats.category_code,
        lifetimeSpend12m: nextSpend,
        txCount12m: nextCount
      });
      await tx.execute(
        `UPDATE customers SET lifetime_spend_12m = $1, tx_count_12m = $2, category_code = $3 WHERE id = $4`,
        [nextSpend, nextCount, nextTier, input.customerId]
      );
    }
    if (input.heldId) {
      await tx.execute(`DELETE FROM held_carts WHERE id = $1`, [input.heldId]);
    }
    await writeAudit(
      {
        userId: cashier.id,
        userName: cashier.name,
        action: "SALE_CREATED",
        entity: "Sale",
        entityId: invoiceNo,
        after: { total: finalPriced.total, supervisorOverride: supervisorUser?.name ?? null }
      },
      tx
    );
    return { saleId, invoiceNo, changeDue };
  });
}
async function voidSale(saleId, reason, supervisor) {
  await withTransaction(async (tx) => {
    const sale = await tx.queryOne(
      `SELECT id, invoice_no, shift_id, customer_id, total, status, cashier_name FROM sales WHERE id = $1`,
      [saleId]
    );
    if (!sale) throw new DomainError("NOT_FOUND", "Transaksi tidak ditemukan.");
    if (sale.status !== "SELESAI") {
      throw new DomainError("CONFLICT", "Hanya transaksi selesai yang dapat dibatalkan (void).");
    }
    if (sale.shift_id) {
      const shift = await tx.queryOne(
        `SELECT status FROM cash_shifts WHERE id = $1`,
        [sale.shift_id]
      );
      if (!shift || shift.status === "CLOSED") {
        throw new DomainError(
          "CONFLICT",
          "Shift kasir sudah ditutup. Gunakan fitur Retur Barang untuk koreksi setelah tutup shift."
        );
      }
    }
    const lines = await tx.query(
      `SELECT product_id, qty FROM sale_lines WHERE sale_id = $1`,
      [saleId]
    );
    for (const l of lines) {
      await postStockMovement(
        {
          productId: l.product_id,
          qty: l.qty,
          type: "RETURN_IN",
          refType: "VoidSale",
          refId: sale.invoice_no,
          note: `Void ${sale.invoice_no}: ${reason}`,
          actorId: supervisor.id
        },
        tx
      );
    }
    const finEntries = await tx.query(
      `SELECT account, amount FROM finance_entries WHERE ref_type = 'Sale' AND ref_id = $1 AND type = 'PEMASUKAN'`,
      [sale.invoice_no]
    );
    for (const fe of finEntries) {
      await postFinanceEntry(
        {
          type: "PENGELUARAN",
          category: "Void Transaksi",
          account: fe.account,
          amount: fe.amount,
          description: `Void ${sale.invoice_no}: ${reason}`,
          refType: "VoidSale",
          refId: sale.invoice_no,
          actorId: supervisor.id,
          actorName: supervisor.name
        },
        tx
      );
    }
    const rec = await tx.queryOne(
      `SELECT id, paid_amount FROM receivables WHERE sale_id = $1`,
      [saleId]
    );
    if (rec) {
      if (rec.paid_amount > 0) {
        throw new DomainError(
          "CONFLICT",
          "Piutang transaksi ini sudah dicicil. Gunakan fitur Retur Barang."
        );
      }
      await tx.execute(`DELETE FROM receivables WHERE id = $1`, [rec.id]);
    }
    if (sale.customer_id) {
      await tx.execute(
        `UPDATE customers SET lifetime_spend_12m = GREATEST(0, lifetime_spend_12m - $1), tx_count_12m = GREATEST(0, tx_count_12m - 1) WHERE id = $2`,
        [sale.total, sale.customer_id]
      );
    }
    await tx.execute(`UPDATE sales SET status = 'DIBATALKAN', void_reason = $1 WHERE id = $2`, [
      reason,
      saleId
    ]);
    await upsertNotification(
      {
        type: "VOID_RETUR",
        title: `Pembatalan Transaksi ${sale.invoice_no}`,
        message: `Transaksi senilai Rp ${sale.total.toLocaleString("id-ID")} dibatalkan dengan persetujuan ${supervisor.name}. Alasan: ${reason}`,
        linkPath: "/riwayat-transaksi",
        dedupKey: `void-sale-${saleId}`
      },
      tx
    );
    await writeAudit(
      {
        userId: supervisor.id,
        userName: supervisor.name,
        action: "SALE_VOIDED",
        entity: "Sale",
        entityId: sale.invoice_no,
        after: { reason }
      },
      tx
    );
  });
}
async function returnSaleItems(saleId, input, supervisor) {
  return withTransaction(async (tx) => {
    const sale = await tx.queryOne(
      `SELECT id, invoice_no, status, subtotal, discount_total, taxable, ppn, total FROM sales WHERE id = $1`,
      [saleId]
    );
    if (!sale) throw new DomainError("NOT_FOUND", "Transaksi tidak ditemukan.");
    if (sale.status === "DIBATALKAN" || sale.status === "PENDING") {
      throw new DomainError("CONFLICT", "Transaksi ini tidak dapat diretur.");
    }
    let totalRefund = 0;
    for (const reqLine of input.lines) {
      if (reqLine.qty <= 0) continue;
      const line = await tx.queryOne(`SELECT id, product_id, qty, returned_qty, line_total FROM sale_lines WHERE id = $1 AND sale_id = $2`, [
        reqLine.lineId,
        saleId
      ]);
      if (!line) throw new DomainError("NOT_FOUND", "Baris penjualan tidak ditemukan.");
      if (reqLine.qty > line.qty - line.returned_qty) {
        throw new DomainError("VALIDATION", "Jumlah retur melebihi jumlah barang terjual.");
      }
      const lineNetPerUnit = line.line_total / line.qty;
      const ppnFactor = sale.taxable > 0 ? sale.total / sale.taxable : 1;
      const refundForLine = Math.round(lineNetPerUnit * reqLine.qty * ppnFactor);
      totalRefund += refundForLine;
      await tx.execute(`UPDATE sale_lines SET returned_qty = returned_qty + $1 WHERE id = $2`, [
        reqLine.qty,
        line.id
      ]);
      if (input.restock) {
        await postStockMovement(
          {
            productId: line.product_id,
            qty: reqLine.qty,
            type: "RETURN_IN",
            refType: "SaleReturn",
            refId: sale.invoice_no,
            note: `Retur ${sale.invoice_no}: ${input.reason}`,
            actorId: supervisor.id
          },
          tx
        );
      }
      await tx.execute(
        `
          INSERT INTO sale_returns (sale_id, product_id, qty, refund_amount, refund_method, restock, reason, approved_by, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `,
        [
          saleId,
          line.product_id,
          reqLine.qty,
          refundForLine,
          input.refundMethod,
          input.restock ? 1 : 0,
          input.reason,
          supervisor.id,
          (/* @__PURE__ */ new Date()).toISOString()
        ]
      );
    }
    if (totalRefund <= 0) {
      throw new DomainError("VALIDATION", "Pilih minimal 1 item untuk diretur.");
    }
    const account = input.refundMethod === "TUNAI" ? "KAS" : input.refundMethod === "QRIS" ? "QRIS" : "BANK";
    await postFinanceEntry(
      {
        type: "PENGELUARAN",
        category: "Retur Penjualan",
        account,
        amount: totalRefund,
        description: `Retur ${sale.invoice_no}: ${input.reason}`,
        refType: "SaleReturn",
        refId: sale.invoice_no,
        actorId: supervisor.id,
        actorName: supervisor.name
      },
      tx
    );
    await tx.execute(`UPDATE sales SET status = 'RETUR' WHERE id = $1`, [saleId]);
    await upsertNotification(
      {
        type: "VOID_RETUR",
        title: `Retur Barang ${sale.invoice_no}`,
        message: `Retur senilai Rp ${totalRefund.toLocaleString("id-ID")} (${input.restock ? "kembali ke stok" : "barang rusak"}). Alasan: ${input.reason}`,
        linkPath: "/riwayat-transaksi",
        dedupKey: `return-sale-${saleId}-${Date.now()}`
      },
      tx
    );
    await writeAudit(
      {
        userId: supervisor.id,
        userName: supervisor.name,
        action: "SALE_RETURNED",
        entity: "Sale",
        entityId: sale.invoice_no,
        after: { totalRefund, restock: input.restock, reason: input.reason }
      },
      tx
    );
    return { totalRefund };
  });
}
var init_sales = __esm({
  "src/server/domain/sales.ts"() {
    init_db();
    init_errors();
    init_audit();
    init_auth();
    init_pricing();
    init_pricing_loader();
    init_inventory();
    init_finance();
    init_notifications();
    init_customers();
  }
});

// src/server/domain/reports.ts
function calcPercentChange(current, previous) {
  if (previous <= 0) {
    return current > 0 ? { percent: 100, direction: "up" } : { percent: 0, direction: "flat" };
  }
  const diff = current - previous;
  const pct = Math.round(Math.abs(diff) / previous * 1e3) / 10;
  return {
    percent: pct,
    direction: diff > 0 ? "up" : diff < 0 ? "down" : "flat"
  };
}
async function getDashboardStats(now = /* @__PURE__ */ new Date()) {
  await syncOverdueReceivables();
  const today = todayRangeWIB(now);
  const yesterday = yesterdayRangeWIB(now);
  const lastWeek = lastWeekRangeWIB(now);
  const sumFinance = async (type, start, end) => {
    const row = await db.queryOne(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM finance_entries WHERE type = $1 AND entry_date >= $2 AND entry_date <= $3`,
      [type, start.toISOString(), end.toISOString()]
    );
    return row?.total ?? 0;
  };
  const [incomeToday, incomeYesterday, incomeLastWeek, expenseToday, expenseYesterday, expenseLastWeek] = await Promise.all([
    sumFinance("PEMASUKAN", today.start, today.end),
    sumFinance("PEMASUKAN", yesterday.start, yesterday.end),
    sumFinance("PEMASUKAN", lastWeek.start, lastWeek.end),
    sumFinance("PENGELUARAN", today.start, today.end),
    sumFinance("PENGELUARAN", yesterday.start, yesterday.end),
    sumFinance("PENGELUARAN", lastWeek.start, lastWeek.end)
  ]);
  const [soldQtyRow, returnedQtyRow, heldRows, recentSales, recentHeld] = await Promise.all([
    db.queryOne(
      `SELECT COALESCE(SUM(sl.qty - sl.returned_qty), 0) AS qty FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id WHERE s.status IN ('SELESAI', 'RETUR')`
    ),
    db.queryOne(
      `SELECT COALESCE(SUM(sl.returned_qty), 0) AS qty FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id WHERE s.status != 'DIBATALKAN'`
    ),
    db.query(`SELECT items_json FROM held_carts`),
    db.query(`
      SELECT id, invoice_no, cashier_name, customer_name, status, total, created_at
      FROM sales
      ORDER BY created_at DESC
      LIMIT 8
    `),
    db.query(`SELECT id, ref_code, cashier_name, customer_name, created_at FROM held_carts ORDER BY created_at DESC LIMIT 3`)
  ]);
  const soldQty = soldQtyRow?.qty ?? 0;
  const returnQty = returnedQtyRow?.qty ?? 0;
  const pendingQty = heldRows.reduce((acc, row) => {
    try {
      const items = JSON.parse(row.items_json);
      return acc + items.reduce((s, i) => s + (i.qty || 0), 0);
    } catch {
      return acc;
    }
  }, 0);
  const totalDonut = Math.max(1, soldQty + returnQty + pendingQty);
  const soldPct = Math.round(soldQty / totalDonut * 100);
  const returnPct = Math.round(returnQty / totalDonut * 100);
  const pendingPct = Math.max(0, 100 - soldPct - returnPct);
  const combinedRecent = [
    ...recentHeld.map((h) => ({
      id: -h.id,
      invoiceNo: h.ref_code,
      cashierName: h.cashier_name,
      customerName: h.customer_name,
      status: "PENDING",
      total: 0,
      createdAt: h.created_at
    })),
    ...recentSales.map((s) => ({
      id: s.id,
      invoiceNo: s.invoice_no,
      cashierName: s.cashier_name,
      customerName: s.customer_name,
      status: s.status,
      total: s.total,
      createdAt: s.created_at
    }))
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 8);
  const WIB_MS = 7 * 60 * 60 * 1e3;
  const wibNow = new Date(now.getTime() + WIB_MS);
  const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  const revenueSeries = [];
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(wibNow.getUTCFullYear(), wibNow.getUTCMonth() - i, 1));
    const mStart = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0) - WIB_MS);
    const mEnd = new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0) - WIB_MS - 1
    );
    const curRow = await db.queryOne(
      `SELECT COALESCE(SUM(total), 0) AS total FROM sales WHERE status IN ('SELESAI', 'RETUR') AND created_at >= $1 AND created_at <= $2`,
      [mStart.toISOString(), mEnd.toISOString()]
    );
    const lyStart = new Date(
      Date.UTC(d.getUTCFullYear() - 1, d.getUTCMonth(), 1, 0, 0, 0, 0) - WIB_MS
    );
    const lyEnd = new Date(
      Date.UTC(d.getUTCFullYear() - 1, d.getUTCMonth() + 1, 1, 0, 0, 0, 0) - WIB_MS - 1
    );
    const lyRow = await db.queryOne(
      `SELECT COALESCE(SUM(total), 0) AS total FROM sales WHERE status IN ('SELESAI', 'RETUR') AND created_at >= $1 AND created_at <= $2`,
      [lyStart.toISOString(), lyEnd.toISOString()]
    );
    revenueSeries.push({
      month: BULAN[d.getUTCMonth()],
      current: curRow?.total ?? 0,
      lastYear: lyRow?.total ?? 0
    });
  }
  return {
    incomeToday,
    incomeYesterday,
    incomeLastWeek,
    incomeChange: calcPercentChange(incomeToday, incomeYesterday),
    expenseToday,
    expenseYesterday,
    expenseLastWeek,
    expenseChange: calcPercentChange(expenseToday, expenseYesterday),
    donut: {
      soldPct,
      returnPct,
      pendingPct,
      soldQty,
      returnQty,
      pendingQty
    },
    recentTransactions: combinedRecent,
    revenueSeries
  };
}
async function getSalesReport(range) {
  const startIso = range.start ? new Date(range.start).toISOString() : new Date(Date.now() - 30 * 864e5).toISOString();
  const endIso = range.end ? new Date(range.end).toISOString() : (/* @__PURE__ */ new Date()).toISOString();
  const [summary, cogsRow, topProducts, byCustomerCategory, byCashier] = await Promise.all([
    db.queryOne(
      `
        SELECT
          COALESCE(SUM(total), 0) AS revenue,
          COUNT(*) AS invoice_count
        FROM sales
        WHERE status IN ('SELESAI', 'RETUR') AND created_at >= $1 AND created_at <= $2
      `,
      [startIso, endIso]
    ),
    db.queryOne(
      `
        SELECT COALESCE(SUM((sl.qty - sl.returned_qty) * sl.cogs_unit), 0) AS cogs
        FROM sale_lines sl
        JOIN sales s ON s.id = sl.sale_id
        WHERE s.status IN ('SELESAI', 'RETUR') AND s.created_at >= $1 AND s.created_at <= $2
      `,
      [startIso, endIso]
    ),
    db.query(
      `
        SELECT
          p.id,
          p.name,
          p.sku,
          p.image_url,
          SUM(sl.qty - sl.returned_qty) AS qty_sold,
          SUM(sl.line_total) AS revenue,
          SUM((sl.qty - sl.returned_qty) * sl.cogs_unit) AS cogs
        FROM sale_lines sl
        JOIN sales s ON s.id = sl.sale_id
        JOIN products p ON p.id = sl.product_id
        WHERE s.status IN ('SELESAI', 'RETUR') AND s.created_at >= $1 AND s.created_at <= $2
        GROUP BY p.id, p.name, p.sku, p.image_url
        ORDER BY revenue DESC
        LIMIT 8
      `,
      [startIso, endIso]
    ),
    db.query(
      `
        SELECT
          s.customer_category_code AS code,
          COALESCE(cc.name, s.customer_category_code) AS name,
          SUM(s.total) AS revenue,
          COUNT(*) AS invoice_count
        FROM sales s
        LEFT JOIN customer_categories cc ON cc.code = s.customer_category_code
        WHERE s.status IN ('SELESAI', 'RETUR') AND s.created_at >= $1 AND s.created_at <= $2
        GROUP BY s.customer_category_code, cc.name
        ORDER BY revenue DESC
      `,
      [startIso, endIso]
    ),
    db.query(
      `
        SELECT
          s.cashier_id,
          s.cashier_name,
          u.avatar_url,
          COUNT(*) AS invoice_count,
          SUM(s.total) AS revenue
        FROM sales s
        LEFT JOIN users u ON u.id = s.cashier_id
        WHERE s.status IN ('SELESAI', 'RETUR') AND s.created_at >= $1 AND s.created_at <= $2
        GROUP BY s.cashier_id, s.cashier_name, u.avatar_url
        ORDER BY revenue DESC
      `,
      [startIso, endIso]
    )
  ]);
  const revenue = summary?.revenue ?? 0;
  const invoiceCount = summary?.invoice_count ?? 0;
  const cogs = cogsRow?.cogs ?? 0;
  const grossProfit = revenue - cogs;
  const grossMarginPct = revenue > 0 ? Math.round(grossProfit / revenue * 1e3) / 10 : 0;
  return {
    revenue,
    cogs,
    grossProfit,
    grossMarginPct,
    invoiceCount,
    avgInvoice: invoiceCount > 0 ? Math.round(revenue / invoiceCount) : 0,
    topProducts: topProducts.map((p) => ({
      ...p,
      marginPct: p.revenue > 0 ? Math.round((p.revenue - p.cogs) / p.revenue * 1e3) / 10 : 0
    })),
    byCustomerCategory,
    byCashier
  };
}
async function buildSalesWorkbookBuffer(filters) {
  const clauses = [];
  const params = [];
  if (filters.start) {
    params.push(new Date(filters.start).toISOString());
    clauses.push(`s.created_at >= $${params.length}`);
  }
  if (filters.end) {
    params.push(new Date(filters.end).toISOString());
    clauses.push(`s.created_at <= $${params.length}`);
  }
  if (filters.status && filters.status !== "SEMUA") {
    params.push(filters.status);
    clauses.push(`s.status = $${params.length}`);
  }
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = await db.query(
    `
      SELECT
        s.invoice_no AS "No. Invoice",
        s.created_at AS "Waktu (UTC)",
        s.cashier_name AS "Kasir",
        s.customer_name AS "Pelanggan",
        s.customer_category_code AS "Kategori Pelanggan",
        s.subtotal AS "Subtotal (Rp)",
        s.discount_total AS "Diskon (Rp)",
        s.ppn AS "PPN (Rp)",
        s.total AS "Total (Rp)",
        s.status AS "Status"
      FROM sales s
      ${whereSql}
      ORDER BY s.created_at DESC
    `,
    params
  );
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, "Laporan Penjualan");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}
var XLSX;
var init_reports = __esm({
  "src/server/domain/reports.ts"() {
    XLSX = __toESM(require("xlsx"), 1);
    init_db();
    init_time();
    init_notifications();
  }
});

// src/shared/schemas.ts
var import_zod, SAFE_IMAGE_URL_REGEX, productInputSchema, stockMovementInputSchema, opnameLineInputSchema, supplierInputSchema, purchaseOrderInputSchema, receivePoInputSchema, customerInputSchema, createSaleInputSchema, financeEntryInputSchema, settlementInputSchema, settingsUpdateSchema;
var init_schemas = __esm({
  "src/shared/schemas.ts"() {
    import_zod = require("zod");
    SAFE_IMAGE_URL_REGEX = /^(?:\/(?:images|assets)\/[a-zA-Z0-9._/-]+|https?:\/\/[^\s]+|data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+)$/i;
    productInputSchema = import_zod.z.object({
      sku: import_zod.z.string().trim().min(2).max(40),
      barcode: import_zod.z.string().trim().max(40).optional().nullable(),
      name: import_zod.z.string().trim().min(2).max(120),
      categoryCode: import_zod.z.string().trim().min(2).max(40),
      buyPrice: import_zod.z.number().int().min(0),
      sellPrice: import_zod.z.number().int().min(0),
      minStock: import_zod.z.number().int().min(0),
      initialStock: import_zod.z.number().int().min(0).optional(),
      imageUrl: import_zod.z.string().trim().max(75e4, "Ukuran foto terlalu besar (maksimal ~500 KB setelah kompresi).").refine((val) => val === "" || SAFE_IMAGE_URL_REGEX.test(val), "Format foto atau URL gambar tidak valid.").optional().nullable(),
      active: import_zod.z.boolean().optional()
    });
    stockMovementInputSchema = import_zod.z.object({
      productId: import_zod.z.number().int().positive(),
      qty: import_zod.z.number().int().refine((v) => v !== 0, "Jumlah harus tidak nol"),
      type: import_zod.z.enum(["PURCHASE_IN", "ADJUSTMENT"]),
      note: import_zod.z.string().trim().max(250).optional()
    });
    opnameLineInputSchema = import_zod.z.object({
      productId: import_zod.z.number().int().positive(),
      physicalQty: import_zod.z.number().int().min(0),
      note: import_zod.z.string().trim().max(250).optional()
    });
    supplierInputSchema = import_zod.z.object({
      name: import_zod.z.string().trim().min(2).max(120),
      categoryDesc: import_zod.z.string().trim().max(200).optional(),
      picName: import_zod.z.string().trim().min(2).max(100),
      phone: import_zod.z.string().trim().min(6).max(30),
      termDays: import_zod.z.number().int().min(0).max(180),
      active: import_zod.z.boolean().optional()
    });
    purchaseOrderInputSchema = import_zod.z.object({
      supplierId: import_zod.z.number().int().positive(),
      note: import_zod.z.string().trim().max(250).optional(),
      lines: import_zod.z.array(
        import_zod.z.object({
          productId: import_zod.z.number().int().positive(),
          qtyOrdered: import_zod.z.number().int().positive(),
          buyPrice: import_zod.z.number().int().min(0)
        })
      ).min(1)
    });
    receivePoInputSchema = import_zod.z.object({
      updateBuyPrice: import_zod.z.boolean().optional(),
      lines: import_zod.z.array(
        import_zod.z.object({
          lineId: import_zod.z.number().int().positive(),
          qtyReceived: import_zod.z.number().int().min(0),
          buyPrice: import_zod.z.number().int().min(0)
        })
      ).min(1)
    });
    customerInputSchema = import_zod.z.object({
      name: import_zod.z.string().trim().min(2).max(120),
      phone: import_zod.z.string().trim().min(6).max(30),
      code: import_zod.z.string().trim().max(40).optional().nullable(),
      categoryCode: import_zod.z.string().trim().min(2).max(30),
      creditLimitOverride: import_zod.z.number().int().min(0).optional().nullable()
    });
    createSaleInputSchema = import_zod.z.object({
      idempotencyKey: import_zod.z.string().trim().min(8).max(100),
      customerId: import_zod.z.number().int().positive().optional().nullable(),
      lines: import_zod.z.array(
        import_zod.z.object({
          productId: import_zod.z.number().int().positive(),
          qty: import_zod.z.number().int().positive()
        })
      ).min(1),
      manualDiscount: import_zod.z.number().int().min(0).default(0),
      payments: import_zod.z.array(
        import_zod.z.object({
          method: import_zod.z.enum(["TUNAI", "QRIS", "TRANSFER", "KARTU"]),
          amount: import_zod.z.number().int().min(0),
          reference: import_zod.z.string().trim().max(100).optional()
        })
      ).default([]),
      allowCredit: import_zod.z.boolean().optional(),
      supervisorPin: import_zod.z.string().trim().max(20).optional(),
      heldId: import_zod.z.number().int().positive().optional()
    });
    financeEntryInputSchema = import_zod.z.object({
      entryDate: import_zod.z.string().trim().optional(),
      type: import_zod.z.enum(["PEMASUKAN", "PENGELUARAN"]),
      category: import_zod.z.string().trim().min(2).max(80),
      account: import_zod.z.enum(["KAS", "BANK", "QRIS"]),
      amount: import_zod.z.number().int().positive(),
      description: import_zod.z.string().trim().min(2).max(250)
    });
    settlementInputSchema = import_zod.z.object({
      kind: import_zod.z.enum(["PIUTANG", "HUTANG"]),
      id: import_zod.z.number().int().positive(),
      amount: import_zod.z.number().int().positive(),
      account: import_zod.z.enum(["KAS", "BANK", "QRIS"]),
      note: import_zod.z.string().trim().max(200).optional()
    });
    settingsUpdateSchema = import_zod.z.object({
      storeName: import_zod.z.string().trim().min(2).max(120),
      address: import_zod.z.string().trim().min(2).max(200),
      phone: import_zod.z.string().trim().min(4).max(40),
      ppnBps: import_zod.z.number().int().min(0).max(5e3),
      maxManualDiscountBps: import_zod.z.number().int().min(0).max(5e3),
      timezone: import_zod.z.string().trim().min(3).max(60)
    });
  }
});

// server.ts
var server_exports = {};
__export(server_exports, {
  app: () => app,
  ensureDbReady: () => ensureDbReady
});
async function ensureDbReady() {
  if (!dbReadyPromise) {
    dbReadyPromise = (async () => {
      await initSchema();
      await seedIfEmpty();
    })().catch((err) => {
      dbReadyPromise = null;
      throw err;
    });
  }
  return dbReadyPromise;
}
function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
function rateLimit(maxHits, windowMs, prefix) {
  return (req, _res, next) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const key = `${prefix}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    bucket.count += 1;
    if (bucket.count > maxHits) {
      next(new DomainError("LOCKED", "Terlalu banyak permintaan. Coba lagi sebentar.", 429));
      return;
    }
    next();
  };
}
function isHttpsRequest(req) {
  return req.secure || req.get("x-forwarded-proto") === "https";
}
function setSessionCookie(req, res, rawToken) {
  const secure = isHttpsRequest(req);
  const crossSite = req.get("Sec-Fetch-Site") === "cross-site";
  res.cookie("sb_session", rawToken, {
    httpOnly: true,
    secure,
    sameSite: secure && crossSite ? "none" : "lax",
    maxAge: 12 * 60 * 60 * 1e3,
    path: "/",
    ...secure && crossSite ? { partitioned: true } : {}
  });
}
function clearSessionCookie(req, res) {
  const secure = isHttpsRequest(req);
  const crossSite = req.get("Sec-Fetch-Site") === "cross-site";
  res.clearCookie("sb_session", {
    httpOnly: true,
    secure,
    sameSite: secure && crossSite ? "none" : "lax",
    path: "/",
    ...secure && crossSite ? { partitioned: true } : {}
  });
}
function parseId(raw) {
  const str = Array.isArray(raw) ? raw[0] : raw;
  const n = Number.parseInt(str ?? "", 10);
  if (!Number.isFinite(n) || n <= 0) {
    throw new DomainError("VALIDATION", "ID tidak valid.");
  }
  return n;
}
async function startServer() {
  if (hasDatabaseUrl()) {
    ensureDbReady().catch((err) => {
      console.warn(
        "Inisialisasi PostgreSQL tertunda (akan dicoba ulang saat request masuk):",
        err instanceof Error ? err.message : err
      );
    });
  } else {
    console.warn(
      "Peringatan: DATABASE_URL belum dikonfigurasi. Atur DATABASE_URL di .env sebelum memanggil endpoint /api."
    );
  }
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = import_path.default.resolve(process.cwd(), "dist");
    app.use(import_express.default.static(distDir));
    app.get("*", (_req, res) => {
      const indexFile = import_path.default.join(distDir, "index.html");
      if (import_fs.default.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("Build tidak ditemukan.");
      }
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Toko Sumber Bahagia server berjalan pada http://0.0.0.0:${PORT}`);
  });
}
var import_config, import_express, import_cookie_parser, import_helmet, import_crypto2, import_fs, import_path, import_zod2, dbReadyPromise, app, PORT, rateBuckets;
var init_server = __esm({
  "server.ts"() {
    import_config = require("dotenv/config");
    import_express = __toESM(require("express"), 1);
    import_cookie_parser = __toESM(require("cookie-parser"), 1);
    import_helmet = __toESM(require("helmet"), 1);
    import_crypto2 = __toESM(require("crypto"), 1);
    import_fs = __toESM(require("fs"), 1);
    import_path = __toESM(require("path"), 1);
    import_zod2 = require("zod");
    init_db();
    init_seed();
    init_errors();
    init_audit();
    init_auth();
    init_pricing_loader();
    init_inventory();
    init_customers();
    init_finance();
    init_sales();
    init_reports();
    init_notifications();
    init_schemas();
    init_time();
    init_rbac();
    dbReadyPromise = null;
    app = (0, import_express.default)();
    PORT = Number(process.env.PORT || 3e3);
    app.set("trust proxy", 1);
    app.use((0, import_helmet.default)({ contentSecurityPolicy: false }));
    app.use((0, import_cookie_parser.default)());
    app.use(import_express.default.json({ limit: "2mb" }));
    rateBuckets = /* @__PURE__ */ new Map();
    app.use("/api", (req, _res, next) => {
      if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") {
        next();
        return;
      }
      const hasXhrHeader = req.get("X-Requested-With") === "XMLHttpRequest";
      const origin = req.get("Origin");
      const host = req.get("Host");
      if (hasXhrHeader) {
        next();
        return;
      }
      if (origin && host) {
        try {
          const parsed = new URL(origin);
          if (parsed.host === host) {
            next();
            return;
          }
        } catch {
        }
      }
      next(new DomainError("FORBIDDEN", "Permintaan ditolak oleh kebijakan keamanan asal (CSRF)."));
    });
    app.use("/api", rateLimit(400, 6e4, "api"));
    app.use("/api", (req, _res, next) => {
      if (req.path === "/healthz") {
        next();
        return;
      }
      ensureDbReady().then(() => next()).catch(next);
    });
    app.get(
      "/api/healthz",
      asyncHandler(async (_req, res) => {
        const dbConfigured = hasDatabaseUrl();
        if (!dbConfigured) {
          res.json({ ok: true, dbConfigured: false, dbConnected: false, time: (/* @__PURE__ */ new Date()).toISOString() });
          return;
        }
        try {
          await db.queryOne(`SELECT 1 AS ok`);
          res.json({ ok: true, dbConfigured: true, dbConnected: true, time: (/* @__PURE__ */ new Date()).toISOString() });
        } catch {
          res.status(503).json({
            ok: false,
            dbConfigured: true,
            dbConnected: false,
            time: (/* @__PURE__ */ new Date()).toISOString()
          });
        }
      })
    );
    app.get(
      "/api/auth/status",
      asyncHandler(async (req, res) => {
        const token = extractTokenFromRequest(req);
        const [user, store] = await Promise.all([getSessionUser(token), getStoreSettings()]);
        if (!user) {
          res.json({
            authenticated: false,
            needsSetup: await needsInitialSetup(),
            store
          });
          return;
        }
        const [unreadRow, pricingRules] = await Promise.all([
          db.queryOne(`SELECT COUNT(*) AS count FROM notifications WHERE read_at IS NULL`),
          loadPricingRules()
        ]);
        res.json({
          authenticated: true,
          needsSetup: false,
          user,
          store,
          pricingRules,
          unreadNotifications: unreadRow?.count ?? 0
        });
      })
    );
    app.post(
      "/api/auth/setup",
      rateLimit(10, 15 * 6e4, "setup"),
      asyncHandler(async (req, res) => {
        const schema = import_zod2.z.object({
          setupToken: import_zod2.z.string().min(1, "Kode setup wajib diisi"),
          password: import_zod2.z.string().min(6, "Kata sandi minimal 6 karakter").max(100),
          supervisorPin: import_zod2.z.string().regex(/^\d{6,8}$/, "PIN Supervisor harus 6-8 digit angka")
        });
        const parsed = schema.parse(req.body);
        const expectedToken = process.env.SETUP_TOKEN?.trim();
        if (!expectedToken) {
          throw new DomainError("FORBIDDEN", "SETUP_TOKEN belum diatur di server.");
        }
        const given = import_crypto2.default.createHash("sha256").update(parsed.setupToken).digest();
        if (!import_crypto2.default.timingSafeEqual(given, import_crypto2.default.createHash("sha256").update(expectedToken).digest())) {
          throw new DomainError("FORBIDDEN", "Kode setup salah.");
        }
        const user = await claimInitialOwnerPassword(parsed.password, parsed.supervisorPin);
        const { rawToken, expiresAt } = await createSession(user.id);
        setSessionCookie(req, res, rawToken);
        await writeAudit({
          userId: user.id,
          userName: user.name,
          action: "OWNER_ACTIVATED",
          entity: "User",
          entityId: user.id
        });
        res.json({ user, token: rawToken, expiresAt });
      })
    );
    app.post(
      "/api/auth/login",
      rateLimit(20, 15 * 6e4, "login"),
      asyncHandler(async (req, res) => {
        const schema = import_zod2.z.object({
          email: import_zod2.z.string().email("Format email tidak valid"),
          password: import_zod2.z.string().min(1, "Kata sandi wajib diisi")
        });
        const parsed = schema.parse(req.body);
        const user = await authenticateUser(parsed.email, parsed.password);
        const { rawToken, expiresAt } = await createSession(user.id);
        setSessionCookie(req, res, rawToken);
        await writeAudit({
          userId: user.id,
          userName: user.name,
          action: "LOGIN",
          entity: "User",
          entityId: user.id
        });
        res.json({ user, token: rawToken, expiresAt });
      })
    );
    app.post(
      "/api/auth/logout",
      asyncHandler(async (req, res) => {
        const authHeader = req.headers.authorization;
        const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : void 0;
        const token = bearer || req.cookies?.sb_session;
        await revokeSession(token);
        clearSessionCookie(req, res);
        res.json({ ok: true });
      })
    );
    app.get(
      "/api/auth/me",
      requireAuth,
      asyncHandler(async (req, res) => {
        const [unreadRow, store, pricingRules] = await Promise.all([
          db.queryOne(`SELECT COUNT(*) AS count FROM notifications WHERE read_at IS NULL`),
          getStoreSettings(),
          loadPricingRules()
        ]);
        res.json({
          user: req.user,
          store,
          pricingRules,
          unreadNotifications: unreadRow?.count ?? 0
        });
      })
    );
    app.get(
      "/api/dashboard",
      requireAuth,
      requirePermission("dashboard:read"),
      asyncHandler(async (_req, res) => {
        res.json(await getDashboardStats());
      })
    );
    app.get(
      "/api/availability",
      requireAuth,
      requirePermission("product:read"),
      asyncHandler(async (req, res) => {
        const productId = req.query.productId ? Number(req.query.productId) : 0;
        const sku = typeof req.query.sku === "string" ? req.query.sku.trim() : "";
        const dateStr = typeof req.query.date === "string" ? req.query.date : dateKeyWIB();
        const product = productId ? await db.queryOne(
          `SELECT id, sku, barcode, name, on_hand, min_stock, sell_price, scope FROM products WHERE id = $1 AND deleted_at IS NULL`,
          [productId]
        ) : await db.queryOne(
          `SELECT id, sku, barcode, name, on_hand, min_stock, sell_price, scope FROM products WHERE sku = $1 AND deleted_at IS NULL`,
          [sku]
        );
        if (!product) {
          throw new DomainError("NOT_FOUND", "Produk tidak ditemukan.");
        }
        const incomingPo = await db.queryOne(
          `
        SELECT COALESCE(SUM(pol.qty_ordered - pol.qty_received), 0) AS incoming
        FROM purchase_order_lines pol
        JOIN purchase_orders po ON po.id = pol.po_id
        WHERE pol.product_id = $1 AND po.status IN ('ORDERED', 'PARTIAL')
      `,
          [product.id]
        ) ?? { incoming: 0 };
        res.json({
          product: {
            id: product.id,
            sku: product.sku,
            name: product.name,
            onHand: product.on_hand,
            minStock: product.min_stock,
            sellPrice: product.sell_price,
            status: stockStatus(product.on_hand, product.min_stock)
          },
          date: dateStr,
          incomingPoQty: incomingPo.incoming
        });
      })
    );
    app.get(
      "/api/products",
      requireAuth,
      requirePermission("product:read"),
      asyncHandler(async (req, res) => {
        const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
        const category = typeof req.query.category === "string" ? req.query.category.trim() : "";
        const includeInactive = req.query.includeInactive === "true";
        const [categories, rows] = await Promise.all([
          db.query(
            `SELECT code, name, scope FROM product_categories ORDER BY name ASC`
          ),
          db.query(`
        SELECT
          p.id, p.sku, p.barcode, p.name, p.category_code, pc.name AS category_name, p.scope,
          p.buy_price, p.sell_price, p.min_stock, p.on_hand, p.image_url, p.active, p.created_at
        FROM products p
        JOIN product_categories pc ON pc.code = p.category_code
        WHERE p.deleted_at IS NULL
        ORDER BY p.id ASC
      `)
        ]);
        const filtered = rows.filter((p) => includeInactive ? true : p.active === 1).filter((p) => !category || category === "SEMUA" ? true : p.category_code === category).filter((p) => {
          if (!q) return true;
          return p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || p.barcode && p.barcode.toLowerCase().includes(q);
        }).map((p) => ({
          id: p.id,
          sku: p.sku,
          barcode: p.barcode,
          name: p.name,
          categoryCode: p.category_code,
          categoryName: p.category_name,
          scope: p.scope,
          buyPrice: p.buy_price,
          sellPrice: p.sell_price,
          minStock: p.min_stock,
          onHand: p.on_hand,
          status: stockStatus(p.on_hand, p.min_stock),
          imageUrl: p.image_url,
          active: Boolean(p.active),
          createdAt: p.created_at
        }));
        res.json({ products: filtered, categories });
      })
    );
    app.post(
      "/api/products",
      requireAuth,
      requirePermission("product:write"),
      asyncHandler(async (req, res) => {
        const data = productInputSchema.parse(req.body);
        const cat = await db.queryOne(
          `SELECT code, scope FROM product_categories WHERE code = $1`,
          [data.categoryCode]
        );
        if (!cat) {
          throw new DomainError("VALIDATION", "Kategori produk tidak valid.");
        }
        const dupSku = await db.queryOne(
          `SELECT id FROM products WHERE LOWER(sku) = LOWER($1)`,
          [data.sku]
        );
        if (dupSku) {
          throw new DomainError("DUPLICATE_SKU", `SKU ${data.sku} sudah terdaftar.`);
        }
        if (data.barcode) {
          const dupBc = await db.queryOne(
            `SELECT id FROM products WHERE barcode = $1`,
            [data.barcode]
          );
          if (dupBc) {
            throw new DomainError("DUPLICATE_SKU", `Barcode ${data.barcode} sudah digunakan produk lain.`);
          }
        }
        const productId = await withTransaction(async (tx) => {
          const nowIso = (/* @__PURE__ */ new Date()).toISOString();
          const resIns = await tx.queryOne(
            `
          INSERT INTO products (sku, barcode, name, category_code, scope, buy_price, sell_price, min_stock, on_hand, image_url, active, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10, $11)
          RETURNING id
        `,
            [
              data.sku.toUpperCase(),
              data.barcode || null,
              data.name,
              cat.code,
              cat.scope,
              data.buyPrice,
              data.sellPrice,
              data.minStock,
              data.imageUrl || null,
              data.active === false ? 0 : 1,
              nowIso
            ]
          );
          const newId = resIns.id;
          if (data.initialStock && data.initialStock > 0) {
            await postStockMovement(
              {
                productId: newId,
                qty: data.initialStock,
                type: "OPNAME",
                refType: "NewProduct",
                refId: data.sku.toUpperCase(),
                note: "Stok awal saat pembuatan produk",
                actorId: req.user.id
              },
              tx
            );
          }
          await writeAudit(
            {
              userId: req.user.id,
              userName: req.user.name,
              action: "PRODUCT_CREATED",
              entity: "Product",
              entityId: newId,
              after: data
            },
            tx
          );
          return newId;
        });
        res.status(201).json({ id: productId });
      })
    );
    app.patch(
      "/api/products/:id",
      requireAuth,
      requirePermission("product:write"),
      asyncHandler(async (req, res) => {
        const id = parseId(req.params.id);
        const existing = await db.queryOne(`SELECT * FROM products WHERE id = $1 AND deleted_at IS NULL`, [id]);
        if (!existing) throw new DomainError("NOT_FOUND", "Produk tidak ditemukan.");
        const data = productInputSchema.partial().parse(req.body);
        const priceChanged = data.buyPrice !== void 0 && data.buyPrice !== existing.buy_price || data.sellPrice !== void 0 && data.sellPrice !== existing.sell_price;
        if (priceChanged && !can(req.user.role, "product:price:update")) {
          throw new DomainError(
            "FORBIDDEN",
            "Hanya Owner atau Admin yang dapat mengubah harga beli/jual produk."
          );
        }
        let nextScope = existing.scope;
        const nextCat = data.categoryCode ?? existing.category_code;
        if (data.categoryCode) {
          const cat = await db.queryOne(
            `SELECT scope FROM product_categories WHERE code = $1`,
            [data.categoryCode]
          );
          if (!cat) throw new DomainError("VALIDATION", "Kategori produk tidak valid.");
          nextScope = cat.scope;
        }
        if (data.sku && data.sku.toUpperCase() !== existing.sku) {
          const dup = await db.queryOne(
            `SELECT id FROM products WHERE LOWER(sku) = LOWER($1) AND id != $2`,
            [data.sku, id]
          );
          if (dup) throw new DomainError("DUPLICATE_SKU", `SKU ${data.sku} sudah digunakan produk lain.`);
        }
        const nextBuy = data.buyPrice ?? existing.buy_price;
        const nextSell = data.sellPrice ?? existing.sell_price;
        await withTransaction(async (tx) => {
          await tx.execute(
            `
          UPDATE products
          SET sku = $1, barcode = $2, name = $3, category_code = $4, scope = $5, buy_price = $6, sell_price = $7, min_stock = $8, image_url = $9, active = $10
          WHERE id = $11
        `,
            [
              (data.sku ?? existing.sku).toUpperCase(),
              data.barcode !== void 0 ? data.barcode || null : existing.barcode,
              data.name ?? existing.name,
              nextCat,
              nextScope,
              nextBuy,
              nextSell,
              data.minStock ?? existing.min_stock,
              data.imageUrl !== void 0 ? data.imageUrl || null : existing.image_url,
              data.active !== void 0 ? data.active ? 1 : 0 : existing.active,
              id
            ]
          );
          if (priceChanged) {
            await tx.execute(
              `
            INSERT INTO price_history (product_id, old_buy_price, new_buy_price, old_sell_price, new_sell_price, changed_by, changed_by_name, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          `,
              [
                id,
                existing.buy_price,
                nextBuy,
                existing.sell_price,
                nextSell,
                req.user.id,
                req.user.name,
                (/* @__PURE__ */ new Date()).toISOString()
              ]
            );
          }
          await writeAudit(
            {
              userId: req.user.id,
              userName: req.user.name,
              action: "PRODUCT_UPDATED",
              entity: "Product",
              entityId: id,
              before: existing,
              after: data
            },
            tx
          );
        });
        res.json({ ok: true });
      })
    );
    app.delete(
      "/api/products/:id",
      requireAuth,
      requirePermission("product:write"),
      asyncHandler(async (req, res) => {
        const id = parseId(req.params.id);
        const existing = await db.queryOne(
          `SELECT id, sku, name FROM products WHERE id = $1 AND deleted_at IS NULL`,
          [id]
        );
        if (!existing) throw new DomainError("NOT_FOUND", "Produk tidak ditemukan.");
        await db.execute(`UPDATE products SET deleted_at = $1, active = 0 WHERE id = $2`, [
          (/* @__PURE__ */ new Date()).toISOString(),
          id
        ]);
        await writeAudit({
          userId: req.user.id,
          userName: req.user.name,
          action: "PRODUCT_ARCHIVED",
          entity: "Product",
          entityId: id,
          before: existing
        });
        res.json({ ok: true });
      })
    );
    app.get(
      "/api/products/:id/price-history",
      requireAuth,
      requirePermission("product:read"),
      asyncHandler(async (req, res) => {
        const id = parseId(req.params.id);
        const rows = await db.query(
          `SELECT id, old_buy_price, new_buy_price, old_sell_price, new_sell_price, changed_by_name, created_at FROM price_history WHERE product_id = $1 ORDER BY created_at DESC LIMIT 30`,
          [id]
        );
        res.json({ history: rows });
      })
    );
    app.post(
      "/api/products/import-csv",
      requireAuth,
      requirePermission("product:write"),
      asyncHandler(async (req, res) => {
        const schema = import_zod2.z.object({
          csvText: import_zod2.z.string().min(1)
        });
        const { csvText } = schema.parse(req.body);
        const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (lines.length < 2) {
          throw new DomainError("VALIDATION", "CSV minimal harus memiliki header dan 1 baris data.");
        }
        const catRows = await db.query(
          `SELECT code, scope FROM product_categories`
        );
        const categories = new Map(catRows.map((c) => [c.code.toUpperCase(), c.scope]));
        const errors = [];
        let created = 0;
        await withTransaction(async (tx) => {
          for (let i = 1; i < lines.length; i += 1) {
            const cols = lines[i].split(",").map((c) => c.trim());
            const [sku, name, categoryCode, buyRaw, sellRaw, minRaw, stockRaw, barcode] = cols;
            if (!sku || !name || !categoryCode) {
              errors.push({ line: i + 1, message: "SKU, Nama, dan Kategori wajib diisi." });
              continue;
            }
            const scope = categories.get(categoryCode.toUpperCase());
            if (!scope) {
              errors.push({
                line: i + 1,
                message: `Kategori "${categoryCode}" tidak dikenal (MTB/LIPAT/ROAD/SPAREPART/AKSESORIS).`
              });
              continue;
            }
            const buyPrice = Number.parseInt(buyRaw || "0", 10);
            const sellPrice = Number.parseInt(sellRaw || "0", 10);
            const minStock = Number.parseInt(minRaw || "3", 10);
            const initialStock = Number.parseInt(stockRaw || "0", 10);
            if (Number.isNaN(buyPrice) || Number.isNaN(sellPrice) || buyPrice < 0 || sellPrice < 0) {
              errors.push({ line: i + 1, message: "Harga beli/jual tidak valid." });
              continue;
            }
            const dup = await tx.queryOne(
              `SELECT id FROM products WHERE LOWER(sku) = LOWER($1)`,
              [sku]
            );
            if (dup) {
              errors.push({ line: i + 1, message: `SKU ${sku} sudah terdaftar.` });
              continue;
            }
            const ins = await tx.queryOne(
              `
            INSERT INTO products (sku, barcode, name, category_code, scope, buy_price, sell_price, min_stock, on_hand, active, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, 1, $9)
            RETURNING id
          `,
              [
                sku.toUpperCase(),
                barcode || null,
                name,
                categoryCode.toUpperCase(),
                scope,
                buyPrice,
                sellPrice,
                Number.isNaN(minStock) ? 3 : minStock,
                (/* @__PURE__ */ new Date()).toISOString()
              ]
            );
            if (!Number.isNaN(initialStock) && initialStock > 0) {
              await postStockMovement(
                {
                  productId: ins.id,
                  qty: initialStock,
                  type: "OPNAME",
                  refType: "CsvImport",
                  refId: sku.toUpperCase(),
                  note: "Import CSV produk",
                  actorId: req.user.id
                },
                tx
              );
            }
            created += 1;
          }
          await writeAudit(
            {
              userId: req.user.id,
              userName: req.user.name,
              action: "PRODUCTS_IMPORTED_CSV",
              entity: "Product",
              entityId: "CSV",
              after: { created, errorCount: errors.length }
            },
            tx
          );
        });
        res.json({ created, errors });
      })
    );
    app.get(
      "/api/stock/summary",
      requireAuth,
      requirePermission("stock:read"),
      asyncHandler(async (_req, res) => {
        const rows = await db.query(`
      SELECT
        p.id, p.sku, p.barcode, p.name, p.category_code, pc.name AS category_name,
        p.on_hand, p.min_stock, p.buy_price, p.sell_price, p.image_url
      FROM products p
      JOIN product_categories pc ON pc.code = p.category_code
      WHERE p.deleted_at IS NULL AND p.active = 1
      ORDER BY p.on_hand ASC, p.name ASC
    `);
        const items = rows.map((r) => ({
          id: r.id,
          sku: r.sku,
          barcode: r.barcode,
          name: r.name,
          categoryCode: r.category_code,
          categoryName: r.category_name,
          onHand: r.on_hand,
          minStock: r.min_stock,
          buyPrice: r.buy_price,
          sellPrice: r.sell_price,
          imageUrl: r.image_url,
          status: stockStatus(r.on_hand, r.min_stock)
        }));
        res.json({
          summary: {
            totalSku: items.length,
            lowStockCount: items.filter((i) => i.status === "MENIPIS").length,
            outOfStockCount: items.filter((i) => i.status === "HABIS").length
          },
          items
        });
      })
    );
    app.get(
      "/api/stock/movements",
      requireAuth,
      requirePermission("stock:read"),
      asyncHandler(async (req, res) => {
        const productId = req.query.productId ? Number(req.query.productId) : null;
        const rows = productId ? await db.query(
          `
            SELECT sm.*, p.name AS product_name, p.sku, u.name AS actor_name
            FROM stock_movements sm
            JOIN products p ON p.id = sm.product_id
            LEFT JOIN users u ON u.id = sm.created_by
            WHERE sm.product_id = $1
            ORDER BY sm.created_at DESC LIMIT 80
          `,
          [productId]
        ) : await db.query(`
          SELECT sm.*, p.name AS product_name, p.sku, u.name AS actor_name
          FROM stock_movements sm
          JOIN products p ON p.id = sm.product_id
          LEFT JOIN users u ON u.id = sm.created_by
          ORDER BY sm.created_at DESC LIMIT 80
        `);
        res.json({ movements: rows });
      })
    );
    app.post(
      "/api/stock/movements",
      requireAuth,
      requirePermission("stock:adjust"),
      asyncHandler(async (req, res) => {
        const data = stockMovementInputSchema.parse(req.body);
        const out = await withTransaction(async (tx) => {
          const movementOut = await postStockMovement(
            {
              productId: data.productId,
              qty: data.qty,
              type: data.type,
              refType: "ManualStock",
              refId: data.type,
              note: data.note,
              actorId: req.user.id
            },
            tx
          );
          await writeAudit(
            {
              userId: req.user.id,
              userName: req.user.name,
              action: "STOCK_MOVEMENT_POSTED",
              entity: "Product",
              entityId: data.productId,
              after: { ...data, newOnHand: movementOut.onHand }
            },
            tx
          );
          return movementOut;
        });
        res.status(201).json(out);
      })
    );
    app.get(
      "/api/opname",
      requireAuth,
      requirePermission("stock:read"),
      asyncHandler(async (_req, res) => {
        const [opnames, products] = await Promise.all([
          db.query(`SELECT * FROM stock_opnames ORDER BY created_at DESC LIMIT 20`),
          db.query(`
        SELECT p.id, p.sku, p.name, p.category_code, pc.name AS category_name, p.on_hand
        FROM products p
        JOIN product_categories pc ON pc.code = p.category_code
        WHERE p.deleted_at IS NULL AND p.active = 1
        ORDER BY p.name ASC
      `)
        ]);
        const activeDraft = opnames.find((o) => o.status === "DRAFT") ?? opnames[0] ?? null;
        let linesByProduct = /* @__PURE__ */ new Map();
        if (activeDraft) {
          const lines = await db.query(
            `SELECT product_id, system_qty, physical_qty, diff_qty, note FROM stock_opname_lines WHERE opname_id = $1`,
            [activeDraft.id]
          );
          linesByProduct = new Map(lines.map((l) => [l.product_id, l]));
        }
        res.json({
          opnames,
          activeOpname: activeDraft,
          rows: products.map((p) => {
            const saved = linesByProduct.get(p.id);
            const sysQty = activeDraft?.status === "FINAL" && saved ? saved.system_qty : p.on_hand;
            const physQty = saved ? saved.physical_qty : p.on_hand;
            return {
              productId: p.id,
              sku: p.sku,
              name: p.name,
              categoryCode: p.category_code,
              categoryName: p.category_name,
              systemQty: sysQty,
              physicalQty: physQty,
              diffQty: physQty - sysQty,
              note: saved?.note ?? ""
            };
          })
        });
      })
    );
    app.post(
      "/api/opname",
      requireAuth,
      requirePermission("stock:opname"),
      asyncHandler(async (req, res) => {
        const schema = import_zod2.z.object({ note: import_zod2.z.string().max(250).optional() });
        const data = schema.parse(req.body ?? {});
        const code = `OPN-${dateKeyWIB().replace(/-/g, "")}-${Math.floor(100 + Math.random() * 900)}`;
        const ins = await db.queryOne(
          `INSERT INTO stock_opnames (code, status, note, created_by, created_by_name, created_at) VALUES ($1, 'DRAFT', $2, $3, $4, $5) RETURNING id`,
          [code, data.note ?? "Sesi opname stok baru", req.user.id, req.user.name, (/* @__PURE__ */ new Date()).toISOString()]
        );
        res.status(201).json({ id: ins.id, code });
      })
    );
    app.put(
      "/api/opname/:id",
      requireAuth,
      requirePermission("stock:opname"),
      asyncHandler(async (req, res) => {
        const opnameId = parseId(req.params.id);
        const schema = import_zod2.z.object({ lines: import_zod2.z.array(opnameLineInputSchema).min(1) });
        const data = schema.parse(req.body);
        await saveOpnameLines(opnameId, data.lines, req.user);
        res.json({ ok: true });
      })
    );
    app.post(
      "/api/opname/:id/finalize",
      requireAuth,
      requirePermission("stock:opname"),
      asyncHandler(async (req, res) => {
        const opnameId = parseId(req.params.id);
        const schema = import_zod2.z.object({ lines: import_zod2.z.array(opnameLineInputSchema).optional() });
        const data = schema.parse(req.body ?? {});
        if (data.lines && data.lines.length > 0) {
          await saveOpnameLines(opnameId, data.lines, req.user);
        }
        const result = await finalizeOpname(opnameId, req.user);
        res.json(result);
      })
    );
    app.get(
      "/api/suppliers",
      requireAuth,
      requirePermission("supplier:read"),
      asyncHandler(async (_req, res) => {
        await syncOverdueReceivables();
        const suppliers = await db.query(`
      SELECT
        s.*,
        COALESCE((SELECT SUM(p.total_amount - p.paid_amount) FROM payables p WHERE p.supplier_id = s.id AND p.status != 'LUNAS'), 0) AS open_payable,
        COALESCE((SELECT COUNT(*) FROM purchase_orders po WHERE po.supplier_id = s.id AND po.status IN ('ORDERED', 'PARTIAL')), 0) AS open_po_count
      FROM suppliers s
      ORDER BY s.name ASC
    `);
        res.json({ suppliers });
      })
    );
    app.post(
      "/api/suppliers",
      requireAuth,
      requirePermission("supplier:write"),
      asyncHandler(async (req, res) => {
        const data = supplierInputSchema.parse(req.body);
        const ins = await db.queryOne(
          `INSERT INTO suppliers (name, category_desc, pic_name, phone, term_days, active, created_at) VALUES ($1, $2, $3, $4, $5, 1, $6) RETURNING id`,
          [data.name, data.categoryDesc ?? "", data.picName, data.phone, data.termDays, (/* @__PURE__ */ new Date()).toISOString()]
        );
        const id = ins.id;
        await writeAudit({
          userId: req.user.id,
          userName: req.user.name,
          action: "SUPPLIER_CREATED",
          entity: "Supplier",
          entityId: id,
          after: data
        });
        res.status(201).json({ id });
      })
    );
    app.patch(
      "/api/suppliers/:id",
      requireAuth,
      requirePermission("supplier:write"),
      asyncHandler(async (req, res) => {
        const id = parseId(req.params.id);
        const existing = await db.queryOne(`SELECT * FROM suppliers WHERE id = $1`, [id]);
        if (!existing) throw new DomainError("NOT_FOUND", "Supplier tidak ditemukan.");
        const data = supplierInputSchema.partial().parse(req.body);
        await db.execute(
          `UPDATE suppliers SET name = $1, category_desc = $2, pic_name = $3, phone = $4, term_days = $5, active = $6 WHERE id = $7`,
          [
            data.name ?? existing.name,
            data.categoryDesc ?? existing.category_desc,
            data.picName ?? existing.pic_name,
            data.phone ?? existing.phone,
            data.termDays ?? existing.term_days,
            data.active !== void 0 ? data.active ? 1 : 0 : existing.active,
            id
          ]
        );
        res.json({ ok: true });
      })
    );
    app.get(
      "/api/purchase-orders",
      requireAuth,
      requirePermission("supplier:read"),
      asyncHandler(async (_req, res) => {
        const [pos, allLines, payables] = await Promise.all([
          db.query(`
        SELECT po.*, s.name AS supplier_name, s.term_days
        FROM purchase_orders po
        JOIN suppliers s ON s.id = po.supplier_id
        ORDER BY po.created_at DESC
      `),
          db.query(`
        SELECT pol.*, p.name AS product_name, p.sku
        FROM purchase_order_lines pol
        JOIN products p ON p.id = pol.product_id
        ORDER BY pol.id ASC
      `),
          db.query(`
        SELECT pay.*, s.name AS supplier_name
        FROM payables pay
        JOIN suppliers s ON s.id = pay.supplier_id
        ORDER BY pay.due_date ASC
      `)
        ]);
        const linesByPo = /* @__PURE__ */ new Map();
        for (const l of allLines) {
          const arr = linesByPo.get(l.po_id) ?? [];
          arr.push(l);
          linesByPo.set(l.po_id, arr);
        }
        res.json({
          purchaseOrders: pos.map((po) => ({
            ...po,
            lines: linesByPo.get(po.id) ?? []
          })),
          payables
        });
      })
    );
    app.post(
      "/api/purchase-orders",
      requireAuth,
      requirePermission("po:manage"),
      asyncHandler(async (req, res) => {
        const data = purchaseOrderInputSchema.parse(req.body);
        const sup = await db.queryOne(
          `SELECT id, name FROM suppliers WHERE id = $1 AND active = 1`,
          [data.supplierId]
        );
        if (!sup) throw new DomainError("NOT_FOUND", "Supplier tidak ditemukan.");
        const totalAmount = data.lines.reduce((s, l) => s + l.qtyOrdered * l.buyPrice, 0);
        const wibYear = new Date(Date.now() + 7 * 36e5).getUTCFullYear();
        const countRow = await db.queryOne(
          `SELECT COUNT(*) AS cnt FROM purchase_orders`
        ) ?? { cnt: 0 };
        const poNumber = `PO-${wibYear}-${101 + countRow.cnt}`;
        const out = await withTransaction(async (tx) => {
          const ins = await tx.queryOne(
            `INSERT INTO purchase_orders (po_number, supplier_id, status, total_amount, note, created_by, created_at) VALUES ($1, $2, 'ORDERED', $3, $4, $5, $6) RETURNING id`,
            [poNumber, data.supplierId, totalAmount, data.note ?? null, req.user.id, (/* @__PURE__ */ new Date()).toISOString()]
          );
          const poId = ins.id;
          for (const l of data.lines) {
            await tx.execute(
              `INSERT INTO purchase_order_lines (po_id, product_id, qty_ordered, qty_received, buy_price) VALUES ($1, $2, $3, 0, $4)`,
              [poId, l.productId, l.qtyOrdered, l.buyPrice]
            );
          }
          await writeAudit(
            {
              userId: req.user.id,
              userName: req.user.name,
              action: "PO_CREATED",
              entity: "PurchaseOrder",
              entityId: poNumber,
              after: { supplierName: sup.name, totalAmount }
            },
            tx
          );
          return { id: poId, poNumber };
        });
        res.status(201).json(out);
      })
    );
    app.post(
      "/api/purchase-orders/:id/receive",
      requireAuth,
      requirePermission("po:manage"),
      asyncHandler(async (req, res) => {
        const poId = parseId(req.params.id);
        const data = receivePoInputSchema.parse(req.body);
        await receivePurchaseOrder(poId, data, req.user);
        res.json({ ok: true });
      })
    );
    app.get(
      "/api/customer-categories",
      requireAuth,
      asyncHandler(async (_req, res) => {
        const categories = await db.query(`SELECT * FROM customer_categories ORDER BY code ASC`);
        res.json({ categories });
      })
    );
    app.get(
      "/api/customers",
      requireAuth,
      requirePermission("customer:read"),
      asyncHandler(async (req, res) => {
        await syncOverdueReceivables();
        const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
        const category = typeof req.query.category === "string" ? req.query.category.trim() : "";
        const [rows, receivables, categories] = await Promise.all([
          db.query(`
        SELECT
          c.*,
          cc.name AS category_name,
          cc.base_discount_bps,
          cc.scope AS discount_scope,
          cc.credit_term_days,
          cc.credit_limit,
          COALESCE((SELECT SUM(r.total_amount - r.paid_amount) FROM receivables r WHERE r.customer_id = c.id AND r.status != 'LUNAS'), 0) AS open_receivable
        FROM customers c
        JOIN customer_categories cc ON cc.code = c.category_code
        WHERE c.active = 1
        ORDER BY c.lifetime_spend_12m DESC, c.name ASC
      `),
          db.query(`
        SELECT r.*, c.name AS customer_name, c.category_code
        FROM receivables r
        JOIN customers c ON c.id = r.customer_id
        ORDER BY CASE r.status WHEN 'TERLAMBAT' THEN 0 WHEN 'BELUM_LUNAS' THEN 1 ELSE 2 END, r.due_date ASC
      `),
          db.query(`SELECT * FROM customer_categories ORDER BY base_discount_bps ASC`)
        ]);
        const filtered = rows.filter((c) => !category || category === "SEMUA" ? true : c.category_code === category).filter((c) => {
          if (!q) return true;
          return c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q) || c.code && c.code.toLowerCase().includes(q);
        });
        res.json({
          customers: filtered,
          receivables,
          categories,
          summary: {
            totalCustomers: rows.length,
            memberAndLoyalty: rows.filter(
              (c) => ["MEMBER", "SILVER", "GOLD", "PLATINUM"].includes(c.category_code)
            ).length,
            b2bCount: rows.filter(
              (c) => ["BENGKEL", "RESELLER", "INSTANSI", "KOMUNITAS"].includes(c.category_code)
            ).length,
            totalOpenReceivable: rows.reduce((s, c) => s + c.open_receivable, 0)
          }
        });
      })
    );
    app.post(
      "/api/customers",
      requireAuth,
      requirePermission("customer:write"),
      asyncHandler(async (req, res) => {
        const data = customerInputSchema.parse(req.body);
        const cat = await db.queryOne(`SELECT code FROM customer_categories WHERE code = $1`, [
          data.categoryCode
        ]);
        if (!cat) throw new DomainError("VALIDATION", "Kategori pelanggan tidak valid.");
        const dupPhone = await db.queryOne(`SELECT id FROM customers WHERE phone = $1`, [data.phone]);
        if (dupPhone) {
          throw new DomainError("CONFLICT", "Nomor telepon sudah terdaftar untuk pelanggan lain.");
        }
        const ins = await db.queryOne(
          `INSERT INTO customers (name, phone, code, category_code, credit_limit_override, active, created_at) VALUES ($1, $2, $3, $4, $5, 1, $6) RETURNING id`,
          [
            data.name,
            data.phone,
            data.code ?? null,
            data.categoryCode,
            data.creditLimitOverride ?? null,
            (/* @__PURE__ */ new Date()).toISOString()
          ]
        );
        const id = ins.id;
        await writeAudit({
          userId: req.user.id,
          userName: req.user.name,
          action: "CUSTOMER_CREATED",
          entity: "Customer",
          entityId: id,
          after: data
        });
        res.status(201).json({ id });
      })
    );
    app.patch(
      "/api/customers/:id",
      requireAuth,
      requirePermission("customer:write"),
      asyncHandler(async (req, res) => {
        const id = parseId(req.params.id);
        const existing = await db.queryOne(`SELECT * FROM customers WHERE id = $1`, [id]);
        if (!existing) throw new DomainError("NOT_FOUND", "Pelanggan tidak ditemukan.");
        const data = customerInputSchema.partial().parse(req.body);
        await db.execute(
          `UPDATE customers SET name = $1, phone = $2, code = $3, category_code = $4, credit_limit_override = $5 WHERE id = $6`,
          [
            data.name ?? existing.name,
            data.phone ?? existing.phone,
            data.code !== void 0 ? data.code : existing.code,
            data.categoryCode ?? existing.category_code,
            data.creditLimitOverride !== void 0 ? data.creditLimitOverride : existing.credit_limit_override,
            id
          ]
        );
        await writeAudit({
          userId: req.user.id,
          userName: req.user.name,
          action: "CUSTOMER_UPDATED",
          entity: "Customer",
          entityId: id,
          before: existing,
          after: data
        });
        res.json({ ok: true });
      })
    );
    app.post(
      "/api/customers/evaluate-tiers",
      requireAuth,
      requirePermission("customer:write"),
      asyncHandler(async (req, res) => {
        const out = await runTierEvaluation(req.user);
        res.json(out);
      })
    );
    app.get(
      "/api/customers/:id/history",
      requireAuth,
      requirePermission("customer:read"),
      asyncHandler(async (req, res) => {
        const id = parseId(req.params.id);
        const [sales, receivables] = await Promise.all([
          db.query(
            `SELECT id, invoice_no, total, paid_amount, status, created_at FROM sales WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 20`,
            [id]
          ),
          db.query(`SELECT * FROM receivables WHERE customer_id = $1 ORDER BY due_date ASC`, [id])
        ]);
        res.json({ sales, receivables });
      })
    );
    app.get(
      "/api/pos/shift",
      requireAuth,
      asyncHandler(async (req, res) => {
        const shift = await getActiveShift(req.user.id);
        res.json({ shift: shift ?? null });
      })
    );
    app.post(
      "/api/pos/shift/open",
      requireAuth,
      requirePermission("shift:manage"),
      asyncHandler(async (req, res) => {
        const schema = import_zod2.z.object({ openingCash: import_zod2.z.number().int().min(0) });
        const { openingCash } = schema.parse(req.body);
        const shift = await openShift(req.user, openingCash);
        res.status(201).json({ shift });
      })
    );
    app.post(
      "/api/pos/shift/close",
      requireAuth,
      requirePermission("shift:manage"),
      asyncHandler(async (req, res) => {
        const schema = import_zod2.z.object({
          shiftId: import_zod2.z.number().int().positive(),
          closingCash: import_zod2.z.number().int().min(0)
        });
        const { shiftId, closingCash } = schema.parse(req.body);
        const result = await closeShift(shiftId, closingCash, req.user);
        res.json(result);
      })
    );
    app.get(
      "/api/pos/held",
      requireAuth,
      requirePermission("sale:read"),
      asyncHandler(async (_req, res) => {
        const rows = await db.query(`SELECT * FROM held_carts ORDER BY created_at DESC`);
        res.json({
          heldCarts: rows.map((r) => ({
            ...r,
            items: JSON.parse(r.items_json)
          }))
        });
      })
    );
    app.post(
      "/api/pos/held",
      requireAuth,
      requirePermission("sale:create"),
      asyncHandler(async (req, res) => {
        const schema = import_zod2.z.object({
          customerId: import_zod2.z.number().int().positive().nullable().optional(),
          customerName: import_zod2.z.string().max(120).optional(),
          manualDiscount: import_zod2.z.number().int().min(0).default(0),
          items: import_zod2.z.array(
            import_zod2.z.object({ productId: import_zod2.z.number().int().positive(), qty: import_zod2.z.number().int().positive() })
          ).min(1)
        });
        const data = schema.parse(req.body);
        const wibYear = new Date(Date.now() + 7 * 36e5).getUTCFullYear();
        const refCode = `HLD-${wibYear}-${Math.floor(100 + Math.random() * 900)}`;
        const ins = await db.queryOne(
          `
        INSERT INTO held_carts (ref_code, cashier_id, cashier_name, customer_id, customer_name, manual_discount, items_json, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING id
      `,
          [
            refCode,
            req.user.id,
            req.user.name,
            data.customerId ?? null,
            data.customerName || "Umum (Walk-in)",
            data.manualDiscount,
            JSON.stringify(data.items),
            (/* @__PURE__ */ new Date()).toISOString()
          ]
        );
        res.status(201).json({ id: ins.id, refCode });
      })
    );
    app.delete(
      "/api/pos/held/:id",
      requireAuth,
      requirePermission("sale:create"),
      asyncHandler(async (req, res) => {
        const id = parseId(req.params.id);
        await db.execute(`DELETE FROM held_carts WHERE id = $1`, [id]);
        res.json({ ok: true });
      })
    );
    app.post(
      "/api/pos/sales",
      requireAuth,
      requirePermission("sale:create"),
      asyncHandler(async (req, res) => {
        const data = createSaleInputSchema.parse(req.body);
        const result = await createSale(data, req.user);
        res.status(201).json(result);
      })
    );
    app.get(
      "/api/sales",
      requireAuth,
      requirePermission("sale:read"),
      asyncHandler(async (req, res) => {
        const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
        const status = typeof req.query.status === "string" ? req.query.status.trim() : "";
        const [sales, held] = await Promise.all([
          db.query(`
        SELECT s.*,
          (SELECT STRING_AGG(sp.method, ' + ') FROM sale_payments sp WHERE sp.sale_id = s.id) AS payment_methods
        FROM sales s
        ORDER BY s.created_at DESC
        LIMIT 150
      `),
          db.query(
            `SELECT id, ref_code, cashier_name, customer_name, items_json, created_at FROM held_carts ORDER BY created_at DESC`
          )
        ]);
        const filteredSales = sales.filter((s) => {
          if (status && status !== "SEMUA" && s.status !== status) return false;
          if (!q) return true;
          return s.invoice_no.toLowerCase().includes(q) || s.customer_name.toLowerCase().includes(q) || s.cashier_name.toLowerCase().includes(q);
        });
        res.json({
          sales: filteredSales,
          heldCarts: held.map((h) => ({ ...h, items: JSON.parse(h.items_json) }))
        });
      })
    );
    app.get(
      "/api/sales/export.xlsx",
      requireAuth,
      requirePermission("report:export"),
      asyncHandler(async (req, res) => {
        const start = typeof req.query.start === "string" ? req.query.start : void 0;
        const end = typeof req.query.end === "string" ? req.query.end : void 0;
        const status = typeof req.query.status === "string" ? req.query.status : void 0;
        const buf = await buildSalesWorkbookBuffer({ start, end, status });
        res.setHeader(
          "Content-Type",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="laporan-penjualan-sumber-bahagia.xlsx"`
        );
        res.send(buf);
      })
    );
    app.get(
      "/api/sales/:id",
      requireAuth,
      requirePermission("sale:read"),
      asyncHandler(async (req, res) => {
        const id = parseId(req.params.id);
        const sale = await db.queryOne(`SELECT * FROM sales WHERE id = $1`, [id]);
        if (!sale) throw new DomainError("NOT_FOUND", "Transaksi tidak ditemukan.");
        const [lines, payments, returns, store] = await Promise.all([
          db.query(`SELECT * FROM sale_lines WHERE sale_id = $1`, [id]),
          db.query(`SELECT * FROM sale_payments WHERE sale_id = $1`, [id]),
          db.query(
            `SELECT sr.*, p.name AS product_name FROM sale_returns sr JOIN products p ON p.id = sr.product_id WHERE sr.sale_id = $1`,
            [id]
          ),
          getStoreSettings()
        ]);
        res.json({ sale, lines, payments, returns, store });
      })
    );
    app.post(
      "/api/sales/:id/void",
      requireAuth,
      requirePermission("sale:read"),
      asyncHandler(async (req, res) => {
        const saleId = parseId(req.params.id);
        const schema = import_zod2.z.object({
          reason: import_zod2.z.string().trim().min(3, "Alasan pembatalan wajib diisi").max(250),
          supervisorPin: import_zod2.z.string().trim().optional()
        });
        const { reason, supervisorPin } = schema.parse(req.body);
        let supervisor = can(req.user.role, "sale:void") ? req.user : null;
        if (!supervisor) {
          if (!supervisorPin) {
            throw new DomainError(
              "FORBIDDEN",
              "Diperlukan PIN Supervisor (Owner/Admin) untuk membatalkan transaksi."
            );
          }
          supervisor = await verifySupervisorPin(supervisorPin, req.user.id);
          if (!supervisor) throw new DomainError("FORBIDDEN", "PIN Supervisor tidak valid.");
        }
        await voidSale(saleId, reason, supervisor);
        res.json({ ok: true });
      })
    );
    app.post(
      "/api/sales/:id/return",
      requireAuth,
      requirePermission("sale:read"),
      asyncHandler(async (req, res) => {
        const saleId = parseId(req.params.id);
        const schema = import_zod2.z.object({
          lines: import_zod2.z.array(import_zod2.z.object({ lineId: import_zod2.z.number().int().positive(), qty: import_zod2.z.number().int().min(0) })).min(1),
          reason: import_zod2.z.string().trim().min(3, "Alasan retur wajib diisi").max(250),
          refundMethod: import_zod2.z.enum(["TUNAI", "TRANSFER", "QRIS"]),
          restock: import_zod2.z.boolean().default(true),
          supervisorPin: import_zod2.z.string().trim().optional()
        });
        const data = schema.parse(req.body);
        let supervisor = can(req.user.role, "sale:return") ? req.user : null;
        if (!supervisor) {
          if (!data.supervisorPin) {
            throw new DomainError(
              "FORBIDDEN",
              "Diperlukan PIN Supervisor (Owner/Admin) untuk memproses retur."
            );
          }
          supervisor = await verifySupervisorPin(data.supervisorPin, req.user.id);
          if (!supervisor) throw new DomainError("FORBIDDEN", "PIN Supervisor tidak valid.");
        }
        const out = await returnSaleItems(saleId, data, supervisor);
        res.json(out);
      })
    );
    app.get(
      "/api/finance/overview",
      requireAuth,
      requirePermission("finance:read"),
      asyncHandler(async (_req, res) => {
        res.json(await getFinanceOverview());
      })
    );
    app.get(
      "/api/finance/entries",
      requireAuth,
      requirePermission("finance:read"),
      asyncHandler(async (req, res) => {
        const type = typeof req.query.type === "string" ? req.query.type : "";
        const account = typeof req.query.account === "string" ? req.query.account : "";
        const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
        const rows = await db.query(`
      SELECT fe.*, u.name AS actor_name,
        CASE WHEN EXISTS(SELECT 1 FROM finance_entries rev WHERE rev.ref_type = 'FinanceCorrection' AND rev.ref_id = CAST(fe.id AS TEXT)) THEN 1 ELSE 0 END AS is_reversed
      FROM finance_entries fe
      LEFT JOIN users u ON u.id = fe.created_by
      ORDER BY fe.entry_date DESC, fe.id DESC
      LIMIT 200
    `);
        const filtered = rows.filter((r) => {
          if (type && type !== "SEMUA" && r.type !== type) return false;
          if (account && account !== "SEMUA" && r.account !== account) return false;
          if (!q) return true;
          return r.description.toLowerCase().includes(q) || r.category.toLowerCase().includes(q);
        });
        res.json({ entries: filtered });
      })
    );
    app.post(
      "/api/finance/entries",
      requireAuth,
      requirePermission("finance:write"),
      asyncHandler(async (req, res) => {
        const data = financeEntryInputSchema.parse(req.body);
        const id = await postFinanceEntry({
          ...data,
          actorId: req.user.id,
          actorName: req.user.name
        });
        res.status(201).json({ id });
      })
    );
    app.post(
      "/api/finance/entries/:id/reverse",
      requireAuth,
      requirePermission("finance:write"),
      asyncHandler(async (req, res) => {
        const id = parseId(req.params.id);
        const schema = import_zod2.z.object({ reason: import_zod2.z.string().trim().min(2).max(200) });
        const { reason } = schema.parse(req.body);
        const newId = await reverseFinanceEntry(id, reason, req.user);
        res.status(201).json({ id: newId });
      })
    );
    app.post(
      "/api/finance/settlements",
      requireAuth,
      requirePermission("finance:write"),
      asyncHandler(async (req, res) => {
        const data = settlementInputSchema.parse(req.body);
        await settleDebt(data, req.user);
        res.json({ ok: true });
      })
    );
    app.get(
      "/api/reports/sales",
      requireAuth,
      requirePermission("report:read"),
      asyncHandler(async (req, res) => {
        const start = typeof req.query.start === "string" ? req.query.start : void 0;
        const end = typeof req.query.end === "string" ? req.query.end : void 0;
        res.json(await getSalesReport({ start, end }));
      })
    );
    app.get(
      "/api/notifications",
      requireAuth,
      requirePermission("notification:read"),
      asyncHandler(async (_req, res) => {
        await syncOverdueReceivables();
        const notifications = await db.query(
          `SELECT * FROM notifications ORDER BY created_at DESC LIMIT 80`
        );
        res.json({ notifications });
      })
    );
    app.post(
      "/api/notifications/:id/read",
      requireAuth,
      requirePermission("notification:read"),
      asyncHandler(async (req, res) => {
        const id = parseId(req.params.id);
        await db.execute(
          `UPDATE notifications SET read_at = COALESCE(read_at, $1) WHERE id = $2`,
          [(/* @__PURE__ */ new Date()).toISOString(), id]
        );
        res.json({ ok: true });
      })
    );
    app.post(
      "/api/notifications/read-all",
      requireAuth,
      requirePermission("notification:read"),
      asyncHandler(async (_req, res) => {
        await db.execute(`UPDATE notifications SET read_at = $1 WHERE read_at IS NULL`, [
          (/* @__PURE__ */ new Date()).toISOString()
        ]);
        res.json({ ok: true });
      })
    );
    app.get(
      "/api/settings",
      requireAuth,
      requirePermission("settings:read"),
      asyncHandler(async (_req, res) => {
        const [settings, pricingRules] = await Promise.all([getStoreSettings(), loadPricingRules()]);
        res.json({ settings, pricingRules });
      })
    );
    app.put(
      "/api/settings",
      requireAuth,
      requirePermission("settings:write"),
      asyncHandler(async (req, res) => {
        const data = settingsUpdateSchema.parse(req.body);
        const before = await getStoreSettings();
        await db.execute(
          `
        UPDATE settings
        SET store_name = $1, address = $2, phone = $3, ppn_bps = $4, max_manual_discount_bps = $5, timezone = $6, updated_at = $7
        WHERE id = 1
      `,
          [
            data.storeName,
            data.address,
            data.phone,
            data.ppnBps,
            data.maxManualDiscountBps,
            data.timezone,
            (/* @__PURE__ */ new Date()).toISOString()
          ]
        );
        await writeAudit({
          userId: req.user.id,
          userName: req.user.name,
          action: "SETTINGS_UPDATED",
          entity: "Settings",
          entityId: 1,
          before,
          after: data
        });
        res.json({ settings: await getStoreSettings() });
      })
    );
    app.put(
      "/api/settings/pricing",
      requireAuth,
      requirePermission("settings:write"),
      asyncHandler(async (req, res) => {
        const schema = import_zod2.z.object({
          customerCategories: import_zod2.z.array(
            import_zod2.z.object({
              code: import_zod2.z.string(),
              baseDiscountBps: import_zod2.z.number().int().min(0).max(5e3),
              scope: import_zod2.z.enum(["ALL", "UNIT", "SPAREPART", "SPAREPART_AKSESORIS"]),
              creditTermDays: import_zod2.z.number().int().min(0).max(180),
              creditLimit: import_zod2.z.number().int().min(0)
            })
          ),
          batchTiers: import_zod2.z.array(
            import_zod2.z.object({
              id: import_zod2.z.number().int().positive().optional(),
              name: import_zod2.z.string().trim().min(2).max(80),
              scope: import_zod2.z.enum(["UNIT", "SPAREPART_AKSESORIS"]),
              minQty: import_zod2.z.number().int().min(2),
              bps: import_zod2.z.number().int().min(0).max(5e3),
              appliesToCategoryCodes: import_zod2.z.array(import_zod2.z.string()).nullable()
            })
          ).optional()
        });
        const data = schema.parse(req.body);
        await withTransaction(async (tx) => {
          for (const c of data.customerCategories) {
            await tx.execute(
              `
            UPDATE customer_categories
            SET base_discount_bps = $1, scope = $2, credit_term_days = $3, credit_limit = $4
            WHERE code = $5
          `,
              [c.baseDiscountBps, c.scope, c.creditTermDays, c.creditLimit, c.code]
            );
          }
          if (data.batchTiers) {
            await tx.execute(`DELETE FROM batch_discount_tiers`);
            for (const t of data.batchTiers) {
              await tx.execute(
                `
              INSERT INTO batch_discount_tiers (name, scope, min_qty, bps, applies_to_category_codes)
              VALUES ($1, $2, $3, $4, $5)
            `,
                [
                  t.name,
                  t.scope,
                  t.minQty,
                  t.bps,
                  t.appliesToCategoryCodes ? JSON.stringify(t.appliesToCategoryCodes) : null
                ]
              );
            }
          }
          await writeAudit(
            {
              userId: req.user.id,
              userName: req.user.name,
              action: "PRICING_RULES_UPDATED",
              entity: "PricingRules",
              entityId: "RULES",
              after: data
            },
            tx
          );
        });
        res.json({ pricingRules: await loadPricingRules() });
      })
    );
    app.get(
      "/api/staff",
      requireAuth,
      requirePermission("settings:read"),
      asyncHandler(async (_req, res) => {
        const staff = await db.query(
          `SELECT id, name, email, role, avatar_url, active, created_at FROM users ORDER BY id ASC`
        );
        res.json({ staff });
      })
    );
    app.post(
      "/api/staff",
      requireAuth,
      requirePermission("staff:manage"),
      asyncHandler(async (req, res) => {
        const schema = import_zod2.z.object({
          name: import_zod2.z.string().trim().min(2).max(100),
          email: import_zod2.z.string().email(),
          role: import_zod2.z.enum(["OWNER", "ADMIN", "KASIR", "GUDANG", "KEUANGAN"]),
          password: import_zod2.z.string().min(6).max(100),
          supervisorPin: import_zod2.z.string().regex(/^\d{6,8}$/).optional()
        });
        const data = schema.parse(req.body);
        const dup = await db.queryOne(`SELECT id FROM users WHERE LOWER(email) = LOWER($1)`, [
          data.email
        ]);
        if (dup) throw new DomainError("CONFLICT", "Email staf sudah terdaftar.");
        const ins = await db.queryOne(
          `INSERT INTO users (name, email, role, password_hash, supervisor_pin_hash, active, created_at) VALUES ($1, $2, $3, $4, $5, 1, $6) RETURNING id`,
          [
            data.name,
            data.email.toLowerCase(),
            data.role,
            hashSecret(data.password),
            data.supervisorPin ? hashSecret(data.supervisorPin) : null,
            (/* @__PURE__ */ new Date()).toISOString()
          ]
        );
        const newId = ins.id;
        await writeAudit({
          userId: req.user.id,
          userName: req.user.name,
          action: "STAFF_CREATED",
          entity: "User",
          entityId: newId,
          after: { name: data.name, email: data.email, role: data.role }
        });
        res.status(201).json({ id: newId });
      })
    );
    app.patch(
      "/api/staff/:id",
      requireAuth,
      requirePermission("staff:manage"),
      asyncHandler(async (req, res) => {
        const id = parseId(req.params.id);
        const existing = await db.queryOne(`SELECT id, name, email, role, active FROM users WHERE id = $1`, [id]);
        if (!existing) throw new DomainError("NOT_FOUND", "Staf tidak ditemukan.");
        const schema = import_zod2.z.object({
          name: import_zod2.z.string().trim().min(2).max(100).optional(),
          role: import_zod2.z.enum(["OWNER", "ADMIN", "KASIR", "GUDANG", "KEUANGAN"]).optional(),
          active: import_zod2.z.boolean().optional(),
          password: import_zod2.z.string().min(6).max(100).optional(),
          supervisorPin: import_zod2.z.string().regex(/^\d{6,8}$/).optional()
        });
        const data = schema.parse(req.body);
        await db.execute(`UPDATE users SET name = $1, role = $2, active = $3 WHERE id = $4`, [
          data.name ?? existing.name,
          data.role ?? existing.role,
          data.active !== void 0 ? data.active ? 1 : 0 : existing.active,
          id
        ]);
        if (data.password) {
          await db.execute(
            `UPDATE users SET password_hash = $1, failed_attempts = 0, locked_until = NULL WHERE id = $2`,
            [hashSecret(data.password), id]
          );
        }
        if (data.supervisorPin) {
          await db.execute(`UPDATE users SET supervisor_pin_hash = $1 WHERE id = $2`, [
            hashSecret(data.supervisorPin),
            id
          ]);
        }
        await writeAudit({
          userId: req.user.id,
          userName: req.user.name,
          action: "STAFF_UPDATED",
          entity: "User",
          entityId: id,
          after: { name: data.name, role: data.role, active: data.active }
        });
        res.json({ ok: true });
      })
    );
    app.get(
      "/api/audit-logs",
      requireAuth,
      requirePermission("audit:read"),
      asyncHandler(async (_req, res) => {
        const logs = await db.query(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 80`);
        res.json({ logs });
      })
    );
    app.use("/api", (err, _req, res, _next) => {
      if (err instanceof DomainError) {
        res.status(err.status).json({ error: { code: err.code, message: err.message } });
        return;
      }
      if (err instanceof import_zod2.z.ZodError) {
        const firstMsg = err.issues[0]?.message || "Data input tidak valid.";
        res.status(400).json({ error: { code: "VALIDATION", message: firstMsg } });
        return;
      }
      console.error("Unhandled API error:", err);
      res.status(500).json({ error: { code: "INTERNAL", message: "Terjadi kesalahan pada server." } });
    });
    if (!process.env.VERCEL) {
      startServer();
    }
  }
});

// src/server/vercel-entry.ts
var vercel_entry_exports = {};
__export(vercel_entry_exports, {
  default: () => handler
});
module.exports = __toCommonJS(vercel_entry_exports);
var cachedApp = null;
async function handler(req, res) {
  try {
    if (!cachedApp) {
      const mod = await Promise.resolve().then(() => (init_server(), server_exports));
      cachedApp = mod.app;
    }
    return cachedApp(req, res);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Gagal memulai server API.";
    console.error("Vercel API boot error:", err);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        error: {
          code: "SERVER_BOOT_ERROR",
          message: `Server API gagal dijalankan: ${message}`
        }
      })
    );
  }
}
