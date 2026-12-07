import { db, type DbClient } from '../db';
import type {
  BatchDiscountTierRule,
  CustomerCategoryRule,
  DiscountScope,
  PricingRules,
} from '../../shared/pricing';

export async function loadPricingRules(client: DbClient = db): Promise<PricingRules> {
  const settings = await client.queryOne<{ max_manual_discount_bps: number }>(
    `SELECT max_manual_discount_bps FROM settings WHERE id = 1`,
  );

  const cats = await client.query<{
    code: string;
    name: string;
    kind: CustomerCategoryRule['kind'];
    base_discount_bps: number;
    scope: DiscountScope;
    credit_term_days: number;
    credit_limit: number;
  }>(
    `SELECT code, name, kind, base_discount_bps, scope, credit_term_days, credit_limit FROM customer_categories`,
  );

  const tiers = await client.query<{
    id: number;
    name: string;
    scope: BatchDiscountTierRule['scope'];
    min_qty: number;
    bps: number;
    applies_to_category_codes: string | null;
  }>(
    `SELECT id, name, scope, min_qty, bps, applies_to_category_codes FROM batch_discount_tiers ORDER BY min_qty ASC`,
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
      creditLimit: c.credit_limit,
    })),
    batchTiers: tiers.map((t) => ({
      id: t.id,
      name: t.name,
      scope: t.scope,
      minQty: t.min_qty,
      bps: t.bps,
      appliesToCategoryCodes: t.applies_to_category_codes
        ? (JSON.parse(t.applies_to_category_codes) as string[])
        : null,
    })),
  };
}

export async function getStoreSettings(client: DbClient = db) {
  const row = await client.queryOne<{
    store_name: string;
    address: string;
    phone: string;
    ppn_bps: number;
    max_manual_discount_bps: number;
    timezone: string;
    updated_at: string;
  }>(
    `SELECT store_name, address, phone, ppn_bps, max_manual_discount_bps, timezone, updated_at FROM settings WHERE id = 1`,
  );

  if (!row) {
    return {
      storeName: 'Toko Sumber Bahagia',
      address: 'Jl. Raya Sepeda No. 88, Bandung',
      phone: '(022) 720-8841',
      ppnBps: 1100,
      maxManualDiscountBps: 500,
      timezone: 'Asia/Jakarta',
      updatedAt: new Date().toISOString(),
    };
  }

  return {
    storeName: row.store_name,
    address: row.address,
    phone: row.phone,
    ppnBps: row.ppn_bps,
    maxManualDiscountBps: row.max_manual_discount_bps,
    timezone: row.timezone,
    updatedAt: row.updated_at,
  };
}
