import * as XLSX from 'xlsx';
import { db } from '../db';
import { lastWeekRangeWIB, todayRangeWIB, yesterdayRangeWIB } from '../../shared/time';
import { syncOverdueReceivables } from './notifications';

function calcPercentChange(
  current: number,
  previous: number,
): { percent: number; direction: 'up' | 'down' | 'flat' } {
  if (previous <= 0) {
    return current > 0 ? { percent: 100, direction: 'up' } : { percent: 0, direction: 'flat' };
  }
  const diff = current - previous;
  const pct = Math.round((Math.abs(diff) / previous) * 1000) / 10;
  return {
    percent: pct,
    direction: diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat',
  };
}

export async function getDashboardStats(now: Date = new Date()) {
  await syncOverdueReceivables();
  const today = todayRangeWIB(now);
  const yesterday = yesterdayRangeWIB(now);
  const lastWeek = lastWeekRangeWIB(now);

  const sumFinance = async (
    type: 'PEMASUKAN' | 'PENGELUARAN',
    start: Date,
    end: Date,
  ): Promise<number> => {
    const row = await db.queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM finance_entries WHERE type = $1 AND entry_date >= $2 AND entry_date <= $3`,
      [type, start.toISOString(), end.toISOString()],
    );
    return row?.total ?? 0;
  };

  const [incomeToday, incomeYesterday, incomeLastWeek, expenseToday, expenseYesterday, expenseLastWeek] =
    await Promise.all([
      sumFinance('PEMASUKAN', today.start, today.end),
      sumFinance('PEMASUKAN', yesterday.start, yesterday.end),
      sumFinance('PEMASUKAN', lastWeek.start, lastWeek.end),
      sumFinance('PENGELUARAN', today.start, today.end),
      sumFinance('PENGELUARAN', yesterday.start, yesterday.end),
      sumFinance('PENGELUARAN', lastWeek.start, lastWeek.end),
    ]);

  const [soldQtyRow, returnedQtyRow, heldRows, recentSales, recentHeld] = await Promise.all([
    db.queryOne<{ qty: number }>(
      `SELECT COALESCE(SUM(sl.qty - sl.returned_qty), 0) AS qty FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id WHERE s.status IN ('SELESAI', 'RETUR')`,
    ),
    db.queryOne<{ qty: number }>(
      `SELECT COALESCE(SUM(sl.returned_qty), 0) AS qty FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id WHERE s.status != 'DIBATALKAN'`,
    ),
    db.query<{ items_json: string }>(`SELECT items_json FROM held_carts`),
    db.query<{
      id: number;
      invoice_no: string;
      cashier_name: string;
      customer_name: string;
      status: string;
      total: number;
      created_at: string;
    }>(`
      SELECT id, invoice_no, cashier_name, customer_name, status, total, created_at
      FROM sales
      ORDER BY created_at DESC
      LIMIT 8
    `),
    db.query<{
      id: number;
      ref_code: string;
      cashier_name: string;
      customer_name: string;
      created_at: string;
    }>(`SELECT id, ref_code, cashier_name, customer_name, created_at FROM held_carts ORDER BY created_at DESC LIMIT 3`),
  ]);

  const soldQty = soldQtyRow?.qty ?? 0;
  const returnQty = returnedQtyRow?.qty ?? 0;
  const pendingQty = heldRows.reduce((acc, row) => {
    try {
      const items = JSON.parse(row.items_json) as { qty: number }[];
      return acc + items.reduce((s, i) => s + (i.qty || 0), 0);
    } catch {
      return acc;
    }
  }, 0);

  const totalDonut = Math.max(1, soldQty + returnQty + pendingQty);
  const soldPct = Math.round((soldQty / totalDonut) * 100);
  const returnPct = Math.round((returnQty / totalDonut) * 100);
  const pendingPct = Math.max(0, 100 - soldPct - returnPct);

  const combinedRecent = [
    ...recentHeld.map((h) => ({
      id: -h.id,
      invoiceNo: h.ref_code,
      cashierName: h.cashier_name,
      customerName: h.customer_name,
      status: 'PENDING',
      total: 0,
      createdAt: h.created_at,
    })),
    ...recentSales.map((s) => ({
      id: s.id,
      invoiceNo: s.invoice_no,
      cashierName: s.cashier_name,
      customerName: s.customer_name,
      status: s.status,
      total: s.total,
      createdAt: s.created_at,
    })),
  ]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 8);

  // 6-month revenue series for area chart
  const WIB_MS = 7 * 60 * 60 * 1000;
  const wibNow = new Date(now.getTime() + WIB_MS);
  const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const revenueSeries: { month: string; current: number; lastYear: number }[] = [];

  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(wibNow.getUTCFullYear(), wibNow.getUTCMonth() - i, 1));
    const mStart = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 0, 0, 0, 0) - WIB_MS);
    const mEnd = new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0) - WIB_MS - 1,
    );
    const curRow = await db.queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(total), 0) AS total FROM sales WHERE status IN ('SELESAI', 'RETUR') AND created_at >= $1 AND created_at <= $2`,
      [mStart.toISOString(), mEnd.toISOString()],
    );

    const lyStart = new Date(
      Date.UTC(d.getUTCFullYear() - 1, d.getUTCMonth(), 1, 0, 0, 0, 0) - WIB_MS,
    );
    const lyEnd = new Date(
      Date.UTC(d.getUTCFullYear() - 1, d.getUTCMonth() + 1, 1, 0, 0, 0, 0) - WIB_MS - 1,
    );
    const lyRow = await db.queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(total), 0) AS total FROM sales WHERE status IN ('SELESAI', 'RETUR') AND created_at >= $1 AND created_at <= $2`,
      [lyStart.toISOString(), lyEnd.toISOString()],
    );

    revenueSeries.push({
      month: BULAN[d.getUTCMonth()],
      current: curRow?.total ?? 0,
      lastYear: lyRow?.total ?? 0,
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
      pendingQty,
    },
    recentTransactions: combinedRecent,
    revenueSeries,
  };
}

export async function getSalesReport(range: { start?: string; end?: string }) {
  const startIso = range.start
    ? new Date(range.start).toISOString()
    : new Date(Date.now() - 30 * 86400_000).toISOString();
  const endIso = range.end ? new Date(range.end).toISOString() : new Date().toISOString();

  const [summary, cogsRow, topProducts, byCustomerCategory, byCashier] = await Promise.all([
    db.queryOne<{ revenue: number; invoice_count: number }>(
      `
        SELECT
          COALESCE(SUM(total), 0) AS revenue,
          COUNT(*) AS invoice_count
        FROM sales
        WHERE status IN ('SELESAI', 'RETUR') AND created_at >= $1 AND created_at <= $2
      `,
      [startIso, endIso],
    ),
    db.queryOne<{ cogs: number }>(
      `
        SELECT COALESCE(SUM((sl.qty - sl.returned_qty) * sl.cogs_unit), 0) AS cogs
        FROM sale_lines sl
        JOIN sales s ON s.id = sl.sale_id
        WHERE s.status IN ('SELESAI', 'RETUR') AND s.created_at >= $1 AND s.created_at <= $2
      `,
      [startIso, endIso],
    ),
    db.query<{
      id: number;
      name: string;
      sku: string;
      image_url: string | null;
      qty_sold: number;
      revenue: number;
      cogs: number;
    }>(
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
      [startIso, endIso],
    ),
    db.query<{ code: string; name: string; revenue: number; invoice_count: number }>(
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
      [startIso, endIso],
    ),
    db.query<{
      cashier_id: number;
      cashier_name: string;
      avatar_url: string | null;
      invoice_count: number;
      revenue: number;
    }>(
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
      [startIso, endIso],
    ),
  ]);

  const revenue = summary?.revenue ?? 0;
  const invoiceCount = summary?.invoice_count ?? 0;
  const cogs = cogsRow?.cogs ?? 0;
  const grossProfit = revenue - cogs;
  const grossMarginPct = revenue > 0 ? Math.round((grossProfit / revenue) * 1000) / 10 : 0;

  return {
    revenue,
    cogs,
    grossProfit,
    grossMarginPct,
    invoiceCount,
    avgInvoice: invoiceCount > 0 ? Math.round(revenue / invoiceCount) : 0,
    topProducts: topProducts.map((p) => ({
      ...p,
      marginPct: p.revenue > 0 ? Math.round(((p.revenue - p.cogs) / p.revenue) * 1000) / 10 : 0,
    })),
    byCustomerCategory,
    byCashier,
  };
}

export async function buildSalesWorkbookBuffer(filters: {
  start?: string;
  end?: string;
  status?: string;
}): Promise<Buffer> {
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (filters.start) {
    params.push(new Date(filters.start).toISOString());
    clauses.push(`s.created_at >= $${params.length}`);
  }
  if (filters.end) {
    params.push(new Date(filters.end).toISOString());
    clauses.push(`s.created_at <= $${params.length}`);
  }
  if (filters.status && filters.status !== 'SEMUA') {
    params.push(filters.status);
    clauses.push(`s.status = $${params.length}`);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.query<Record<string, unknown>>(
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
    params,
  );

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Laporan Penjualan');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
