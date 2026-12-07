import { db, withTransaction, type DbClient } from './db';
import { hashSecret } from './auth';
import { DEFAULT_PRICING_RULES } from '../shared/pricing';

export const BRAND_LOGO_URL = '/images/logo-dashboard.png';

const AVATAR_BUDI = '/images/avatar-budi.jpg';
const AVATAR_SITI = '/images/avatar-siti.jpg';
const AVATAR_AGUS = '/images/avatar-agus.jpg';

const IMG_POLYGON_XTRADA = '/images/prod-polygon-xtrada.jpg';
const IMG_POLYGON_PREMIER = '/images/prod-polygon-premier.jpg';
const IMG_UNITED = '/images/prod-united-trifold.jpg';
const IMG_THRILL = '/images/prod-thrill-ardent.jpg';
const IMG_HELM = '/images/prod-helm-pacific.jpg';
const IMG_RANTAI = '/images/prod-rantai-shimano.jpg';
const IMG_LAMPU = '/images/prod-lampu-cateye.jpg';
const IMG_REM = '/images/prod-rem-shimano.jpg';

const SKU_IMAGE_MAP: Record<string, string> = {
  'MTB-PLG-006': IMG_POLYGON_XTRADA,
  'MTB-PLG-005': IMG_POLYGON_PREMIER,
  'FLD-UNT-008': IMG_UNITED,
  'RD-THR-002': IMG_THRILL,
  'AKS-PCF-012': IMG_HELM,
  'SPR-SHM-054': IMG_RANTAI,
  'AKS-CTY-009': IMG_LAMPU,
  'SPR-SHM-200': IMG_REM,
};

async function migrateLegacySeedImages(client: DbClient): Promise<void> {
  for (const [sku, img] of Object.entries(SKU_IMAGE_MAP)) {
    await client.execute(
      `UPDATE products SET image_url = $1 WHERE sku = $2 AND (image_url IS NULL OR image_url LIKE '%lh3.googleusercontent.com/aida/%' OR image_url LIKE '/images/%.svg')`,
      [img, sku],
    );
  }
  await client.execute(
    `UPDATE users SET avatar_url = $1 WHERE LOWER(email) = 'budi@sumberbahagia.id' AND (avatar_url IS NULL OR avatar_url LIKE '%lh3.googleusercontent.com/aida/%' OR avatar_url LIKE '/images/%.svg')`,
    [AVATAR_BUDI],
  );
  await client.execute(
    `UPDATE users SET avatar_url = $1 WHERE LOWER(email) = 'siti@sumberbahagia.id' AND (avatar_url IS NULL OR avatar_url LIKE '%lh3.googleusercontent.com/aida/%' OR avatar_url LIKE '/images/%.svg')`,
    [AVATAR_SITI],
  );
  await client.execute(
    `UPDATE users SET avatar_url = $1 WHERE LOWER(email) = 'agus@sumberbahagia.id' AND (avatar_url IS NULL OR avatar_url LIKE '%lh3.googleusercontent.com/aida/%' OR avatar_url LIKE '/images/%.svg')`,
    [AVATAR_AGUS],
  );
}

export async function seedIfEmpty(): Promise<void> {
  const existingSetting = await db.queryOne<{ id: number }>(
    `SELECT id FROM settings WHERE id = 1`,
  );
  if (existingSetting) {
    await migrateLegacySeedImages(db);
    return;
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86400_000).toISOString();

  await withTransaction(async (tx) => {
    await tx.execute(
      `
        INSERT INTO settings (id, store_name, address, phone, ppn_bps, max_manual_discount_bps, timezone, updated_at)
        VALUES (1, 'Toko Sumber Bahagia', 'Jl. Raya Sepeda No. 88, Bandung', '(022) 720-8841', 1100, 500, 'Asia/Jakarta', $1)
      `,
      [nowIso],
    );

    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const initialHash = envPasscode ? hashSecret(envPasscode) : null;

    const budiRow = await tx.queryOne<{ id: number }>(
      `INSERT INTO users (name, email, role, password_hash, supervisor_pin_hash, avatar_url, active, created_at)
       VALUES ('Budi Santoso', 'budi@sumberbahagia.id', 'OWNER', $1, NULL, $2, 1, $3)
       RETURNING id`,
      [initialHash, AVATAR_BUDI, nowIso],
    );
    const sitiRow = await tx.queryOne<{ id: number }>(
      `INSERT INTO users (name, email, role, password_hash, supervisor_pin_hash, avatar_url, active, created_at)
       VALUES ('Siti Rahayu', 'siti@sumberbahagia.id', 'KASIR', $1, NULL, $2, 1, $3)
       RETURNING id`,
      [initialHash, AVATAR_SITI, nowIso],
    );
    const agusRow = await tx.queryOne<{ id: number }>(
      `INSERT INTO users (name, email, role, password_hash, supervisor_pin_hash, avatar_url, active, created_at)
       VALUES ('Agus Wijaya', 'agus@sumberbahagia.id', 'GUDANG', $1, NULL, $2, 1, $3)
       RETURNING id`,
      [initialHash, AVATAR_AGUS, nowIso],
    );

    const budiId = budiRow!.id;
    const sitiId = sitiRow!.id;
    const agusId = agusRow!.id;

    // Product Categories
    await tx.execute(`
      INSERT INTO product_categories (code, name, scope) VALUES
        ('MTB', 'Sepeda Gunung', 'UNIT'),
        ('LIPAT', 'Sepeda Lipat', 'UNIT'),
        ('ROAD', 'Sepeda Road', 'UNIT'),
        ('SPAREPART', 'Sparepart', 'SPAREPART'),
        ('AKSESORIS', 'Aksesoris', 'AKSESORIS')
    `);

    const products = [
      { sku: 'MTB-PLG-006', barcode: '8997012001064', name: 'Polygon Xtrada 6', cat: 'MTB', scope: 'UNIT', buy: 5_600_000, sell: 6_850_000, min: 3, stock: 8, img: IMG_POLYGON_XTRADA },
      { sku: 'FLD-UNT-008', barcode: '8997012003082', name: 'United Trifold 8S', cat: 'LIPAT', scope: 'UNIT', buy: 3_450_000, sell: 4_250_000, min: 2, stock: 5, img: IMG_UNITED },
      { sku: 'RD-THR-002', barcode: '8997012002023', name: 'Thrill Ardent 2.0', cat: 'ROAD', scope: 'UNIT', buy: 7_450_000, sell: 8_900_000, min: 3, stock: 2, img: IMG_THRILL },
      { sku: 'AKS-PCF-012', barcode: '8997012004126', name: 'Helm Pacific Aero', cat: 'AKSESORIS', scope: 'AKSESORIS', buy: 195_000, sell: 285_000, min: 5, stock: 18, img: IMG_HELM },
      { sku: 'SPR-SHM-054', barcode: '4524667723158', name: 'Rantai Shimano HG54', cat: 'SPAREPART', scope: 'SPAREPART', buy: 235_000, sell: 320_000, min: 5, stock: 0, img: IMG_RANTAI },
      { sku: 'AKS-CTY-009', barcode: '4990173031764', name: 'Lampu LED Cateye Volt', cat: 'AKSESORIS', scope: 'AKSESORIS', buy: 150_000, sell: 245_000, min: 4, stock: 14, img: IMG_LAMPU },
      { sku: 'MTB-PLG-005', barcode: '8997012001057', name: 'Polygon Premier 5', cat: 'MTB', scope: 'UNIT', buy: 4_200_000, sell: 5_150_000, min: 3, stock: 6, img: IMG_POLYGON_PREMIER },
      { sku: 'SPR-SHM-200', barcode: '4524667723202', name: 'Rem Cakram Hidrolik MT200', cat: 'SPAREPART', scope: 'SPAREPART', buy: 420_000, sell: 585_000, min: 4, stock: 11, img: IMG_REM },
    ];

    const prodIds: Record<string, number> = {};
    for (const p of products) {
      const res = await tx.queryOne<{ id: number }>(
        `
          INSERT INTO products (sku, barcode, name, category_code, scope, buy_price, sell_price, min_stock, on_hand, image_url, active, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11)
          RETURNING id
        `,
        [p.sku, p.barcode, p.name, p.cat, p.scope, p.buy, p.sell, p.min, p.stock, p.img, daysAgo(45)],
      );
      const pid = res!.id;
      prodIds[p.sku] = pid;
      if (p.stock > 0) {
        await tx.execute(
          `
            INSERT INTO stock_movements (product_id, qty, type, ref_type, ref_id, note, created_by, created_at)
            VALUES ($1, $2, 'OPNAME', 'InitialSeed', 'SEED-2026', 'Stok awal pembukaan sistem', $3, $4)
          `,
          [pid, p.stock, budiId, daysAgo(45)],
        );
      }
    }

    // Customer Categories & Batch Discount Tiers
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
          c.kind === 'LOYALTY' ? JSON.stringify({ auto: true }) : null,
        ],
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
          t.appliesToCategoryCodes ? JSON.stringify(t.appliesToCategoryCodes) : null,
        ],
      );
    }

    // Customers
    const cust1 = await tx.queryOne<{ id: number }>(
      `INSERT INTO customers (name, phone, code, category_code, lifetime_spend_12m, tx_count_12m, credit_limit_override, active, created_at)
       VALUES ('Toko Sepeda Nusantara', '0812-8800-1122', 'RSL-004', 'RESELLER', 118500000, 14, 25000000, 1, $1) RETURNING id`,
      [daysAgo(90)],
    );
    const cust2 = await tx.queryOne<{ id: number }>(
      `INSERT INTO customers (name, phone, code, category_code, lifetime_spend_12m, tx_count_12m, credit_limit_override, active, created_at)
       VALUES ('Bengkel Maju Jaya', '0856-7721-9040', 'BKL-012', 'BENGKEL', 42300000, 19, 10000000, 1, $1) RETURNING id`,
      [daysAgo(80)],
    );
    const cust3 = await tx.queryOne<{ id: number }>(
      `INSERT INTO customers (name, phone, code, category_code, lifetime_spend_12m, tx_count_12m, credit_limit_override, active, created_at)
       VALUES ('Hendra Wijaya', '0813-4420-8812', 'MBR-108', 'GOLD', 34800000, 8, NULL, 1, $1) RETURNING id`,
      [daysAgo(70)],
    );
    const cust4 = await tx.queryOne<{ id: number }>(
      `INSERT INTO customers (name, phone, code, category_code, lifetime_spend_12m, tx_count_12m, credit_limit_override, active, created_at)
       VALUES ('Komunitas Gowes Pagi', '0817-9901-3345', 'KGP-2026', 'KOMUNITAS', 21650000, 6, NULL, 1, $1) RETURNING id`,
      [daysAgo(60)],
    );

    const cust1Id = cust1!.id;
    const cust2Id = cust2!.id;
    const cust3Id = cust3!.id;
    const cust4Id = cust4!.id;

    // Suppliers
    const sup1 = await tx.queryOne<{ id: number }>(
      `INSERT INTO suppliers (name, category_desc, pic_name, phone, term_days, active, created_at)
       VALUES ('PT Insera Sena (Polygon)', 'Sidoarjo · Unit Sepeda MTB & Road', 'Hendra Kusuma', '0812-3400-8811', 30, 1, $1) RETURNING id`,
      [daysAgo(120)],
    );
    const sup2 = await tx.queryOne<{ id: number }>(
      `INSERT INTO suppliers (name, category_desc, pic_name, phone, term_days, active, created_at)
       VALUES ('PT Terang Dunia Internusa (United)', 'Tangerang · Sepeda Lipat & Aksesoris', 'Dewi Lestari', '0811-9023-4410', 30, 1, $1) RETURNING id`,
      [daysAgo(120)],
    );
    const sup3 = await tx.queryOne<{ id: number }>(
      `INSERT INTO suppliers (name, category_desc, pic_name, phone, term_days, active, created_at)
       VALUES ('CV Shimano Parts Nusantara', 'Jakarta Barat · Rantai, Rem, Groupset', 'Rudi Hartono', '0813-8872-1900', 14, 1, $1) RETURNING id`,
      [daysAgo(120)],
    );
    await tx.execute(
      `INSERT INTO suppliers (name, category_desc, pic_name, phone, term_days, active, created_at)
       VALUES ('UD Makmur Jaya Aksesoris', 'Bandung · Helm, Lampu LED, Gembok', 'Yanti Suryani', '0852-2190-5501', 0, 1, $1)`,
      [daysAgo(120)],
    );

    const sup1Id = sup1!.id;
    const sup2Id = sup2!.id;
    const sup3Id = sup3!.id;

    // Purchase Orders & Open Payables
    const po1 = await tx.queryOne<{ id: number }>(
      `INSERT INTO purchase_orders (po_number, supplier_id, status, total_amount, note, created_by, created_at)
       VALUES ('PO-2026-104', $1, 'RECEIVED', 16800000, 'Restok unit MTB Polygon Xtrada 6', $2, $3) RETURNING id`,
      [sup1Id, agusId, daysAgo(15)],
    );
    const po2 = await tx.queryOne<{ id: number }>(
      `INSERT INTO purchase_orders (po_number, supplier_id, status, total_amount, note, created_by, created_at)
       VALUES ('PO-2026-105', $1, 'RECEIVED', 11650000, 'Restok unit United Trifold 8S', $2, $3) RETURNING id`,
      [sup2Id, agusId, daysAgo(10)],
    );
    const po3 = await tx.queryOne<{ id: number }>(
      `INSERT INTO purchase_orders (po_number, supplier_id, status, total_amount, note, created_by, created_at)
       VALUES ('PO-2026-106', $1, 'ORDERED', 4700000, 'Pemesanan ulang Rantai Shimano HG54 (20 pcs)', $2, $3) RETURNING id`,
      [sup3Id, agusId, daysAgo(1)],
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
        po1!.id,
        po2!.id,
        po3!.id,
        prodIds['MTB-PLG-006'],
        prodIds['FLD-UNT-008'],
        prodIds['SPR-SHM-054'],
      ],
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
        po1!.id,
        new Date(now.getTime() + 15 * 86400_000).toISOString(),
        daysAgo(15),
        sup2Id,
        po2!.id,
        new Date(now.getTime() + 20 * 86400_000).toISOString(),
        daysAgo(10),
      ],
    );

    // Open Cash Shift for Budi Santoso
    const shiftRow = await tx.queryOne<{ id: number }>(
      `
        INSERT INTO cash_shifts (cashier_id, cashier_name, opening_cash, status, opened_at)
        VALUES ($1, 'Budi Santoso', 1500000, 'OPEN', $2)
        RETURNING id
      `,
      [budiId, hoursAgo(4)],
    );
    const shiftId = shiftRow!.id;

    // Historical Sales & Invoice Counter
    const wibYear = new Date(Date.now() + 7 * 3600_000).getUTCFullYear();
    await tx.execute(`INSERT INTO invoice_counters (year, last_seq) VALUES ($1, 843)`, [wibYear]);

    const salesSeed = [
      { inv: `INV-${wibYear}-790`, key: 'seed-790', cid: cust1Id, cname: 'Toko Sepeda Nusantara', ccat: 'RESELLER', cashierId: budiId, cashierName: 'Budi Santoso', sub: 10500000, disc: 0, tax: 10500000, ppn: 0, total: 10500000, paid: 0, status: 'SELESAI', at: daysAgo(32) },
      { inv: `INV-${wibYear}-838`, key: 'seed-838', cid: cust2Id, cname: 'Bengkel Maju Jaya', ccat: 'BENGKEL', cashierId: sitiId, cashierName: 'Siti Rahayu', sub: 3700000, disc: 0, tax: 3700000, ppn: 0, total: 3700000, paid: 0, status: 'SELESAI', at: daysAgo(18) },
      { inv: `INV-${wibYear}-840`, key: 'seed-840', cid: cust4Id, cname: 'Komunitas Gowes Pagi', ccat: 'KOMUNITAS', cashierId: sitiId, cashierName: 'Siti Rahayu', sub: 6850000, disc: 342500, tax: 6507500, ppn: 715825, total: 7223325, paid: 7223325, status: 'SELESAI', at: daysAgo(1) },
      { inv: `INV-${wibYear}-841`, key: 'seed-841', cid: null, cname: 'Umum (Walk-in)', ccat: 'UMUM', cashierId: budiId, cashierName: 'Budi Santoso', sub: 2450000, disc: 0, tax: 2450000, ppn: 0, total: 2450000, paid: 2450000, status: 'SELESAI', at: hoursAgo(2) },
      { inv: `INV-${wibYear}-843`, key: 'seed-843', cid: null, cname: 'Umum (Walk-in)', ccat: 'UMUM', cashierId: agusId, cashierName: 'Agus Wijaya', sub: 875000, disc: 0, tax: 875000, ppn: 0, total: 875000, paid: 875000, status: 'DIBATALKAN', at: hoursAgo(3) },
    ];

    let rec1Id = 1;
    let voidSaleId = 5;

    for (const s of salesSeed) {
      const saleRow = await tx.queryOne<{ id: number }>(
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
          s.at,
        ],
      );
      const saleId = saleRow!.id;
      if (s.inv.endsWith('841')) {
        await tx.execute(
          `
            INSERT INTO sale_lines (sale_id, product_id, sku, product_name, product_scope, qty, returned_qty, unit_price, cogs_unit, discount_amount, discount_source, line_total)
            VALUES ($1, $2, 'AKS-PCF-012', 'Helm Pacific Aero', 'AKSESORIS', 4, 0, 285000, 195000, 0, NULL, 1140000),
                   ($1, $3, 'AKS-CTY-009', 'Lampu LED Cateye Volt', 'AKSESORIS', 5, 0, 245000, 150000, 0, NULL, 1225000)
          `,
          [saleId, prodIds['AKS-PCF-012'], prodIds['AKS-CTY-009']],
        );
        await tx.execute(
          `INSERT INTO sale_payments (sale_id, method, amount, created_at) VALUES ($1, 'TUNAI', 2450000, $2)`,
          [saleId, s.at],
        );
      } else if (s.inv.endsWith('840')) {
        await tx.execute(
          `
            INSERT INTO sale_lines (sale_id, product_id, sku, product_name, product_scope, qty, returned_qty, unit_price, cogs_unit, discount_amount, discount_source, line_total)
            VALUES ($1, $2, 'MTB-PLG-006', 'Polygon Xtrada 6', 'UNIT', 1, 0, 6850000, 5600000, 342500, 'KATEGORI', 6507500)
          `,
          [saleId, prodIds['MTB-PLG-006']],
        );
        await tx.execute(
          `INSERT INTO sale_payments (sale_id, method, amount, created_at) VALUES ($1, 'QRIS', 7223325, $2)`,
          [saleId, s.at],
        );
      } else if (s.inv.endsWith('790')) {
        await tx.execute(
          `
            INSERT INTO sale_lines (sale_id, product_id, sku, product_name, product_scope, qty, returned_qty, unit_price, cogs_unit, discount_amount, discount_source, line_total)
            VALUES ($1, $2, 'FLD-UNT-008', 'United Trifold 8S', 'UNIT', 3, 0, 3500000, 3450000, 0, NULL, 10500000)
          `,
          [saleId, prodIds['FLD-UNT-008']],
        );
        const recRow = await tx.queryOne<{ id: number }>(
          `
            INSERT INTO receivables (customer_id, sale_id, invoice_no, total_amount, paid_amount, due_date, status, created_at)
            VALUES ($1, $2, $3, 10500000, 0, $4, 'TERLAMBAT', $5)
            RETURNING id
          `,
          [cust1Id, saleId, s.inv, daysAgo(2), s.at],
        );
        rec1Id = recRow!.id;
      } else if (s.inv.endsWith('838')) {
        await tx.execute(
          `
            INSERT INTO sale_lines (sale_id, product_id, sku, product_name, product_scope, qty, returned_qty, unit_price, cogs_unit, discount_amount, discount_source, line_total)
            VALUES ($1, $2, 'SPR-SHM-200', 'Rem Cakram Hidrolik MT200', 'SPAREPART', 7, 0, 585000, 420000, 395000, 'KATEGORI', 3700000)
          `,
          [saleId, prodIds['SPR-SHM-200']],
        );
        await tx.execute(
          `
            INSERT INTO receivables (customer_id, sale_id, invoice_no, total_amount, paid_amount, due_date, status, created_at)
            VALUES ($1, $2, $3, 3700000, 0, $4, 'TERLAMBAT', $5)
          `,
          [cust2Id, saleId, s.inv, daysAgo(4), s.at],
        );
      } else {
        voidSaleId = saleId;
        await tx.execute(
          `
            INSERT INTO sale_lines (sale_id, product_id, sku, product_name, product_scope, qty, returned_qty, unit_price, cogs_unit, discount_amount, discount_source, line_total)
            VALUES ($1, $2, 'SPR-SHM-200', 'Rem Cakram Hidrolik MT200', 'SPAREPART', 1, 0, 585000, 420000, 0, NULL, 585000)
          `,
          [saleId, prodIds['SPR-SHM-200']],
        );
      }
    }

    // Held cart (INV-2026-842 Pending)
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
          { productId: prodIds['FLD-UNT-008'], qty: 1 },
          { productId: prodIds['AKS-PCF-012'], qty: 1 },
        ]),
        hoursAgo(2.5),
      ],
    );

    // Finance Entries (historical + today for rich charts & ledger)
    const finSeed = [
      { date: daysAgo(150), type: 'PEMASUKAN', cat: 'Penjualan Unit', acc: 'BANK', amt: 78500000, desc: 'Akumulasi Penjualan Bulan Lalu (-5)' },
      { date: daysAgo(150), type: 'PENGELUARAN', cat: 'Pembelian Supplier', acc: 'BANK', amt: 52000000, desc: 'Restok Sepeda & Sparepart (-5)' },
      { date: daysAgo(120), type: 'PEMASUKAN', cat: 'Penjualan Unit', acc: 'BANK', amt: 94200000, desc: 'Akumulasi Penjualan Bulan Lalu (-4)' },
      { date: daysAgo(120), type: 'PENGELUARAN', cat: 'Pembelian Supplier', acc: 'BANK', amt: 61500000, desc: 'Restok Sepeda & Sparepart (-4)' },
      { date: daysAgo(90), type: 'PEMASUKAN', cat: 'Penjualan Unit', acc: 'BANK', amt: 74800000, desc: 'Akumulasi Penjualan Bulan Lalu (-3)' },
      { date: daysAgo(90), type: 'PENGELUARAN', cat: 'Pembelian Supplier', acc: 'BANK', amt: 48200000, desc: 'Restok Sepeda & Sparepart (-3)' },
      { date: daysAgo(60), type: 'PEMASUKAN', cat: 'Penjualan Unit', acc: 'BANK', amt: 108400000, desc: 'Akumulasi Penjualan Bulan Lalu (-2)' },
      { date: daysAgo(60), type: 'PENGELUARAN', cat: 'Pembelian Supplier', acc: 'BANK', amt: 66000000, desc: 'Restok Sepeda & Sparepart (-2)' },
      { date: daysAgo(30), type: 'PEMASUKAN', cat: 'Penjualan Unit', acc: 'BANK', amt: 88600000, desc: 'Akumulasi Penjualan Bulan Lalu (-1)' },
      { date: daysAgo(30), type: 'PENGELUARAN', cat: 'Pembelian Supplier', acc: 'BANK', amt: 54000000, desc: 'Restok Sepeda & Sparepart (-1)' },
      { date: daysAgo(1), type: 'PEMASUKAN', cat: 'Penjualan Unit', acc: 'QRIS', amt: 7223325, desc: `Penjualan QRIS INV-${wibYear}-840 — Komunitas Gowes Pagi` },
      { date: daysAgo(1), type: 'PEMASUKAN', cat: 'Servis & Sparepart', acc: 'KAS', amt: 2716675, desc: 'Servis Tune-up & Ganti Ban Dalam (6 unit)' },
      { date: daysAgo(1), type: 'PENGELUARAN', cat: 'Operasional Toko', acc: 'BANK', amt: 810000, desc: 'Tagihan Listrik & Internet Toko Bulan November' },
      { date: daysAgo(1), type: 'PENGELUARAN', cat: 'Pembelian Supplier', acc: 'BANK', amt: 4430000, desc: 'Restok Ban & Kabel Rem — CV Shimano Parts' },
      { date: hoursAgo(2), type: 'PEMASUKAN', cat: 'Penjualan Unit', acc: 'KAS', amt: 7010000, desc: 'Penjualan Polygon Xtrada 6 & Aksesoris' },
      { date: hoursAgo(1.5), type: 'PEMASUKAN', cat: 'Penjualan Sparepart', acc: 'KAS', amt: 2450000, desc: `Penjualan Tunai INV-${wibYear}-841 — Umum` },
      { date: hoursAgo(3), type: 'PENGELUARAN', cat: 'Pembelian Supplier', acc: 'BANK', amt: 5200000, desc: 'Pembayaran PO-2026-104 (PT Insera Sena)' },
      { date: hoursAgo(2.5), type: 'PENGELUARAN', cat: 'Listrik & Internet', acc: 'KAS', amt: 460000, desc: 'Tagihan Internet & Kebersihan Toko' },
    ];

    for (const f of finSeed) {
      await tx.execute(
        `
          INSERT INTO finance_entries (entry_date, type, category, account, amount, description, ref_type, ref_id, created_by, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, 'Seed', 'SEED', $7, $8)
        `,
        [f.date, f.type, f.cat, f.acc, f.amt, f.desc, budiId, f.date],
      );
    }

    // Draft Stock Opname OPN-2026-12
    const opnRes = await tx.queryOne<{ id: number }>(
      `
        INSERT INTO stock_opnames (code, status, note, created_by, created_by_name, created_at)
        VALUES ('OPN-2026-12', 'DRAFT', 'Opname berkala rak sepeda dan aksesoris', $1, 'Agus Wijaya', $2)
        RETURNING id
      `,
      [agusId, hoursAgo(1)],
    );
    const opnId = opnRes!.id;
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
        prodIds['MTB-PLG-006'],
        prodIds['RD-THR-002'],
        prodIds['AKS-PCF-012'],
        prodIds['AKS-CTY-009'],
      ],
    );

    // Initial Notifications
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
        `stock-out-${prodIds['SPR-SHM-054']}`,
        `receivable-overdue-${rec1Id}`,
        `stock-low-${prodIds['RD-THR-002']}`,
        `void-sale-${voidSaleId}`,
        hoursAgo(0.5),
        hoursAgo(3),
        hoursAgo(1),
        hoursAgo(2),
        daysAgo(1),
        daysAgo(1),
      ],
    );
  });
}
