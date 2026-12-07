import { db, type DbClient } from '../db';

export type NotificationType =
  | 'STOK_HABIS'
  | 'STOK_MENIPIS'
  | 'PIUTANG_JATUH_TEMPO'
  | 'SELISIH_KAS'
  | 'VOID_RETUR';

export async function upsertNotification(
  input: {
    type: NotificationType;
    title: string;
    message: string;
    linkPath: string;
    dedupKey: string;
  },
  client: DbClient = db,
): Promise<void> {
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
      new Date().toISOString(),
    ],
  );
}

export async function checkProductStockAlert(
  productId: number,
  client: DbClient = db,
): Promise<void> {
  const p = await client.queryOne<{
    id: number;
    sku: string;
    name: string;
    on_hand: number;
    min_stock: number;
    deleted_at: string | null;
  }>(
    `SELECT id, sku, name, on_hand, min_stock, deleted_at FROM products WHERE id = $1`,
    [productId],
  );
  if (!p || p.deleted_at) return;

  if (p.on_hand <= 0) {
    await upsertNotification(
      {
        type: 'STOK_HABIS',
        title: `Stok Habis: ${p.name}`,
        message: `SKU ${p.sku} mencapai 0 unit (minimum stok ${p.min_stock} unit). Segera lakukan pemesanan ulang.`,
        linkPath: '/stok',
        dedupKey: `stock-out-${p.id}`,
      },
      client,
    );
  } else if (p.on_hand <= p.min_stock) {
    await upsertNotification(
      {
        type: 'STOK_MENIPIS',
        title: `Stok Menipis: ${p.name}`,
        message: `Sisa ${p.on_hand} unit di gudang (di bawah batas minimum ${p.min_stock} unit).`,
        linkPath: '/stok',
        dedupKey: `stock-low-${p.id}`,
      },
      client,
    );
  }
}

export async function syncOverdueReceivables(client: DbClient = db): Promise<void> {
  const nowIso = new Date().toISOString();
  await client.execute(
    `
      UPDATE receivables
      SET status = 'TERLAMBAT'
      WHERE status = 'BELUM_LUNAS' AND due_date < $1
    `,
    [nowIso],
  );

  await client.execute(
    `
      UPDATE payables
      SET status = 'TERLAMBAT'
      WHERE status = 'BELUM_LUNAS' AND due_date < $1
    `,
    [nowIso],
  );

  const overdueList = await client.query<{
    id: number;
    invoice_no: string;
    total_amount: number;
    paid_amount: number;
    customer_name: string;
  }>(
    `
      SELECT r.id, r.invoice_no, r.total_amount, r.paid_amount, c.name AS customer_name
      FROM receivables r
      JOIN customers c ON c.id = r.customer_id
      WHERE r.status = 'TERLAMBAT'
    `,
  );

  for (const r of overdueList) {
    const remaining = r.total_amount - r.paid_amount;
    if (remaining > 0) {
      await upsertNotification(
        {
          type: 'PIUTANG_JATUH_TEMPO',
          title: `Piutang Jatuh Tempo: ${r.customer_name}`,
          message: `Tagihan ${r.invoice_no} sisa Rp ${remaining.toLocaleString('id-ID')} telah melewati tanggal jatuh tempo.`,
          linkPath: '/pelanggan',
          dedupKey: `receivable-overdue-${r.id}`,
        },
        client,
      );
    }
  }
}
