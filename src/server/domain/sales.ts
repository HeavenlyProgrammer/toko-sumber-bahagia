import { db, withTransaction, type DbClient } from '../db';
import { DomainError } from '../errors';
import { writeAudit } from '../audit';
import { verifySupervisorPin, type SessionUser } from '../auth';
import { priceCart, type ProductScope } from '../../shared/pricing';
import { getStoreSettings, loadPricingRules } from './pricing-loader';
import { postStockMovement } from './inventory';
import { postFinanceEntry } from './finance';
import { upsertNotification } from './notifications';
import { evaluateCustomerTier } from './customers';

function paymentAccountForMethod(
  method: 'TUNAI' | 'QRIS' | 'TRANSFER' | 'KARTU',
): 'KAS' | 'QRIS' | 'BANK' {
  if (method === 'TUNAI') return 'KAS';
  if (method === 'QRIS') return 'QRIS';
  return 'BANK';
}

export async function getActiveShift(cashierId: number, client: DbClient = db) {
  return client.queryOne<{
    id: number;
    cashier_id: number;
    cashier_name: string;
    opening_cash: number;
    status: 'OPEN';
    opened_at: string;
  }>(
    `SELECT id, cashier_id, cashier_name, opening_cash, status, opened_at FROM cash_shifts WHERE cashier_id = $1 AND status = 'OPEN' ORDER BY id DESC LIMIT 1`,
    [cashierId],
  );
}

export async function openShift(cashier: { id: number; name: string }, openingCash: number) {
  const existing = await getActiveShift(cashier.id);
  if (existing) {
    throw new DomainError('CONFLICT', 'Anda sudah memiliki shift kasir yang masih terbuka.');
  }
  const nowIso = new Date().toISOString();
  await withTransaction(async (tx) => {
    const res = await tx.queryOne<{ id: number }>(
      `INSERT INTO cash_shifts (cashier_id, cashier_name, opening_cash, status, opened_at) VALUES ($1, $2, $3, 'OPEN', $4) RETURNING id`,
      [cashier.id, cashier.name, Math.max(0, Math.round(openingCash)), nowIso],
    );

    await writeAudit(
      {
        userId: cashier.id,
        userName: cashier.name,
        action: 'SHIFT_OPENED',
        entity: 'CashShift',
        entityId: res!.id,
        after: { openingCash },
      },
      tx,
    );
  });

  return getActiveShift(cashier.id);
}

export async function closeShift(
  shiftId: number,
  countedCash: number,
  actor: { id: number; name: string },
) {
  return withTransaction(async (tx) => {
    const shift = await tx.queryOne<{
      id: number;
      cashier_id: number;
      cashier_name: string;
      opening_cash: number;
      status: 'OPEN' | 'CLOSED';
      opened_at: string;
    }>(
      `SELECT id, cashier_id, cashier_name, opening_cash, status, opened_at FROM cash_shifts WHERE id = $1`,
      [shiftId],
    );

    if (!shift) throw new DomainError('NOT_FOUND', 'Shift kasir tidak ditemukan.');
    if (shift.status === 'CLOSED') {
      throw new DomainError('CONFLICT', 'Shift kasir sudah ditutup sebelumnya.');
    }

    const cashSalesRow = (await tx.queryOne<{ net_cash_sales: number }>(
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
      [shiftId],
    )) ?? { net_cash_sales: 0 };

    const cashReturnsRow = (await tx.queryOne<{ cash_refunds: number }>(
      `
        SELECT COALESCE(SUM(sr.refund_amount), 0) AS cash_refunds
        FROM sale_returns sr
        JOIN sales s ON s.id = sr.sale_id
        WHERE s.shift_id = $1 AND sr.refund_method = 'TUNAI'
      `,
      [shiftId],
    )) ?? { cash_refunds: 0 };

    const expectedCash = shift.opening_cash + cashSalesRow.net_cash_sales - cashReturnsRow.cash_refunds;
    const cleanCounted = Math.max(0, Math.round(countedCash));
    const variance = cleanCounted - expectedCash;
    const closedAt = new Date().toISOString();

    await tx.execute(
      `UPDATE cash_shifts SET closing_cash = $1, expected_cash = $2, variance = $3, status = 'CLOSED', closed_at = $4 WHERE id = $5`,
      [cleanCounted, expectedCash, variance, closedAt, shiftId],
    );

    if (variance !== 0) {
      await upsertNotification(
        {
          type: 'SELISIH_KAS',
          title: `Selisih Kas Shift: ${shift.cashier_name}`,
          message: `Shift ditutup dengan selisih Rp ${variance.toLocaleString('id-ID')} (Ekspektasi Rp ${expectedCash.toLocaleString('id-ID')}, Terhitung Rp ${cleanCounted.toLocaleString('id-ID')}).`,
          linkPath: '/riwayat-transaksi',
          dedupKey: `shift-variance-${shiftId}`,
        },
        tx,
      );
    }

    await writeAudit(
      {
        userId: actor.id,
        userName: actor.name,
        action: 'SHIFT_CLOSED',
        entity: 'CashShift',
        entityId: shiftId,
        after: { expectedCash, closingCash: cleanCounted, variance },
      },
      tx,
    );

    return { expectedCash, closingCash: cleanCounted, variance };
  });
}

async function nextInvoiceNumber(client: DbClient): Promise<string> {
  const wibYear = new Date(Date.now() + 7 * 60 * 60 * 1000).getUTCFullYear();
  const row = await client.queryOne<{ last_seq: number }>(
    `
      INSERT INTO invoice_counters (year, last_seq) VALUES ($1, 1)
      ON CONFLICT (year) DO UPDATE SET last_seq = invoice_counters.last_seq + 1
      RETURNING last_seq
    `,
    [wibYear],
  );
  return `INV-${wibYear}-${row!.last_seq}`;
}

export async function createSale(
  input: {
    idempotencyKey: string;
    customerId?: number | null;
    lines: { productId: number; qty: number }[];
    manualDiscount?: number;
    payments: {
      method: 'TUNAI' | 'QRIS' | 'TRANSFER' | 'KARTU';
      amount: number;
      reference?: string;
    }[];
    allowCredit?: boolean;
    supervisorPin?: string;
    heldId?: number;
  },
  cashier: { id: number; name: string },
) {
  return withTransaction(async (tx) => {
    const existingSale = await tx.queryOne<{
      id: number;
      invoice_no: string;
      change_due: number;
    }>(`SELECT id, invoice_no, change_due FROM sales WHERE idempotency_key = $1`, [
      input.idempotencyKey,
    ]);

    if (existingSale) {
      return {
        saleId: existingSale.id,
        invoiceNo: existingSale.invoice_no,
        changeDue: existingSale.change_due,
      };
    }

    const shift = await getActiveShift(cashier.id, tx);
    if (!shift) {
      throw new DomainError(
        'CONFLICT',
        'Buka shift kasir terlebih dahulu sebelum memproses transaksi.',
      );
    }

    const settings = await getStoreSettings(tx);
    const rules = await loadPricingRules(tx);

    let customerName = 'Umum (Walk-in)';
    let customerCategoryCode = 'UMUM';
    let customerCreditLimitOverride: number | null = null;

    if (input.customerId) {
      const cust = await tx.queryOne<{
        id: number;
        name: string;
        category_code: string;
        credit_limit_override: number | null;
        active: number;
      }>(`SELECT id, name, category_code, credit_limit_override, active FROM customers WHERE id = $1`, [
        input.customerId,
      ]);
      if (!cust || !cust.active) {
        throw new DomainError('NOT_FOUND', 'Pelanggan tidak ditemukan.');
      }
      customerName = cust.name;
      customerCategoryCode = cust.category_code;
      customerCreditLimitOverride = cust.credit_limit_override;
    }

    // Load authoritative product records sorted by id
    const sortedLines = [...input.lines].sort((a, b) => a.productId - b.productId);
    const dbProducts = new Map<
      number,
      {
        id: number;
        sku: string;
        name: string;
        scope: ProductScope;
        buy_price: number;
        sell_price: number;
        on_hand: number;
      }
    >();

    for (const l of sortedLines) {
      const p = await tx.queryOne<{
        id: number;
        sku: string;
        name: string;
        scope: ProductScope;
        buy_price: number;
        sell_price: number;
        on_hand: number;
        deleted_at: string | null;
        active: number;
      }>(
        `SELECT id, sku, name, scope, buy_price, sell_price, on_hand, deleted_at, active FROM products WHERE id = $1`,
        [l.productId],
      );

      if (!p || p.deleted_at || !p.active) {
        throw new DomainError('NOT_FOUND', 'Salah satu produk tidak tersedia.');
      }
      dbProducts.set(p.id, p);
    }

    const cartLines = sortedLines.map((l) => {
      const p = dbProducts.get(l.productId)!;
      return {
        productId: p.id,
        sku: p.sku,
        name: p.name,
        productCategory: p.scope,
        unitPrice: p.sell_price,
        buyPrice: p.buy_price,
        qty: l.qty,
      };
    });

    // Check pricing rules first without override
    const initialPriced = priceCart(
      {
        lines: cartLines,
        customerCategoryCode,
        manualDiscount: input.manualDiscount ?? 0,
        ppnBps: settings.ppnBps,
      },
      rules,
    );

    let supervisorUser: SessionUser | null = null;
    if (initialPriced.warnings.length > 0) {
      if (!input.supervisorPin) {
        if (initialPriced.warnings.includes('BELOW_COST')) {
          throw new DomainError(
            'BELOW_COST',
            'Diskon menyebabkan harga di bawah harga beli. Diperlukan PIN Owner untuk melanjutkan.',
          );
        }
        throw new DomainError(
          'MANUAL_OVER_LIMIT',
          'Diskon manual melebihi batas kasir. Diperlukan PIN Supervisor untuk melanjutkan.',
        );
      }
      supervisorUser = await verifySupervisorPin(input.supervisorPin, cashier.id, tx);
      if (!supervisorUser) {
        throw new DomainError('FORBIDDEN', 'PIN Supervisor tidak valid.');
      }
      if (initialPriced.warnings.includes('BELOW_COST') && supervisorUser.role !== 'OWNER') {
        throw new DomainError(
          'FORBIDDEN',
          'Override harga di bawah harga beli hanya dapat disetujui oleh Owner.',
        );
      }
    }

    const finalPriced = supervisorUser
      ? priceCart(
          {
            lines: cartLines,
            customerCategoryCode,
            manualDiscount: input.manualDiscount ?? 0,
            ppnBps: settings.ppnBps,
            override: { by: supervisorUser.name },
          },
          rules,
        )
      : initialPriced;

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
          'VALIDATION',
          `Pembayaran kurang dari total tagihan (kurang Rp ${creditShortfall.toLocaleString('id-ID')}).`,
        );
      }

      const openRecRow = (await tx.queryOne<{ open_balance: number }>(
        `SELECT COALESCE(SUM(total_amount - paid_amount), 0) AS open_balance FROM receivables WHERE customer_id = $1 AND status != 'LUNAS'`,
        [input.customerId],
      )) ?? { open_balance: 0 };

      if (openRecRow.open_balance + creditShortfall > effectiveCreditLimit) {
        throw new DomainError(
          'VALIDATION',
          `Limit piutang pelanggan terlampaui (Sisa piutang saat ini Rp ${openRecRow.open_balance.toLocaleString('id-ID')}, limit Rp ${effectiveCreditLimit.toLocaleString('id-ID')}).`,
        );
      }
    } else {
      changeDue = totalPaid - finalPriced.total;
    }

    const invoiceNo = await nextInvoiceNumber(tx);
    const nowIso = new Date().toISOString();

    const saleRes = await tx.queryOne<{ id: number }>(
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
          warnings: finalPriced.warnings,
        }),
        nowIso,
      ],
    );

    const saleId = saleRes!.id;

    for (const l of finalPriced.lines) {
      const prod = dbProducts.get(l.productId!)!;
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
          l.lineTotal,
        ],
      );

      await postStockMovement(
        {
          productId: prod.id,
          qty: -l.qty,
          type: 'SALE_OUT',
          refType: 'Sale',
          refId: invoiceNo,
          note: `Penjualan ${invoiceNo}`,
          actorId: cashier.id,
        },
        tx,
      );
    }

    // Record payments and corresponding append-only finance entries
    let remainingChange = changeDue;
    const primaryScope = finalPriced.lines.some((l) => l.productCategory === 'UNIT')
      ? 'Penjualan Unit'
      : 'Penjualan Sparepart';

    for (const pay of input.payments) {
      if (pay.amount <= 0) continue;
      await tx.execute(
        `INSERT INTO sale_payments (sale_id, method, amount, reference, created_at) VALUES ($1, $2, $3, $4, $5)`,
        [saleId, pay.method, pay.amount, pay.reference ?? null, nowIso],
      );

      let netAmount = pay.amount;
      if (pay.method === 'TUNAI' && remainingChange > 0) {
        const deduct = Math.min(netAmount, remainingChange);
        netAmount -= deduct;
        remainingChange -= deduct;
      }

      if (netAmount > 0) {
        await postFinanceEntry(
          {
            entryDate: nowIso,
            type: 'PEMASUKAN',
            category: primaryScope,
            account: paymentAccountForMethod(pay.method),
            amount: netAmount,
            description: `Penjualan ${pay.method} ${invoiceNo} — ${customerName}`,
            refType: 'Sale',
            refId: invoiceNo,
            actorId: cashier.id,
            actorName: cashier.name,
          },
          tx,
        );
      }
    }

    if (creditShortfall > 0 && input.customerId) {
      const dueDate = new Date(Date.now() + creditTermDays * 24 * 60 * 60 * 1000).toISOString();
      await tx.execute(
        `
          INSERT INTO receivables (customer_id, sale_id, invoice_no, total_amount, paid_amount, due_date, status, created_at)
          VALUES ($1, $2, $3, $4, 0, $5, 'BELUM_LUNAS', $6)
        `,
        [input.customerId, saleId, invoiceNo, creditShortfall, dueDate, nowIso],
      );
    }

    if (input.customerId) {
      const custStats = (await tx.queryOne<{
        category_code: string;
        lifetime_spend_12m: number;
        tx_count_12m: number;
      }>(
        `SELECT category_code, lifetime_spend_12m, tx_count_12m FROM customers WHERE id = $1`,
        [input.customerId],
      ))!;
      const nextSpend = custStats.lifetime_spend_12m + finalPriced.total;
      const nextCount = custStats.tx_count_12m + 1;
      const nextTier = evaluateCustomerTier({
        categoryCode: custStats.category_code,
        lifetimeSpend12m: nextSpend,
        txCount12m: nextCount,
      });
      await tx.execute(
        `UPDATE customers SET lifetime_spend_12m = $1, tx_count_12m = $2, category_code = $3 WHERE id = $4`,
        [nextSpend, nextCount, nextTier, input.customerId],
      );
    }

    if (input.heldId) {
      await tx.execute(`DELETE FROM held_carts WHERE id = $1`, [input.heldId]);
    }

    await writeAudit(
      {
        userId: cashier.id,
        userName: cashier.name,
        action: 'SALE_CREATED',
        entity: 'Sale',
        entityId: invoiceNo,
        after: { total: finalPriced.total, supervisorOverride: supervisorUser?.name ?? null },
      },
      tx,
    );

    return { saleId, invoiceNo, changeDue };
  });
}

export async function voidSale(
  saleId: number,
  reason: string,
  supervisor: { id: number; name: string },
): Promise<void> {
  await withTransaction(async (tx) => {
    const sale = await tx.queryOne<{
      id: number;
      invoice_no: string;
      shift_id: number | null;
      customer_id: number | null;
      total: number;
      status: string;
      cashier_name: string;
    }>(
      `SELECT id, invoice_no, shift_id, customer_id, total, status, cashier_name FROM sales WHERE id = $1`,
      [saleId],
    );

    if (!sale) throw new DomainError('NOT_FOUND', 'Transaksi tidak ditemukan.');
    if (sale.status !== 'SELESAI') {
      throw new DomainError('CONFLICT', 'Hanya transaksi selesai yang dapat dibatalkan (void).');
    }

    if (sale.shift_id) {
      const shift = await tx.queryOne<{ status: 'OPEN' | 'CLOSED' }>(
        `SELECT status FROM cash_shifts WHERE id = $1`,
        [sale.shift_id],
      );
      if (!shift || shift.status === 'CLOSED') {
        throw new DomainError(
          'CONFLICT',
          'Shift kasir sudah ditutup. Gunakan fitur Retur Barang untuk koreksi setelah tutup shift.',
        );
      }
    }

    const lines = await tx.query<{ product_id: number; qty: number }>(
      `SELECT product_id, qty FROM sale_lines WHERE sale_id = $1`,
      [saleId],
    );

    for (const l of lines) {
      await postStockMovement(
        {
          productId: l.product_id,
          qty: l.qty,
          type: 'RETURN_IN',
          refType: 'VoidSale',
          refId: sale.invoice_no,
          note: `Void ${sale.invoice_no}: ${reason}`,
          actorId: supervisor.id,
        },
        tx,
      );
    }

    const finEntries = await tx.query<{ account: 'KAS' | 'BANK' | 'QRIS'; amount: number }>(
      `SELECT account, amount FROM finance_entries WHERE ref_type = 'Sale' AND ref_id = $1 AND type = 'PEMASUKAN'`,
      [sale.invoice_no],
    );

    for (const fe of finEntries) {
      await postFinanceEntry(
        {
          type: 'PENGELUARAN',
          category: 'Void Transaksi',
          account: fe.account,
          amount: fe.amount,
          description: `Void ${sale.invoice_no}: ${reason}`,
          refType: 'VoidSale',
          refId: sale.invoice_no,
          actorId: supervisor.id,
          actorName: supervisor.name,
        },
        tx,
      );
    }

    // A credit sale leaves an open receivable and counts toward the customer's spend: undo both.
    const rec = await tx.queryOne<{ id: number; paid_amount: number }>(
      `SELECT id, paid_amount FROM receivables WHERE sale_id = $1`,
      [saleId],
    );
    if (rec) {
      if (rec.paid_amount > 0) {
        throw new DomainError(
          'CONFLICT',
          'Piutang transaksi ini sudah dicicil. Gunakan fitur Retur Barang.',
        );
      }
      await tx.execute(`DELETE FROM receivables WHERE id = $1`, [rec.id]);
    }
    if (sale.customer_id) {
      await tx.execute(
        `UPDATE customers SET lifetime_spend_12m = GREATEST(0, lifetime_spend_12m - $1), tx_count_12m = GREATEST(0, tx_count_12m - 1) WHERE id = $2`,
        [sale.total, sale.customer_id],
      );
    }

    await tx.execute(`UPDATE sales SET status = 'DIBATALKAN', void_reason = $1 WHERE id = $2`, [
      reason,
      saleId,
    ]);

    await upsertNotification(
      {
        type: 'VOID_RETUR',
        title: `Pembatalan Transaksi ${sale.invoice_no}`,
        message: `Transaksi senilai Rp ${sale.total.toLocaleString('id-ID')} dibatalkan dengan persetujuan ${supervisor.name}. Alasan: ${reason}`,
        linkPath: '/riwayat-transaksi',
        dedupKey: `void-sale-${saleId}`,
      },
      tx,
    );

    await writeAudit(
      {
        userId: supervisor.id,
        userName: supervisor.name,
        action: 'SALE_VOIDED',
        entity: 'Sale',
        entityId: sale.invoice_no,
        after: { reason },
      },
      tx,
    );
  });
}

export async function returnSaleItems(
  saleId: number,
  input: {
    lines: { lineId: number; qty: number }[];
    reason: string;
    refundMethod: 'TUNAI' | 'TRANSFER' | 'QRIS';
    restock: boolean;
  },
  supervisor: { id: number; name: string },
) {
  return withTransaction(async (tx) => {
    const sale = await tx.queryOne<{
      id: number;
      invoice_no: string;
      status: string;
      subtotal: number;
      discount_total: number;
      taxable: number;
      ppn: number;
      total: number;
    }>(
      `SELECT id, invoice_no, status, subtotal, discount_total, taxable, ppn, total FROM sales WHERE id = $1`,
      [saleId],
    );

    if (!sale) throw new DomainError('NOT_FOUND', 'Transaksi tidak ditemukan.');
    if (sale.status === 'DIBATALKAN' || sale.status === 'PENDING') {
      throw new DomainError('CONFLICT', 'Transaksi ini tidak dapat diretur.');
    }

    let totalRefund = 0;

    for (const reqLine of input.lines) {
      if (reqLine.qty <= 0) continue;
      const line = await tx.queryOne<{
        id: number;
        product_id: number;
        qty: number;
        returned_qty: number;
        line_total: number;
      }>(`SELECT id, product_id, qty, returned_qty, line_total FROM sale_lines WHERE id = $1 AND sale_id = $2`, [
        reqLine.lineId,
        saleId,
      ]);

      if (!line) throw new DomainError('NOT_FOUND', 'Baris penjualan tidak ditemukan.');
      if (reqLine.qty > line.qty - line.returned_qty) {
        throw new DomainError('VALIDATION', 'Jumlah retur melebihi jumlah barang terjual.');
      }

      const lineNetPerUnit = line.line_total / line.qty;
      const ppnFactor = sale.taxable > 0 ? sale.total / sale.taxable : 1;
      const refundForLine = Math.round(lineNetPerUnit * reqLine.qty * ppnFactor);
      totalRefund += refundForLine;

      await tx.execute(`UPDATE sale_lines SET returned_qty = returned_qty + $1 WHERE id = $2`, [
        reqLine.qty,
        line.id,
      ]);

      if (input.restock) {
        await postStockMovement(
          {
            productId: line.product_id,
            qty: reqLine.qty,
            type: 'RETURN_IN',
            refType: 'SaleReturn',
            refId: sale.invoice_no,
            note: `Retur ${sale.invoice_no}: ${input.reason}`,
            actorId: supervisor.id,
          },
          tx,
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
          new Date().toISOString(),
        ],
      );
    }

    if (totalRefund <= 0) {
      throw new DomainError('VALIDATION', 'Pilih minimal 1 item untuk diretur.');
    }

    const account =
      input.refundMethod === 'TUNAI'
        ? 'KAS'
        : input.refundMethod === 'QRIS'
          ? 'QRIS'
          : 'BANK';
    await postFinanceEntry(
      {
        type: 'PENGELUARAN',
        category: 'Retur Penjualan',
        account,
        amount: totalRefund,
        description: `Retur ${sale.invoice_no}: ${input.reason}`,
        refType: 'SaleReturn',
        refId: sale.invoice_no,
        actorId: supervisor.id,
        actorName: supervisor.name,
      },
      tx,
    );

    await tx.execute(`UPDATE sales SET status = 'RETUR' WHERE id = $1`, [saleId]);

    await upsertNotification(
      {
        type: 'VOID_RETUR',
        title: `Retur Barang ${sale.invoice_no}`,
        message: `Retur senilai Rp ${totalRefund.toLocaleString('id-ID')} (${input.restock ? 'kembali ke stok' : 'barang rusak'}). Alasan: ${input.reason}`,
        linkPath: '/riwayat-transaksi',
        dedupKey: `return-sale-${saleId}-${Date.now()}`,
      },
      tx,
    );

    await writeAudit(
      {
        userId: supervisor.id,
        userName: supervisor.name,
        action: 'SALE_RETURNED',
        entity: 'Sale',
        entityId: sale.invoice_no,
        after: { totalRefund, restock: input.restock, reason: input.reason },
      },
      tx,
    );

    return { totalRefund };
  });
}
