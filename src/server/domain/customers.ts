import { db, withTransaction } from '../db';
import { writeAudit } from '../audit';

const MANUAL_ONLY_CATEGORIES = new Set([
  'KOMUNITAS',
  'PELAJAR',
  'BENGKEL',
  'RESELLER',
  'INSTANSI',
  'KARYAWAN',
]);

export function evaluateCustomerTier(stats: {
  categoryCode: string;
  lifetimeSpend12m: number;
  txCount12m: number;
}): string {
  if (MANUAL_ONLY_CATEGORIES.has(stats.categoryCode)) {
    return stats.categoryCode;
  }
  if (stats.lifetimeSpend12m >= 75_000_000) return 'PLATINUM';
  if (stats.lifetimeSpend12m >= 30_000_000) return 'GOLD';
  if (stats.lifetimeSpend12m >= 10_000_000 || stats.txCount12m >= 5) return 'SILVER';
  return stats.categoryCode === 'UMUM' ? 'UMUM' : 'MEMBER';
}

export async function runTierEvaluation(actor?: {
  id: number;
  name: string;
}): Promise<{ upgraded: number }> {
  const rows = await db.query<{
    id: number;
    name: string;
    category_code: string;
    lifetime_spend_12m: number;
    tx_count_12m: number;
  }>(
    `SELECT id, name, category_code, lifetime_spend_12m, tx_count_12m FROM customers WHERE active = 1`,
  );

  let upgraded = 0;
  await withTransaction(async (tx) => {
    for (const c of rows) {
      const nextCode = evaluateCustomerTier({
        categoryCode: c.category_code,
        lifetimeSpend12m: c.lifetime_spend_12m,
        txCount12m: c.tx_count_12m,
      });
      if (nextCode !== c.category_code) {
        await tx.execute(`UPDATE customers SET category_code = $1 WHERE id = $2`, [nextCode, c.id]);
        upgraded += 1;
        await writeAudit(
          {
            userId: actor?.id ?? null,
            userName: actor?.name ?? 'Sistem Tier Otomatis',
            action: 'CUSTOMER_TIER_UPDATED',
            entity: 'Customer',
            entityId: c.id,
            before: { categoryCode: c.category_code },
            after: { categoryCode: nextCode },
          },
          tx,
        );
      }
    }
  });
  return { upgraded };
}
