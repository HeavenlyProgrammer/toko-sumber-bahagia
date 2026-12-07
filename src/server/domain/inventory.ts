import { db, withTransaction, type DbClient } from '../db';
import { DomainError } from '../errors';
import { writeAudit } from '../audit';
import { checkProductStockAlert } from './notifications';

export type StockMovementType =
  | 'PURCHASE_IN'
  | 'SALE_OUT'
  | 'RETURN_IN'
  | 'RETURN_OUT'
  | 'ADJUSTMENT'
  | 'OPNAME';

export function stockStatus(onHand: number, minStock: number): 'AMAN' | 'MENIPIS' | 'HABIS' {
  if (onHand <= 0) return 'HABIS';
  if (onHand <= minStock) return 'MENIPIS';
  return 'AMAN';
}

export async function postStockMovement(
  input: {
    productId: number;
    qty: number;
    type: StockMovementType;
    refType?: string;
    refId?: string | number;
    note?: string;
    actorId?: number | null;
  },
  client: DbClient = db,
): Promise<{ onHand: number }> {
  const product = await client.queryOne<{
    id: number;
    name: string;
    on_hand: number;
    deleted_at: string | null;
  }>(`SELECT id, name, on_hand, deleted_at FROM products WHERE id = $1`, [input.productId]);

  if (!product || product.deleted_at) {
    throw new DomainError('NOT_FOUND', 'Produk tidak ditemukan atau sudah dinonaktifkan.');
  }

  const nextOnHand = product.on_hand + input.qty;
  if (nextOnHand < 0) {
    throw new DomainError(
      'INSUFFICIENT_STOCK',
      `Stok tidak cukup untuk ${product.name} (tersedia ${product.on_hand}, diminta ${Math.abs(input.qty)}).`,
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
      input.refId !== undefined ? String(input.refId) : null,
      input.note ?? null,
      input.actorId ?? null,
      new Date().toISOString(),
    ],
  );

  await client.execute(`UPDATE products SET on_hand = $1 WHERE id = $2`, [
    nextOnHand,
    input.productId,
  ]);
  await checkProductStockAlert(input.productId, client);

  return { onHand: nextOnHand };
}

export async function saveOpnameLines(
  opnameId: number,
  lines: { productId: number; physicalQty: number; note?: string }[],
  actor: { id: number; name: string },
): Promise<void> {
  const opname = await db.queryOne<{ id: number; status: 'DRAFT' | 'FINAL'; code: string }>(
    `SELECT id, status, code FROM stock_opnames WHERE id = $1`,
    [opnameId],
  );
  if (!opname) throw new DomainError('NOT_FOUND', 'Dokumen opname tidak ditemukan.');
  if (opname.status === 'FINAL') {
    throw new DomainError('CONFLICT', 'Opname sudah difinalisasi dan tidak dapat diubah.');
  }

  await withTransaction(async (tx) => {
    for (const line of lines) {
      const p = await tx.queryOne<{ id: number; on_hand: number }>(
        `SELECT id, on_hand FROM products WHERE id = $1 AND deleted_at IS NULL`,
        [line.productId],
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
        [opnameId, line.productId, p.on_hand, line.physicalQty, diff, line.note ?? ''],
      );
    }
    await writeAudit(
      {
        userId: actor.id,
        userName: actor.name,
        action: 'OPNAME_DRAFT_SAVED',
        entity: 'StockOpname',
        entityId: opname.code,
        after: { lineCount: lines.length },
      },
      tx,
    );
  });
}

export async function finalizeOpname(
  opnameId: number,
  actor: { id: number; name: string },
): Promise<{ adjustments: number }> {
  return withTransaction(async (tx) => {
    const opname = await tx.queryOne<{ id: number; status: 'DRAFT' | 'FINAL'; code: string }>(
      `SELECT id, status, code FROM stock_opnames WHERE id = $1`,
      [opnameId],
    );

    if (!opname) throw new DomainError('NOT_FOUND', 'Dokumen opname tidak ditemukan.');
    if (opname.status === 'FINAL') {
      throw new DomainError('CONFLICT', 'Opname yang sudah final tidak bisa difinalkan lagi.');
    }

    const lines = await tx.query<{
      id: number;
      product_id: number;
      physical_qty: number;
      note: string | null;
    }>(`SELECT id, product_id, physical_qty, note FROM stock_opname_lines WHERE opname_id = $1`, [
      opnameId,
    ]);

    let adjustments = 0;
    for (const l of lines) {
      const prod = await tx.queryOne<{ on_hand: number }>(
        `SELECT on_hand FROM products WHERE id = $1`,
        [l.product_id],
      );
      if (!prod) continue;
      const diff = l.physical_qty - prod.on_hand;
      await tx.execute(
        `UPDATE stock_opname_lines SET system_qty = $1, diff_qty = $2 WHERE id = $3`,
        [prod.on_hand, diff, l.id],
      );
      if (diff !== 0) {
        await postStockMovement(
          {
            productId: l.product_id,
            qty: diff,
            type: 'OPNAME',
            refType: 'StockOpname',
            refId: opname.code,
            note: l.note || `Finalisasi ${opname.code}`,
            actorId: actor.id,
          },
          tx,
        );
        adjustments += 1;
      }
    }

    const nowIso = new Date().toISOString();
    await tx.execute(
      `UPDATE stock_opnames SET status = 'FINAL', finalized_by = $1, finalized_at = $2 WHERE id = $3`,
      [actor.id, nowIso, opnameId],
    );

    await writeAudit(
      {
        userId: actor.id,
        userName: actor.name,
        action: 'OPNAME_FINALIZED',
        entity: 'StockOpname',
        entityId: opname.code,
        after: { adjustments },
      },
      tx,
    );

    return { adjustments };
  });
}

export async function receivePurchaseOrder(
  poId: number,
  input: {
    updateBuyPrice?: boolean;
    lines: { lineId: number; qtyReceived: number; buyPrice: number }[];
  },
  actor: { id: number; name: string },
): Promise<void> {
  await withTransaction(async (tx) => {
    const po = await tx.queryOne<{
      id: number;
      po_number: string;
      supplier_id: number;
      status: string;
      supplier_name: string;
      term_days: number;
    }>(
      `
        SELECT po.id, po.po_number, po.supplier_id, po.status, s.name AS supplier_name, s.term_days
        FROM purchase_orders po
        JOIN suppliers s ON s.id = po.supplier_id
        WHERE po.id = $1
      `,
      [poId],
    );

    if (!po) throw new DomainError('NOT_FOUND', 'Purchase Order tidak ditemukan.');
    if (po.status === 'RECEIVED') {
      throw new DomainError('CONFLICT', 'Purchase Order ini sudah diterima penuh.');
    }

    let receivedValue = 0;

    for (const item of input.lines) {
      if (item.qtyReceived <= 0) continue;
      const line = await tx.queryOne<{
        id: number;
        product_id: number;
        qty_ordered: number;
        qty_received: number;
        buy_price: number;
      }>(
        `SELECT id, product_id, qty_ordered, qty_received, buy_price FROM purchase_order_lines WHERE id = $1 AND po_id = $2`,
        [item.lineId, poId],
      );

      if (!line) throw new DomainError('NOT_FOUND', 'Baris PO tidak ditemukan.');
      if (line.qty_received + item.qtyReceived > line.qty_ordered) {
        throw new DomainError('VALIDATION', 'Jumlah diterima melebihi jumlah pesanan pada PO.');
      }

      const prod = await tx.queryOne<{
        id: number;
        on_hand: number;
        buy_price: number;
        sell_price: number;
      }>(`SELECT id, on_hand, buy_price, sell_price FROM products WHERE id = $1`, [
        line.product_id,
      ]);
      if (!prod) throw new DomainError('NOT_FOUND', 'Produk pada PO tidak ditemukan.');

      if (input.updateBuyPrice) {
        const totalQty = prod.on_hand + item.qtyReceived;
        const newWeightedBuy =
          totalQty > 0
            ? Math.round(
                (prod.on_hand * prod.buy_price + item.qtyReceived * item.buyPrice) / totalQty,
              )
            : item.buyPrice;
        if (newWeightedBuy !== prod.buy_price) {
          await tx.execute(`UPDATE products SET buy_price = $1 WHERE id = $2`, [
            newWeightedBuy,
            prod.id,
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
              new Date().toISOString(),
            ],
          );
        }
      }

      await postStockMovement(
        {
          productId: line.product_id,
          qty: item.qtyReceived,
          type: 'PURCHASE_IN',
          refType: 'PurchaseOrder',
          refId: po.po_number,
          note: `Penerimaan ${po.po_number} (${po.supplier_name})`,
          actorId: actor.id,
        },
        tx,
      );

      await tx.execute(
        `UPDATE purchase_order_lines SET qty_received = qty_received + $1, buy_price = $2 WHERE id = $3`,
        [item.qtyReceived, item.buyPrice, line.id],
      );

      receivedValue += item.qtyReceived * item.buyPrice;
    }

    if (receivedValue <= 0) {
      throw new DomainError(
        'VALIDATION',
        'Minimal satu barang harus memiliki jumlah terima lebih dari 0.',
      );
    }

    const updatedLines = await tx.query<{ qty_ordered: number; qty_received: number }>(
      `SELECT qty_ordered, qty_received FROM purchase_order_lines WHERE po_id = $1`,
      [poId],
    );
    const allReceived = updatedLines.every((l) => l.qty_received >= l.qty_ordered);
    const nextStatus = allReceived ? 'RECEIVED' : 'PARTIAL';

    await tx.execute(`UPDATE purchase_orders SET status = $1 WHERE id = $2`, [nextStatus, poId]);

    const now = new Date();
    const dueDate = new Date(now.getTime() + po.term_days * 24 * 60 * 60 * 1000).toISOString();

    if (po.term_days === 0) {
      await tx.execute(
        `
          INSERT INTO finance_entries (entry_date, type, category, account, amount, description, ref_type, ref_id, created_by, created_at)
          VALUES ($1, 'PENGELUARAN', 'Pembelian Supplier', 'KAS', $2, $3, 'PurchaseOrder', $4, $5, $6)
        `,
        [
          now.toISOString(),
          receivedValue,
          `Pembelian COD ${po.po_number} — ${po.supplier_name}`,
          po.po_number,
          actor.id,
          now.toISOString(),
        ],
      );
    } else {
      const existingPayable = await tx.queryOne<{ id: number; total_amount: number }>(
        `SELECT id, total_amount FROM payables WHERE po_id = $1`,
        [poId],
      );
      if (existingPayable) {
        await tx.execute(`UPDATE payables SET total_amount = total_amount + $1 WHERE id = $2`, [
          receivedValue,
          existingPayable.id,
        ]);
      } else {
        await tx.execute(
          `
            INSERT INTO payables (supplier_id, po_id, po_number, total_amount, paid_amount, due_date, status, created_at)
            VALUES ($1, $2, $3, $4, 0, $5, 'BELUM_LUNAS', $6)
          `,
          [po.supplier_id, poId, po.po_number, receivedValue, dueDate, now.toISOString()],
        );
      }
    }

    await writeAudit(
      {
        userId: actor.id,
        userName: actor.name,
        action: 'PO_RECEIVED',
        entity: 'PurchaseOrder',
        entityId: po.po_number,
        after: { status: nextStatus, receivedValue },
      },
      tx,
    );
  });
}
