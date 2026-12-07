import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { db, hasDatabaseUrl, initSchema, withTransaction } from './src/server/db';
import { seedIfEmpty } from './src/server/seed';
import { DomainError } from './src/server/errors';
import { writeAudit } from './src/server/audit';
import {
  authenticateUser,
  claimInitialOwnerPassword,
  createSession,
  extractTokenFromRequest,
  getSessionUser,
  hashSecret,
  needsInitialSetup,
  requireAuth,
  requirePermission,
  revokeSession,
  verifySupervisorPin,
  type AuthedRequest,
} from './src/server/auth';
import { getStoreSettings, loadPricingRules } from './src/server/domain/pricing-loader';
import {
  finalizeOpname,
  postStockMovement,
  receivePurchaseOrder,
  saveOpnameLines,
  stockStatus,
} from './src/server/domain/inventory';
import { runTierEvaluation } from './src/server/domain/customers';
import {
  getFinanceOverview,
  postFinanceEntry,
  reverseFinanceEntry,
  settleDebt,
} from './src/server/domain/finance';
import {
  closeShift,
  createSale,
  getActiveShift,
  openShift,
  returnSaleItems,
  voidSale,
} from './src/server/domain/sales';
import {
  buildSalesWorkbookBuffer,
  getDashboardStats,
  getSalesReport,
} from './src/server/domain/reports';
import { syncOverdueReceivables } from './src/server/domain/notifications';
import {
  createSaleInputSchema,
  customerInputSchema,
  financeEntryInputSchema,
  opnameLineInputSchema,
  productInputSchema,
  purchaseOrderInputSchema,
  receivePoInputSchema,
  settingsUpdateSchema,
  settlementInputSchema,
  stockMovementInputSchema,
  supplierInputSchema,
} from './src/shared/schemas';
import { dateKeyWIB } from './src/shared/time';
import { can, type Role } from './src/shared/rbac';

let dbReadyPromise: Promise<void> | null = null;

export async function ensureDbReady(): Promise<void> {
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

function asyncHandler(
  fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req as AuthedRequest, res, next)).catch(next);
  };
}

export const app = express();
const PORT = Number(process.env.PORT || 3000);

app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cookieParser());
app.use(express.json({ limit: '2mb' }));

// Simple in-memory sliding-window rate limiter
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxHits: number, windowMs: number, prefix: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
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
      next(new DomainError('LOCKED', 'Terlalu banyak permintaan. Coba lagi sebentar.', 429));
      return;
    }
    next();
  };
}

// CSRF / Origin protection on mutating /api requests
app.use('/api', (req: Request, _res: Response, next: NextFunction) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  const hasXhrHeader = req.get('X-Requested-With') === 'XMLHttpRequest';
  const origin = req.get('Origin');
  const host = req.get('Host');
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
      // fall through
    }
  }
  next(new DomainError('FORBIDDEN', 'Permintaan ditolak oleh kebijakan keamanan asal (CSRF).'));
});

app.use('/api', rateLimit(400, 60_000, 'api'));

// Lazy PostgreSQL schema + seed initialization gate for all API routes except /api/healthz
app.use('/api', (req: Request, _res: Response, next: NextFunction) => {
  if (req.path === '/healthz') {
    next();
    return;
  }
  ensureDbReady()
    .then(() => next())
    .catch(next);
});

function isHttpsRequest(req: Request): boolean {
  return req.secure || req.get('x-forwarded-proto') === 'https';
}

function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const secure = isHttpsRequest(req);
  const crossSite = req.get('Sec-Fetch-Site') === 'cross-site';
  res.cookie('sb_session', rawToken, {
    httpOnly: true,
    secure,
    sameSite: secure && crossSite ? 'none' : 'lax',
    maxAge: 12 * 60 * 60 * 1000,
    path: '/',
    ...(secure && crossSite ? { partitioned: true } : {}),
  } as express.CookieOptions);
}

function clearSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  const crossSite = req.get('Sec-Fetch-Site') === 'cross-site';
  res.clearCookie('sb_session', {
    httpOnly: true,
    secure,
    sameSite: secure && crossSite ? 'none' : 'lax',
    path: '/',
    ...(secure && crossSite ? { partitioned: true } : {}),
  } as express.CookieOptions);
}

function parseId(raw: string | string[] | undefined): number {
  const str = Array.isArray(raw) ? raw[0] : raw;
  const n = Number.parseInt(str ?? '', 10);
  if (!Number.isFinite(n) || n <= 0) {
    throw new DomainError('VALIDATION', 'ID tidak valid.');
  }
  return n;
}

// Health check
app.get(
  '/api/healthz',
  asyncHandler(async (_req, res) => {
    const dbConfigured = hasDatabaseUrl();
    if (!dbConfigured) {
      res.json({ ok: true, dbConfigured: false, dbConnected: false, time: new Date().toISOString() });
      return;
    }
    try {
      await db.queryOne(`SELECT 1 AS ok`);
      res.json({ ok: true, dbConfigured: true, dbConnected: true, time: new Date().toISOString() });
    } catch {
      res.status(503).json({
        ok: false,
        dbConfigured: true,
        dbConnected: false,
        time: new Date().toISOString(),
      });
    }
  }),
);

// ================= AUTH =================
app.get(
  '/api/auth/status',
  asyncHandler(async (req, res) => {
    const token = extractTokenFromRequest(req);
    const [user, store] = await Promise.all([getSessionUser(token), getStoreSettings()]);
    if (!user) {
      res.json({
        authenticated: false,
        needsSetup: await needsInitialSetup(),
        store,
      });
      return;
    }
    const [unreadRow, pricingRules] = await Promise.all([
      db.queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM notifications WHERE read_at IS NULL`),
      loadPricingRules(),
    ]);
    res.json({
      authenticated: true,
      needsSetup: false,
      user,
      store,
      pricingRules,
      unreadNotifications: unreadRow?.count ?? 0,
    });
  }),
);

app.post(
  '/api/auth/setup',
  rateLimit(10, 15 * 60_000, 'setup'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      setupToken: z.string().min(1, 'Kode setup wajib diisi'),
      password: z.string().min(6, 'Kata sandi minimal 6 karakter').max(100),
      supervisorPin: z.string().regex(/^\d{6,8}$/, 'PIN Supervisor harus 6-8 digit angka'),
    });
    const parsed = schema.parse(req.body);
    const expectedToken = process.env.SETUP_TOKEN?.trim();
    if (!expectedToken) {
      throw new DomainError('FORBIDDEN', 'SETUP_TOKEN belum diatur di server.');
    }
    const given = crypto.createHash('sha256').update(parsed.setupToken).digest();
    if (!crypto.timingSafeEqual(given, crypto.createHash('sha256').update(expectedToken).digest())) {
      throw new DomainError('FORBIDDEN', 'Kode setup salah.');
    }
    const user = await claimInitialOwnerPassword(parsed.password, parsed.supervisorPin);
    const { rawToken, expiresAt } = await createSession(user.id);
    setSessionCookie(req, res, rawToken);
    await writeAudit({
      userId: user.id,
      userName: user.name,
      action: 'OWNER_ACTIVATED',
      entity: 'User',
      entityId: user.id,
    });
    res.json({ user, token: rawToken, expiresAt });
  }),
);

app.post(
  '/api/auth/login',
  rateLimit(20, 15 * 60_000, 'login'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      email: z.string().email('Format email tidak valid'),
      password: z.string().min(1, 'Kata sandi wajib diisi'),
    });
    const parsed = schema.parse(req.body);
    const user = await authenticateUser(parsed.email, parsed.password);
    const { rawToken, expiresAt } = await createSession(user.id);
    setSessionCookie(req, res, rawToken);
    await writeAudit({
      userId: user.id,
      userName: user.name,
      action: 'LOGIN',
      entity: 'User',
      entityId: user.id,
    });
    res.json({ user, token: rawToken, expiresAt });
  }),
);

app.post(
  '/api/auth/logout',
  asyncHandler(async (req, res) => {
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const token = bearer || req.cookies?.sb_session;
    await revokeSession(token);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  }),
);

app.get(
  '/api/auth/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const [unreadRow, store, pricingRules] = await Promise.all([
      db.queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM notifications WHERE read_at IS NULL`),
      getStoreSettings(),
      loadPricingRules(),
    ]);
    res.json({
      user: req.user,
      store,
      pricingRules,
      unreadNotifications: unreadRow?.count ?? 0,
    });
  }),
);

// ================= DASHBOARD & AVAILABILITY =================
app.get(
  '/api/dashboard',
  requireAuth,
  requirePermission('dashboard:read'),
  asyncHandler(async (_req, res) => {
    res.json(await getDashboardStats());
  }),
);

app.get(
  '/api/availability',
  requireAuth,
  requirePermission('product:read'),
  asyncHandler(async (req, res) => {
    const productId = req.query.productId ? Number(req.query.productId) : 0;
    const sku = typeof req.query.sku === 'string' ? req.query.sku.trim() : '';
    const dateStr = typeof req.query.date === 'string' ? req.query.date : dateKeyWIB();

    const product = productId
      ? await db.queryOne<{
          id: number;
          sku: string;
          barcode: string | null;
          name: string;
          on_hand: number;
          min_stock: number;
          sell_price: number;
          scope: string;
        }>(
          `SELECT id, sku, barcode, name, on_hand, min_stock, sell_price, scope FROM products WHERE id = $1 AND deleted_at IS NULL`,
          [productId],
        )
      : await db.queryOne<{
          id: number;
          sku: string;
          barcode: string | null;
          name: string;
          on_hand: number;
          min_stock: number;
          sell_price: number;
          scope: string;
        }>(
          `SELECT id, sku, barcode, name, on_hand, min_stock, sell_price, scope FROM products WHERE sku = $1 AND deleted_at IS NULL`,
          [sku],
        );

    if (!product) {
      throw new DomainError('NOT_FOUND', 'Produk tidak ditemukan.');
    }

    const incomingPo = (await db.queryOne<{ incoming: number }>(
      `
        SELECT COALESCE(SUM(pol.qty_ordered - pol.qty_received), 0) AS incoming
        FROM purchase_order_lines pol
        JOIN purchase_orders po ON po.id = pol.po_id
        WHERE pol.product_id = $1 AND po.status IN ('ORDERED', 'PARTIAL')
      `,
      [product.id],
    )) ?? { incoming: 0 };

    res.json({
      product: {
        id: product.id,
        sku: product.sku,
        name: product.name,
        onHand: product.on_hand,
        minStock: product.min_stock,
        sellPrice: product.sell_price,
        status: stockStatus(product.on_hand, product.min_stock),
      },
      date: dateStr,
      incomingPoQty: incomingPo.incoming,
    });
  }),
);

// ================= PRODUCTS =================
app.get(
  '/api/products',
  requireAuth,
  requirePermission('product:read'),
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const includeInactive = req.query.includeInactive === 'true';

    const [categories, rows] = await Promise.all([
      db.query<{ code: string; name: string; scope: string }>(
        `SELECT code, name, scope FROM product_categories ORDER BY name ASC`,
      ),
      db.query<{
        id: number;
        sku: string;
        barcode: string | null;
        name: string;
        category_code: string;
        category_name: string;
        scope: string;
        buy_price: number;
        sell_price: number;
        min_stock: number;
        on_hand: number;
        image_url: string | null;
        active: number;
        created_at: string;
      }>(`
        SELECT
          p.id, p.sku, p.barcode, p.name, p.category_code, pc.name AS category_name, p.scope,
          p.buy_price, p.sell_price, p.min_stock, p.on_hand, p.image_url, p.active, p.created_at
        FROM products p
        JOIN product_categories pc ON pc.code = p.category_code
        WHERE p.deleted_at IS NULL
        ORDER BY p.id ASC
      `),
    ]);

    const filtered = rows
      .filter((p) => (includeInactive ? true : p.active === 1))
      .filter((p) => (!category || category === 'SEMUA' ? true : p.category_code === category))
      .filter((p) => {
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q))
        );
      })
      .map((p) => ({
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
        createdAt: p.created_at,
      }));

    res.json({ products: filtered, categories });
  }),
);

app.post(
  '/api/products',
  requireAuth,
  requirePermission('product:write'),
  asyncHandler(async (req, res) => {
    const data = productInputSchema.parse(req.body);
    const cat = await db.queryOne<{ code: string; scope: 'UNIT' | 'SPAREPART' | 'AKSESORIS' }>(
      `SELECT code, scope FROM product_categories WHERE code = $1`,
      [data.categoryCode],
    );

    if (!cat) {
      throw new DomainError('VALIDATION', 'Kategori produk tidak valid.');
    }

    const dupSku = await db.queryOne<{ id: number }>(
      `SELECT id FROM products WHERE LOWER(sku) = LOWER($1)`,
      [data.sku],
    );
    if (dupSku) {
      throw new DomainError('DUPLICATE_SKU', `SKU ${data.sku} sudah terdaftar.`);
    }

    if (data.barcode) {
      const dupBc = await db.queryOne<{ id: number }>(
        `SELECT id FROM products WHERE barcode = $1`,
        [data.barcode],
      );
      if (dupBc) {
        throw new DomainError('DUPLICATE_SKU', `Barcode ${data.barcode} sudah digunakan produk lain.`);
      }
    }

    const productId = await withTransaction(async (tx) => {
      const nowIso = new Date().toISOString();
      const resIns = await tx.queryOne<{ id: number }>(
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
          nowIso,
        ],
      );

      const newId = resIns!.id;
      if (data.initialStock && data.initialStock > 0) {
        await postStockMovement(
          {
            productId: newId,
            qty: data.initialStock,
            type: 'OPNAME',
            refType: 'NewProduct',
            refId: data.sku.toUpperCase(),
            note: 'Stok awal saat pembuatan produk',
            actorId: req.user!.id,
          },
          tx,
        );
      }

      await writeAudit(
        {
          userId: req.user!.id,
          userName: req.user!.name,
          action: 'PRODUCT_CREATED',
          entity: 'Product',
          entityId: newId,
          after: data,
        },
        tx,
      );

      return newId;
    });

    res.status(201).json({ id: productId });
  }),
);

app.patch(
  '/api/products/:id',
  requireAuth,
  requirePermission('product:write'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const existing = await db.queryOne<{
      id: number;
      sku: string;
      barcode: string | null;
      name: string;
      category_code: string;
      scope: string;
      buy_price: number;
      sell_price: number;
      min_stock: number;
      image_url: string | null;
      active: number;
    }>(`SELECT * FROM products WHERE id = $1 AND deleted_at IS NULL`, [id]);

    if (!existing) throw new DomainError('NOT_FOUND', 'Produk tidak ditemukan.');

    const data = productInputSchema.partial().parse(req.body);
    const priceChanged =
      (data.buyPrice !== undefined && data.buyPrice !== existing.buy_price) ||
      (data.sellPrice !== undefined && data.sellPrice !== existing.sell_price);

    if (priceChanged && !can(req.user!.role, 'product:price:update')) {
      throw new DomainError(
        'FORBIDDEN',
        'Hanya Owner atau Admin yang dapat mengubah harga beli/jual produk.',
      );
    }

    let nextScope = existing.scope;
    const nextCat = data.categoryCode ?? existing.category_code;
    if (data.categoryCode) {
      const cat = await db.queryOne<{ scope: string }>(
        `SELECT scope FROM product_categories WHERE code = $1`,
        [data.categoryCode],
      );
      if (!cat) throw new DomainError('VALIDATION', 'Kategori produk tidak valid.');
      nextScope = cat.scope;
    }

    if (data.sku && data.sku.toUpperCase() !== existing.sku) {
      const dup = await db.queryOne<{ id: number }>(
        `SELECT id FROM products WHERE LOWER(sku) = LOWER($1) AND id != $2`,
        [data.sku, id],
      );
      if (dup) throw new DomainError('DUPLICATE_SKU', `SKU ${data.sku} sudah digunakan produk lain.`);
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
          data.barcode !== undefined ? data.barcode || null : existing.barcode,
          data.name ?? existing.name,
          nextCat,
          nextScope,
          nextBuy,
          nextSell,
          data.minStock ?? existing.min_stock,
          data.imageUrl !== undefined ? data.imageUrl || null : existing.image_url,
          data.active !== undefined ? (data.active ? 1 : 0) : existing.active,
          id,
        ],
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
            req.user!.id,
            req.user!.name,
            new Date().toISOString(),
          ],
        );
      }

      await writeAudit(
        {
          userId: req.user!.id,
          userName: req.user!.name,
          action: 'PRODUCT_UPDATED',
          entity: 'Product',
          entityId: id,
          before: existing,
          after: data,
        },
        tx,
      );
    });

    res.json({ ok: true });
  }),
);

app.delete(
  '/api/products/:id',
  requireAuth,
  requirePermission('product:write'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const existing = await db.queryOne<{ id: number; sku: string; name: string }>(
      `SELECT id, sku, name FROM products WHERE id = $1 AND deleted_at IS NULL`,
      [id],
    );
    if (!existing) throw new DomainError('NOT_FOUND', 'Produk tidak ditemukan.');

    await db.execute(`UPDATE products SET deleted_at = $1, active = 0 WHERE id = $2`, [
      new Date().toISOString(),
      id,
    ]);
    await writeAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'PRODUCT_ARCHIVED',
      entity: 'Product',
      entityId: id,
      before: existing,
    });
    res.json({ ok: true });
  }),
);

app.get(
  '/api/products/:id/price-history',
  requireAuth,
  requirePermission('product:read'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const rows = await db.query(
      `SELECT id, old_buy_price, new_buy_price, old_sell_price, new_sell_price, changed_by_name, created_at FROM price_history WHERE product_id = $1 ORDER BY created_at DESC LIMIT 30`,
      [id],
    );
    res.json({ history: rows });
  }),
);

app.post(
  '/api/products/import-csv',
  requireAuth,
  requirePermission('product:write'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      csvText: z.string().min(1),
    });
    const { csvText } = schema.parse(req.body);
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length < 2) {
      throw new DomainError('VALIDATION', 'CSV minimal harus memiliki header dan 1 baris data.');
    }

    const catRows = await db.query<{ code: string; scope: string }>(
      `SELECT code, scope FROM product_categories`,
    );
    const categories = new Map(catRows.map((c) => [c.code.toUpperCase(), c.scope]));

    const errors: { line: number; message: string }[] = [];
    let created = 0;

    await withTransaction(async (tx) => {
      for (let i = 1; i < lines.length; i += 1) {
        const cols = lines[i].split(',').map((c) => c.trim());
        const [sku, name, categoryCode, buyRaw, sellRaw, minRaw, stockRaw, barcode] = cols;
        if (!sku || !name || !categoryCode) {
          errors.push({ line: i + 1, message: 'SKU, Nama, dan Kategori wajib diisi.' });
          continue;
        }
        const scope = categories.get(categoryCode.toUpperCase());
        if (!scope) {
          errors.push({
            line: i + 1,
            message: `Kategori "${categoryCode}" tidak dikenal (MTB/LIPAT/ROAD/SPAREPART/AKSESORIS).`,
          });
          continue;
        }
        const buyPrice = Number.parseInt(buyRaw || '0', 10);
        const sellPrice = Number.parseInt(sellRaw || '0', 10);
        const minStock = Number.parseInt(minRaw || '3', 10);
        const initialStock = Number.parseInt(stockRaw || '0', 10);
        if (Number.isNaN(buyPrice) || Number.isNaN(sellPrice) || buyPrice < 0 || sellPrice < 0) {
          errors.push({ line: i + 1, message: 'Harga beli/jual tidak valid.' });
          continue;
        }
        const dup = await tx.queryOne<{ id: number }>(
          `SELECT id FROM products WHERE LOWER(sku) = LOWER($1)`,
          [sku],
        );
        if (dup) {
          errors.push({ line: i + 1, message: `SKU ${sku} sudah terdaftar.` });
          continue;
        }

        const ins = await tx.queryOne<{ id: number }>(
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
            new Date().toISOString(),
          ],
        );

        if (!Number.isNaN(initialStock) && initialStock > 0) {
          await postStockMovement(
            {
              productId: ins!.id,
              qty: initialStock,
              type: 'OPNAME',
              refType: 'CsvImport',
              refId: sku.toUpperCase(),
              note: 'Import CSV produk',
              actorId: req.user!.id,
            },
            tx,
          );
        }
        created += 1;
      }

      await writeAudit(
        {
          userId: req.user!.id,
          userName: req.user!.name,
          action: 'PRODUCTS_IMPORTED_CSV',
          entity: 'Product',
          entityId: 'CSV',
          after: { created, errorCount: errors.length },
        },
        tx,
      );
    });

    res.json({ created, errors });
  }),
);

// ================= STOCK & OPNAME =================
app.get(
  '/api/stock/summary',
  requireAuth,
  requirePermission('stock:read'),
  asyncHandler(async (_req, res) => {
    const rows = await db.query<{
      id: number;
      sku: string;
      barcode: string | null;
      name: string;
      category_code: string;
      category_name: string;
      on_hand: number;
      min_stock: number;
      buy_price: number;
      sell_price: number;
      image_url: string | null;
    }>(`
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
      status: stockStatus(r.on_hand, r.min_stock),
    }));

    res.json({
      summary: {
        totalSku: items.length,
        lowStockCount: items.filter((i) => i.status === 'MENIPIS').length,
        outOfStockCount: items.filter((i) => i.status === 'HABIS').length,
      },
      items,
    });
  }),
);

app.get(
  '/api/stock/movements',
  requireAuth,
  requirePermission('stock:read'),
  asyncHandler(async (req, res) => {
    const productId = req.query.productId ? Number(req.query.productId) : null;
    const rows = productId
      ? await db.query(
          `
            SELECT sm.*, p.name AS product_name, p.sku, u.name AS actor_name
            FROM stock_movements sm
            JOIN products p ON p.id = sm.product_id
            LEFT JOIN users u ON u.id = sm.created_by
            WHERE sm.product_id = $1
            ORDER BY sm.created_at DESC LIMIT 80
          `,
          [productId],
        )
      : await db.query(`
          SELECT sm.*, p.name AS product_name, p.sku, u.name AS actor_name
          FROM stock_movements sm
          JOIN products p ON p.id = sm.product_id
          LEFT JOIN users u ON u.id = sm.created_by
          ORDER BY sm.created_at DESC LIMIT 80
        `);
    res.json({ movements: rows });
  }),
);

app.post(
  '/api/stock/movements',
  requireAuth,
  requirePermission('stock:adjust'),
  asyncHandler(async (req, res) => {
    const data = stockMovementInputSchema.parse(req.body);
    const out = await withTransaction(async (tx) => {
      const movementOut = await postStockMovement(
        {
          productId: data.productId,
          qty: data.qty,
          type: data.type,
          refType: 'ManualStock',
          refId: data.type,
          note: data.note,
          actorId: req.user!.id,
        },
        tx,
      );
      await writeAudit(
        {
          userId: req.user!.id,
          userName: req.user!.name,
          action: 'STOCK_MOVEMENT_POSTED',
          entity: 'Product',
          entityId: data.productId,
          after: { ...data, newOnHand: movementOut.onHand },
        },
        tx,
      );
      return movementOut;
    });
    res.status(201).json(out);
  }),
);

app.get(
  '/api/opname',
  requireAuth,
  requirePermission('stock:read'),
  asyncHandler(async (_req, res) => {
    const [opnames, products] = await Promise.all([
      db.query<{
        id: number;
        code: string;
        status: 'DRAFT' | 'FINAL';
        note: string | null;
        created_by_name: string;
        finalized_at: string | null;
        created_at: string;
      }>(`SELECT * FROM stock_opnames ORDER BY created_at DESC LIMIT 20`),
      db.query<{
        id: number;
        sku: string;
        name: string;
        category_code: string;
        category_name: string;
        on_hand: number;
      }>(`
        SELECT p.id, p.sku, p.name, p.category_code, pc.name AS category_name, p.on_hand
        FROM products p
        JOIN product_categories pc ON pc.code = p.category_code
        WHERE p.deleted_at IS NULL AND p.active = 1
        ORDER BY p.name ASC
      `),
    ]);

    const activeDraft = opnames.find((o) => o.status === 'DRAFT') ?? opnames[0] ?? null;

    let linesByProduct = new Map<
      number,
      { physical_qty: number; system_qty: number; diff_qty: number; note: string | null }
    >();
    if (activeDraft) {
      const lines = await db.query<{
        product_id: number;
        system_qty: number;
        physical_qty: number;
        diff_qty: number;
        note: string | null;
      }>(
        `SELECT product_id, system_qty, physical_qty, diff_qty, note FROM stock_opname_lines WHERE opname_id = $1`,
        [activeDraft.id],
      );
      linesByProduct = new Map(lines.map((l) => [l.product_id, l]));
    }

    res.json({
      opnames,
      activeOpname: activeDraft,
      rows: products.map((p) => {
        const saved = linesByProduct.get(p.id);
        const sysQty = activeDraft?.status === 'FINAL' && saved ? saved.system_qty : p.on_hand;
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
          note: saved?.note ?? '',
        };
      }),
    });
  }),
);

app.post(
  '/api/opname',
  requireAuth,
  requirePermission('stock:opname'),
  asyncHandler(async (req, res) => {
    const schema = z.object({ note: z.string().max(250).optional() });
    const data = schema.parse(req.body ?? {});
    const code = `OPN-${dateKeyWIB().replace(/-/g, '')}-${Math.floor(100 + Math.random() * 900)}`;
    const ins = await db.queryOne<{ id: number }>(
      `INSERT INTO stock_opnames (code, status, note, created_by, created_by_name, created_at) VALUES ($1, 'DRAFT', $2, $3, $4, $5) RETURNING id`,
      [code, data.note ?? 'Sesi opname stok baru', req.user!.id, req.user!.name, new Date().toISOString()],
    );
    res.status(201).json({ id: ins!.id, code });
  }),
);

app.put(
  '/api/opname/:id',
  requireAuth,
  requirePermission('stock:opname'),
  asyncHandler(async (req, res) => {
    const opnameId = parseId(req.params.id);
    const schema = z.object({ lines: z.array(opnameLineInputSchema).min(1) });
    const data = schema.parse(req.body);
    await saveOpnameLines(opnameId, data.lines, req.user!);
    res.json({ ok: true });
  }),
);

app.post(
  '/api/opname/:id/finalize',
  requireAuth,
  requirePermission('stock:opname'),
  asyncHandler(async (req, res) => {
    const opnameId = parseId(req.params.id);
    const schema = z.object({ lines: z.array(opnameLineInputSchema).optional() });
    const data = schema.parse(req.body ?? {});
    if (data.lines && data.lines.length > 0) {
      await saveOpnameLines(opnameId, data.lines, req.user!);
    }
    const result = await finalizeOpname(opnameId, req.user!);
    res.json(result);
  }),
);

// ================= SUPPLIERS & PURCHASE ORDERS =================
app.get(
  '/api/suppliers',
  requireAuth,
  requirePermission('supplier:read'),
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
  }),
);

app.post(
  '/api/suppliers',
  requireAuth,
  requirePermission('supplier:write'),
  asyncHandler(async (req, res) => {
    const data = supplierInputSchema.parse(req.body);
    const ins = await db.queryOne<{ id: number }>(
      `INSERT INTO suppliers (name, category_desc, pic_name, phone, term_days, active, created_at) VALUES ($1, $2, $3, $4, $5, 1, $6) RETURNING id`,
      [data.name, data.categoryDesc ?? '', data.picName, data.phone, data.termDays, new Date().toISOString()],
    );
    const id = ins!.id;
    await writeAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'SUPPLIER_CREATED',
      entity: 'Supplier',
      entityId: id,
      after: data,
    });
    res.status(201).json({ id });
  }),
);

app.patch(
  '/api/suppliers/:id',
  requireAuth,
  requirePermission('supplier:write'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const existing = await db.queryOne<{
      id: number;
      name: string;
      category_desc: string;
      pic_name: string;
      phone: string;
      term_days: number;
      active: number;
    }>(`SELECT * FROM suppliers WHERE id = $1`, [id]);
    if (!existing) throw new DomainError('NOT_FOUND', 'Supplier tidak ditemukan.');
    const data = supplierInputSchema.partial().parse(req.body);
    await db.execute(
      `UPDATE suppliers SET name = $1, category_desc = $2, pic_name = $3, phone = $4, term_days = $5, active = $6 WHERE id = $7`,
      [
        data.name ?? existing.name,
        data.categoryDesc ?? existing.category_desc,
        data.picName ?? existing.pic_name,
        data.phone ?? existing.phone,
        data.termDays ?? existing.term_days,
        data.active !== undefined ? (data.active ? 1 : 0) : existing.active,
        id,
      ],
    );
    res.json({ ok: true });
  }),
);

app.get(
  '/api/purchase-orders',
  requireAuth,
  requirePermission('supplier:read'),
  asyncHandler(async (_req, res) => {
    const [pos, allLines, payables] = await Promise.all([
      db.query<{
        id: number;
        po_number: string;
        supplier_id: number;
        supplier_name: string;
        term_days: number;
        status: string;
        total_amount: number;
        note: string | null;
        created_at: string;
      }>(`
        SELECT po.*, s.name AS supplier_name, s.term_days
        FROM purchase_orders po
        JOIN suppliers s ON s.id = po.supplier_id
        ORDER BY po.created_at DESC
      `),
      db.query<{
        id: number;
        po_id: number;
        product_id: number;
        qty_ordered: number;
        qty_received: number;
        buy_price: number;
        product_name: string;
        sku: string;
      }>(`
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
      `),
    ]);

    const linesByPo = new Map<number, typeof allLines>();
    for (const l of allLines) {
      const arr = linesByPo.get(l.po_id) ?? [];
      arr.push(l);
      linesByPo.set(l.po_id, arr);
    }

    res.json({
      purchaseOrders: pos.map((po) => ({
        ...po,
        lines: linesByPo.get(po.id) ?? [],
      })),
      payables,
    });
  }),
);

app.post(
  '/api/purchase-orders',
  requireAuth,
  requirePermission('po:manage'),
  asyncHandler(async (req, res) => {
    const data = purchaseOrderInputSchema.parse(req.body);
    const sup = await db.queryOne<{ id: number; name: string }>(
      `SELECT id, name FROM suppliers WHERE id = $1 AND active = 1`,
      [data.supplierId],
    );
    if (!sup) throw new DomainError('NOT_FOUND', 'Supplier tidak ditemukan.');

    const totalAmount = data.lines.reduce((s, l) => s + l.qtyOrdered * l.buyPrice, 0);
    const wibYear = new Date(Date.now() + 7 * 3600_000).getUTCFullYear();
    const countRow = (await db.queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM purchase_orders`,
    )) ?? { cnt: 0 };
    const poNumber = `PO-${wibYear}-${101 + countRow.cnt}`;

    const out = await withTransaction(async (tx) => {
      const ins = await tx.queryOne<{ id: number }>(
        `INSERT INTO purchase_orders (po_number, supplier_id, status, total_amount, note, created_by, created_at) VALUES ($1, $2, 'ORDERED', $3, $4, $5, $6) RETURNING id`,
        [poNumber, data.supplierId, totalAmount, data.note ?? null, req.user!.id, new Date().toISOString()],
      );
      const poId = ins!.id;
      for (const l of data.lines) {
        await tx.execute(
          `INSERT INTO purchase_order_lines (po_id, product_id, qty_ordered, qty_received, buy_price) VALUES ($1, $2, $3, 0, $4)`,
          [poId, l.productId, l.qtyOrdered, l.buyPrice],
        );
      }
      await writeAudit(
        {
          userId: req.user!.id,
          userName: req.user!.name,
          action: 'PO_CREATED',
          entity: 'PurchaseOrder',
          entityId: poNumber,
          after: { supplierName: sup.name, totalAmount },
        },
        tx,
      );
      return { id: poId, poNumber };
    });

    res.status(201).json(out);
  }),
);

app.post(
  '/api/purchase-orders/:id/receive',
  requireAuth,
  requirePermission('po:manage'),
  asyncHandler(async (req, res) => {
    const poId = parseId(req.params.id);
    const data = receivePoInputSchema.parse(req.body);
    await receivePurchaseOrder(poId, data, req.user!);
    res.json({ ok: true });
  }),
);

// ================= CUSTOMERS & RECEIVABLES =================
app.get(
  '/api/customer-categories',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const categories = await db.query(`SELECT * FROM customer_categories ORDER BY code ASC`);
    res.json({ categories });
  }),
);

app.get(
  '/api/customers',
  requireAuth,
  requirePermission('customer:read'),
  asyncHandler(async (req, res) => {
    await syncOverdueReceivables();
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';

    const [rows, receivables, categories] = await Promise.all([
      db.query<{
        id: number;
        name: string;
        phone: string;
        code: string | null;
        category_code: string;
        category_name: string;
        base_discount_bps: number;
        discount_scope: string;
        credit_term_days: number;
        credit_limit: number;
        credit_limit_override: number | null;
        lifetime_spend_12m: number;
        tx_count_12m: number;
        open_receivable: number;
        created_at: string;
      }>(`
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
      db.query(`SELECT * FROM customer_categories ORDER BY base_discount_bps ASC`),
    ]);

    const filtered = rows
      .filter((c) => (!category || category === 'SEMUA' ? true : c.category_code === category))
      .filter((c) => {
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          (c.code && c.code.toLowerCase().includes(q))
        );
      });

    res.json({
      customers: filtered,
      receivables,
      categories,
      summary: {
        totalCustomers: rows.length,
        memberAndLoyalty: rows.filter((c) =>
          ['MEMBER', 'SILVER', 'GOLD', 'PLATINUM'].includes(c.category_code),
        ).length,
        b2bCount: rows.filter((c) =>
          ['BENGKEL', 'RESELLER', 'INSTANSI', 'KOMUNITAS'].includes(c.category_code),
        ).length,
        totalOpenReceivable: rows.reduce((s, c) => s + c.open_receivable, 0),
      },
    });
  }),
);

app.post(
  '/api/customers',
  requireAuth,
  requirePermission('customer:write'),
  asyncHandler(async (req, res) => {
    const data = customerInputSchema.parse(req.body);
    const cat = await db.queryOne(`SELECT code FROM customer_categories WHERE code = $1`, [
      data.categoryCode,
    ]);
    if (!cat) throw new DomainError('VALIDATION', 'Kategori pelanggan tidak valid.');

    const dupPhone = await db.queryOne(`SELECT id FROM customers WHERE phone = $1`, [data.phone]);
    if (dupPhone) {
      throw new DomainError('CONFLICT', 'Nomor telepon sudah terdaftar untuk pelanggan lain.');
    }

    const ins = await db.queryOne<{ id: number }>(
      `INSERT INTO customers (name, phone, code, category_code, credit_limit_override, active, created_at) VALUES ($1, $2, $3, $4, $5, 1, $6) RETURNING id`,
      [
        data.name,
        data.phone,
        data.code ?? null,
        data.categoryCode,
        data.creditLimitOverride ?? null,
        new Date().toISOString(),
      ],
    );

    const id = ins!.id;
    await writeAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'CUSTOMER_CREATED',
      entity: 'Customer',
      entityId: id,
      after: data,
    });
    res.status(201).json({ id });
  }),
);

app.patch(
  '/api/customers/:id',
  requireAuth,
  requirePermission('customer:write'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const existing = await db.queryOne<{
      id: number;
      name: string;
      phone: string;
      code: string | null;
      category_code: string;
      credit_limit_override: number | null;
    }>(`SELECT * FROM customers WHERE id = $1`, [id]);
    if (!existing) throw new DomainError('NOT_FOUND', 'Pelanggan tidak ditemukan.');

    const data = customerInputSchema.partial().parse(req.body);
    await db.execute(
      `UPDATE customers SET name = $1, phone = $2, code = $3, category_code = $4, credit_limit_override = $5 WHERE id = $6`,
      [
        data.name ?? existing.name,
        data.phone ?? existing.phone,
        data.code !== undefined ? data.code : existing.code,
        data.categoryCode ?? existing.category_code,
        data.creditLimitOverride !== undefined
          ? data.creditLimitOverride
          : existing.credit_limit_override,
        id,
      ],
    );
    await writeAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'CUSTOMER_UPDATED',
      entity: 'Customer',
      entityId: id,
      before: existing,
      after: data,
    });
    res.json({ ok: true });
  }),
);

app.post(
  '/api/customers/evaluate-tiers',
  requireAuth,
  requirePermission('customer:write'),
  asyncHandler(async (req, res) => {
    const out = await runTierEvaluation(req.user!);
    res.json(out);
  }),
);

app.get(
  '/api/customers/:id/history',
  requireAuth,
  requirePermission('customer:read'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const [sales, receivables] = await Promise.all([
      db.query(
        `SELECT id, invoice_no, total, paid_amount, status, created_at FROM sales WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 20`,
        [id],
      ),
      db.query(`SELECT * FROM receivables WHERE customer_id = $1 ORDER BY due_date ASC`, [id]),
    ]);
    res.json({ sales, receivables });
  }),
);

// ================= POS, SHIFTS & SALES =================
app.get(
  '/api/pos/shift',
  requireAuth,
  asyncHandler(async (req, res) => {
    const shift = await getActiveShift(req.user!.id);
    res.json({ shift: shift ?? null });
  }),
);

app.post(
  '/api/pos/shift/open',
  requireAuth,
  requirePermission('shift:manage'),
  asyncHandler(async (req, res) => {
    const schema = z.object({ openingCash: z.number().int().min(0) });
    const { openingCash } = schema.parse(req.body);
    const shift = await openShift(req.user!, openingCash);
    res.status(201).json({ shift });
  }),
);

app.post(
  '/api/pos/shift/close',
  requireAuth,
  requirePermission('shift:manage'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      shiftId: z.number().int().positive(),
      closingCash: z.number().int().min(0),
    });
    const { shiftId, closingCash } = schema.parse(req.body);
    const result = await closeShift(shiftId, closingCash, req.user!);
    res.json(result);
  }),
);

app.get(
  '/api/pos/held',
  requireAuth,
  requirePermission('sale:read'),
  asyncHandler(async (_req, res) => {
    const rows = await db.query<{
      id: number;
      ref_code: string;
      cashier_id: number;
      cashier_name: string;
      customer_id: number | null;
      customer_name: string;
      manual_discount: number;
      items_json: string;
      created_at: string;
    }>(`SELECT * FROM held_carts ORDER BY created_at DESC`);
    res.json({
      heldCarts: rows.map((r) => ({
        ...r,
        items: JSON.parse(r.items_json),
      })),
    });
  }),
);

app.post(
  '/api/pos/held',
  requireAuth,
  requirePermission('sale:create'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      customerId: z.number().int().positive().nullable().optional(),
      customerName: z.string().max(120).optional(),
      manualDiscount: z.number().int().min(0).default(0),
      items: z
        .array(
          z.object({ productId: z.number().int().positive(), qty: z.number().int().positive() }),
        )
        .min(1),
    });
    const data = schema.parse(req.body);
    const wibYear = new Date(Date.now() + 7 * 3600_000).getUTCFullYear();
    const refCode = `HLD-${wibYear}-${Math.floor(100 + Math.random() * 900)}`;
    const ins = await db.queryOne<{ id: number }>(
      `
        INSERT INTO held_carts (ref_code, cashier_id, cashier_name, customer_id, customer_name, manual_discount, items_json, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING id
      `,
      [
        refCode,
        req.user!.id,
        req.user!.name,
        data.customerId ?? null,
        data.customerName || 'Umum (Walk-in)',
        data.manualDiscount,
        JSON.stringify(data.items),
        new Date().toISOString(),
      ],
    );
    res.status(201).json({ id: ins!.id, refCode });
  }),
);

app.delete(
  '/api/pos/held/:id',
  requireAuth,
  requirePermission('sale:create'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    await db.execute(`DELETE FROM held_carts WHERE id = $1`, [id]);
    res.json({ ok: true });
  }),
);

app.post(
  '/api/pos/sales',
  requireAuth,
  requirePermission('sale:create'),
  asyncHandler(async (req, res) => {
    const data = createSaleInputSchema.parse(req.body);
    const result = await createSale(data, req.user!);
    res.status(201).json(result);
  }),
);

app.get(
  '/api/sales',
  requireAuth,
  requirePermission('sale:read'),
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';

    const [sales, held] = await Promise.all([
      db.query<{
        id: number;
        invoice_no: string;
        cashier_name: string;
        customer_name: string;
        customer_category_code: string;
        subtotal: number;
        discount_total: number;
        manual_discount: number;
        ppn: number;
        total: number;
        paid_amount: number;
        change_due: number;
        status: string;
        void_reason: string | null;
        payment_methods: string | null;
        created_at: string;
      }>(`
        SELECT s.*,
          (SELECT STRING_AGG(sp.method, ' + ') FROM sale_payments sp WHERE sp.sale_id = s.id) AS payment_methods
        FROM sales s
        ORDER BY s.created_at DESC
        LIMIT 150
      `),
      db.query<{
        id: number;
        ref_code: string;
        cashier_name: string;
        customer_name: string;
        items_json: string;
        created_at: string;
      }>(
        `SELECT id, ref_code, cashier_name, customer_name, items_json, created_at FROM held_carts ORDER BY created_at DESC`,
      ),
    ]);

    const filteredSales = sales.filter((s) => {
      if (status && status !== 'SEMUA' && s.status !== status) return false;
      if (!q) return true;
      return (
        s.invoice_no.toLowerCase().includes(q) ||
        s.customer_name.toLowerCase().includes(q) ||
        s.cashier_name.toLowerCase().includes(q)
      );
    });

    res.json({
      sales: filteredSales,
      heldCarts: held.map((h) => ({ ...h, items: JSON.parse(h.items_json) })),
    });
  }),
);

app.get(
  '/api/sales/export.xlsx',
  requireAuth,
  requirePermission('report:export'),
  asyncHandler(async (req, res) => {
    const start = typeof req.query.start === 'string' ? req.query.start : undefined;
    const end = typeof req.query.end === 'string' ? req.query.end : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const buf = await buildSalesWorkbookBuffer({ start, end, status });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="laporan-penjualan-sumber-bahagia.xlsx"`,
    );
    res.send(buf);
  }),
);

app.get(
  '/api/sales/:id',
  requireAuth,
  requirePermission('sale:read'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const sale = await db.queryOne(`SELECT * FROM sales WHERE id = $1`, [id]);
    if (!sale) throw new DomainError('NOT_FOUND', 'Transaksi tidak ditemukan.');
    const [lines, payments, returns, store] = await Promise.all([
      db.query(`SELECT * FROM sale_lines WHERE sale_id = $1`, [id]),
      db.query(`SELECT * FROM sale_payments WHERE sale_id = $1`, [id]),
      db.query(
        `SELECT sr.*, p.name AS product_name FROM sale_returns sr JOIN products p ON p.id = sr.product_id WHERE sr.sale_id = $1`,
        [id],
      ),
      getStoreSettings(),
    ]);
    res.json({ sale, lines, payments, returns, store });
  }),
);

app.post(
  '/api/sales/:id/void',
  requireAuth,
  requirePermission('sale:read'),
  asyncHandler(async (req, res) => {
    const saleId = parseId(req.params.id);
    const schema = z.object({
      reason: z.string().trim().min(3, 'Alasan pembatalan wajib diisi').max(250),
      supervisorPin: z.string().trim().optional(),
    });
    const { reason, supervisorPin } = schema.parse(req.body);

    let supervisor = can(req.user!.role, 'sale:void') ? req.user! : null;
    if (!supervisor) {
      if (!supervisorPin) {
        throw new DomainError(
          'FORBIDDEN',
          'Diperlukan PIN Supervisor (Owner/Admin) untuk membatalkan transaksi.',
        );
      }
      supervisor = await verifySupervisorPin(supervisorPin, req.user!.id);
      if (!supervisor) throw new DomainError('FORBIDDEN', 'PIN Supervisor tidak valid.');
    }

    await voidSale(saleId, reason, supervisor);
    res.json({ ok: true });
  }),
);

app.post(
  '/api/sales/:id/return',
  requireAuth,
  requirePermission('sale:read'),
  asyncHandler(async (req, res) => {
    const saleId = parseId(req.params.id);
    const schema = z.object({
      lines: z
        .array(z.object({ lineId: z.number().int().positive(), qty: z.number().int().min(0) }))
        .min(1),
      reason: z.string().trim().min(3, 'Alasan retur wajib diisi').max(250),
      refundMethod: z.enum(['TUNAI', 'TRANSFER', 'QRIS']),
      restock: z.boolean().default(true),
      supervisorPin: z.string().trim().optional(),
    });
    const data = schema.parse(req.body);

    let supervisor = can(req.user!.role, 'sale:return') ? req.user! : null;
    if (!supervisor) {
      if (!data.supervisorPin) {
        throw new DomainError(
          'FORBIDDEN',
          'Diperlukan PIN Supervisor (Owner/Admin) untuk memproses retur.',
        );
      }
      supervisor = await verifySupervisorPin(data.supervisorPin, req.user!.id);
      if (!supervisor) throw new DomainError('FORBIDDEN', 'PIN Supervisor tidak valid.');
    }

    const out = await returnSaleItems(saleId, data, supervisor);
    res.json(out);
  }),
);

// ================= FINANCE =================
app.get(
  '/api/finance/overview',
  requireAuth,
  requirePermission('finance:read'),
  asyncHandler(async (_req, res) => {
    res.json(await getFinanceOverview());
  }),
);

app.get(
  '/api/finance/entries',
  requireAuth,
  requirePermission('finance:read'),
  asyncHandler(async (req, res) => {
    const type = typeof req.query.type === 'string' ? req.query.type : '';
    const account = typeof req.query.account === 'string' ? req.query.account : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    const rows = await db.query<{
      id: number;
      entry_date: string;
      type: 'PEMASUKAN' | 'PENGELUARAN';
      category: string;
      account: 'KAS' | 'BANK' | 'QRIS';
      amount: number;
      description: string;
      ref_type: string | null;
      ref_id: string | null;
      actor_name: string | null;
      is_reversed: number;
      created_at: string;
    }>(`
      SELECT fe.*, u.name AS actor_name,
        CASE WHEN EXISTS(SELECT 1 FROM finance_entries rev WHERE rev.ref_type = 'FinanceCorrection' AND rev.ref_id = CAST(fe.id AS TEXT)) THEN 1 ELSE 0 END AS is_reversed
      FROM finance_entries fe
      LEFT JOIN users u ON u.id = fe.created_by
      ORDER BY fe.entry_date DESC, fe.id DESC
      LIMIT 200
    `);

    const filtered = rows.filter((r) => {
      if (type && type !== 'SEMUA' && r.type !== type) return false;
      if (account && account !== 'SEMUA' && r.account !== account) return false;
      if (!q) return true;
      return r.description.toLowerCase().includes(q) || r.category.toLowerCase().includes(q);
    });

    res.json({ entries: filtered });
  }),
);

app.post(
  '/api/finance/entries',
  requireAuth,
  requirePermission('finance:write'),
  asyncHandler(async (req, res) => {
    const data = financeEntryInputSchema.parse(req.body);
    const id = await postFinanceEntry({
      ...data,
      actorId: req.user!.id,
      actorName: req.user!.name,
    });
    res.status(201).json({ id });
  }),
);

app.post(
  '/api/finance/entries/:id/reverse',
  requireAuth,
  requirePermission('finance:write'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const schema = z.object({ reason: z.string().trim().min(2).max(200) });
    const { reason } = schema.parse(req.body);
    const newId = await reverseFinanceEntry(id, reason, req.user!);
    res.status(201).json({ id: newId });
  }),
);

app.post(
  '/api/finance/settlements',
  requireAuth,
  requirePermission('finance:write'),
  asyncHandler(async (req, res) => {
    const data = settlementInputSchema.parse(req.body);
    await settleDebt(data, req.user!);
    res.json({ ok: true });
  }),
);

// ================= REPORTS =================
app.get(
  '/api/reports/sales',
  requireAuth,
  requirePermission('report:read'),
  asyncHandler(async (req, res) => {
    const start = typeof req.query.start === 'string' ? req.query.start : undefined;
    const end = typeof req.query.end === 'string' ? req.query.end : undefined;
    res.json(await getSalesReport({ start, end }));
  }),
);

// ================= NOTIFICATIONS =================
app.get(
  '/api/notifications',
  requireAuth,
  requirePermission('notification:read'),
  asyncHandler(async (_req, res) => {
    await syncOverdueReceivables();
    const notifications = await db.query(
      `SELECT * FROM notifications ORDER BY created_at DESC LIMIT 80`,
    );
    res.json({ notifications });
  }),
);

app.post(
  '/api/notifications/:id/read',
  requireAuth,
  requirePermission('notification:read'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    await db.execute(
      `UPDATE notifications SET read_at = COALESCE(read_at, $1) WHERE id = $2`,
      [new Date().toISOString(), id],
    );
    res.json({ ok: true });
  }),
);

app.post(
  '/api/notifications/read-all',
  requireAuth,
  requirePermission('notification:read'),
  asyncHandler(async (_req, res) => {
    await db.execute(`UPDATE notifications SET read_at = $1 WHERE read_at IS NULL`, [
      new Date().toISOString(),
    ]);
    res.json({ ok: true });
  }),
);

// ================= SETTINGS, PRICING RULES, STAFF & AUDIT =================
app.get(
  '/api/settings',
  requireAuth,
  requirePermission('settings:read'),
  asyncHandler(async (_req, res) => {
    const [settings, pricingRules] = await Promise.all([getStoreSettings(), loadPricingRules()]);
    res.json({ settings, pricingRules });
  }),
);

app.put(
  '/api/settings',
  requireAuth,
  requirePermission('settings:write'),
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
        new Date().toISOString(),
      ],
    );
    await writeAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'SETTINGS_UPDATED',
      entity: 'Settings',
      entityId: 1,
      before,
      after: data,
    });
    res.json({ settings: await getStoreSettings() });
  }),
);

app.put(
  '/api/settings/pricing',
  requireAuth,
  requirePermission('settings:write'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      customerCategories: z.array(
        z.object({
          code: z.string(),
          baseDiscountBps: z.number().int().min(0).max(5000),
          scope: z.enum(['ALL', 'UNIT', 'SPAREPART', 'SPAREPART_AKSESORIS']),
          creditTermDays: z.number().int().min(0).max(180),
          creditLimit: z.number().int().min(0),
        }),
      ),
      batchTiers: z
        .array(
          z.object({
            id: z.number().int().positive().optional(),
            name: z.string().trim().min(2).max(80),
            scope: z.enum(['UNIT', 'SPAREPART_AKSESORIS']),
            minQty: z.number().int().min(2),
            bps: z.number().int().min(0).max(5000),
            appliesToCategoryCodes: z.array(z.string()).nullable(),
          }),
        )
        .optional(),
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
          [c.baseDiscountBps, c.scope, c.creditTermDays, c.creditLimit, c.code],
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
              t.appliesToCategoryCodes ? JSON.stringify(t.appliesToCategoryCodes) : null,
            ],
          );
        }
      }

      await writeAudit(
        {
          userId: req.user!.id,
          userName: req.user!.name,
          action: 'PRICING_RULES_UPDATED',
          entity: 'PricingRules',
          entityId: 'RULES',
          after: data,
        },
        tx,
      );
    });

    res.json({ pricingRules: await loadPricingRules() });
  }),
);

app.get(
  '/api/staff',
  requireAuth,
  requirePermission('settings:read'),
  asyncHandler(async (_req, res) => {
    const staff = await db.query(
      `SELECT id, name, email, role, avatar_url, active, created_at FROM users ORDER BY id ASC`,
    );
    res.json({ staff });
  }),
);

app.post(
  '/api/staff',
  requireAuth,
  requirePermission('staff:manage'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(100),
      email: z.string().email(),
      role: z.enum(['OWNER', 'ADMIN', 'KASIR', 'GUDANG', 'KEUANGAN']),
      password: z.string().min(6).max(100),
      supervisorPin: z.string().regex(/^\d{6,8}$/).optional(),
    });
    const data = schema.parse(req.body);
    const dup = await db.queryOne(`SELECT id FROM users WHERE LOWER(email) = LOWER($1)`, [
      data.email,
    ]);
    if (dup) throw new DomainError('CONFLICT', 'Email staf sudah terdaftar.');

    const ins = await db.queryOne<{ id: number }>(
      `INSERT INTO users (name, email, role, password_hash, supervisor_pin_hash, active, created_at) VALUES ($1, $2, $3, $4, $5, 1, $6) RETURNING id`,
      [
        data.name,
        data.email.toLowerCase(),
        data.role,
        hashSecret(data.password),
        data.supervisorPin ? hashSecret(data.supervisorPin) : null,
        new Date().toISOString(),
      ],
    );

    const newId = ins!.id;
    await writeAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'STAFF_CREATED',
      entity: 'User',
      entityId: newId,
      after: { name: data.name, email: data.email, role: data.role },
    });
    res.status(201).json({ id: newId });
  }),
);

app.patch(
  '/api/staff/:id',
  requireAuth,
  requirePermission('staff:manage'),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const existing = await db.queryOne<{
      id: number;
      name: string;
      email: string;
      role: Role;
      active: number;
    }>(`SELECT id, name, email, role, active FROM users WHERE id = $1`, [id]);
    if (!existing) throw new DomainError('NOT_FOUND', 'Staf tidak ditemukan.');

    const schema = z.object({
      name: z.string().trim().min(2).max(100).optional(),
      role: z.enum(['OWNER', 'ADMIN', 'KASIR', 'GUDANG', 'KEUANGAN']).optional(),
      active: z.boolean().optional(),
      password: z.string().min(6).max(100).optional(),
      supervisorPin: z.string().regex(/^\d{6,8}$/).optional(),
    });
    const data = schema.parse(req.body);

    await db.execute(`UPDATE users SET name = $1, role = $2, active = $3 WHERE id = $4`, [
      data.name ?? existing.name,
      data.role ?? existing.role,
      data.active !== undefined ? (data.active ? 1 : 0) : existing.active,
      id,
    ]);
    if (data.password) {
      await db.execute(
        `UPDATE users SET password_hash = $1, failed_attempts = 0, locked_until = NULL WHERE id = $2`,
        [hashSecret(data.password), id],
      );
    }
    if (data.supervisorPin) {
      await db.execute(`UPDATE users SET supervisor_pin_hash = $1 WHERE id = $2`, [
        hashSecret(data.supervisorPin),
        id,
      ]);
    }

    await writeAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'STAFF_UPDATED',
      entity: 'User',
      entityId: id,
      after: { name: data.name, role: data.role, active: data.active },
    });
    res.json({ ok: true });
  }),
);

app.get(
  '/api/audit-logs',
  requireAuth,
  requirePermission('audit:read'),
  asyncHandler(async (_req, res) => {
    const logs = await db.query(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 80`);
    res.json({ logs });
  }),
);

// Centralized API Error Handler
app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof DomainError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  if (err instanceof z.ZodError) {
    const firstMsg = err.issues[0]?.message || 'Data input tidak valid.';
    res.status(400).json({ error: { code: 'VALIDATION', message: firstMsg } });
    return;
  }
  console.error('Unhandled API error:', err);
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Terjadi kesalahan pada server.' } });
});

async function startServer() {
  if (hasDatabaseUrl()) {
    ensureDbReady().catch((err) => {
      console.warn(
        'Inisialisasi PostgreSQL tertunda (akan dicoba ulang saat request masuk):',
        err instanceof Error ? err.message : err,
      );
    });
  } else {
    console.warn(
      'Peringatan: DATABASE_URL belum dikonfigurasi. Atur DATABASE_URL di .env sebelum memanggil endpoint /api.',
    );
  }

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build tidak ditemukan.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Toko Sumber Bahagia server berjalan pada http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  startServer();
}
