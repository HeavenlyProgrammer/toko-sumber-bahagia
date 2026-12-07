import { useCallback, useEffect, useState } from 'react';
import { AppShell } from '../components/layout/AppShell';
import { SafeImage } from '../components/ui/SafeImage';
import { useAuth } from '../context/AuthContext';
import { apiFetch, downloadAuthorizedFile } from '../lib/api';
import { formatRupiah } from '../shared/money';
import { can } from '../shared/rbac';
import { dateKeyWIB } from '../shared/time';

interface SalesReportResponse {
  revenue: number;
  cogs: number;
  grossProfit: number;
  grossMarginPct: number;
  invoiceCount: number;
  avgInvoice: number;
  topProducts: {
    id: number;
    name: string;
    sku: string;
    image_url: string | null;
    qty_sold: number;
    revenue: number;
    cogs: number;
    marginPct: number;
  }[];
  byCustomerCategory: {
    code: string;
    name: string;
    revenue: number;
    invoice_count: number;
  }[];
  byCashier: {
    cashier_id: number;
    cashier_name: string;
    avatar_url: string | null;
    invoice_count: number;
    revenue: number;
  }[];
}

export function LaporanPenjualanPage() {
  const { user } = useAuth();
  const canExport = can(user?.role, 'report:export');

  const todayKey = dateKeyWIB();
  const monthAgoKey = dateKeyWIB(new Date(Date.now() - 30 * 86400_000));

  const [startDate, setStartDate] = useState(monthAgoKey);
  const [endDate, setEndDate] = useState(todayKey);
  const [report, setReport] = useState<SalesReportResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const startIso = `${startDate}T00:00:00+07:00`;
      const endIso = `${endDate}T23:59:59+07:00`;
      const res = await apiFetch<SalesReportResponse>(
        `/api/reports/sales?start=${encodeURIComponent(startIso)}&end=${encodeURIComponent(endIso)}`,
      );
      setReport(res);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const handleExportXlsx = async () => {
    const startIso = `${startDate}T00:00:00+07:00`;
    const endIso = `${endDate}T23:59:59+07:00`;
    await downloadAuthorizedFile(
      `/api/sales/export.xlsx?start=${encodeURIComponent(startIso)}&end=${encodeURIComponent(endIso)}`,
      `laporan-penjualan-${startDate}-sd-${endDate}.xlsx`,
    );
  };

  return (
    <AppShell bodyBg="bg-warm-canvas">
      <main className="flex-1 p-6 lg:p-8 pb-24 lg:pb-8 flex flex-col gap-6 min-w-0">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-headline text-[22px] font-bold text-on-surface">Laporan Penjualan &amp; Analitik</h1>
            <p className="text-[13px] text-text-muted">
              Analisis omzet, HPP (COGS), margin laba kotor, produk terlaris, kontribusi kategori pelanggan, dan performa kasir
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 no-print">
            <div className="flex items-center gap-2 bg-surface border border-border-subtle rounded px-3 py-1.5">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                aria-label="Tanggal mulai"
                className="text-[13px] border-0 p-0 focus:ring-0 tabular-nums"
              />
              <span className="text-text-muted text-[12px]">s/d</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                aria-label="Tanggal selesai"
                className="text-[13px] border-0 p-0 focus:ring-0 tabular-nums"
              />
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 bg-surface text-on-surface border border-border-subtle rounded px-3.5 py-2 text-[13px] font-semibold hover:bg-surface-subtle"
            >
              <span className="material-symbols-outlined text-[18px]">picture_as_pdf</span>
              <span>Ekspor PDF</span>
            </button>
            {canExport && (
              <button
                type="button"
                onClick={handleExportXlsx}
                className="inline-flex items-center gap-1.5 bg-primary text-on-primary rounded px-4 py-2 text-[13px] font-semibold hover:bg-on-primary-soft"
              >
                <span className="material-symbols-outlined text-[18px]">table_view</span>
                <span>Ekspor XLSX</span>
              </button>
            )}
          </div>
        </div>

        {/* 4 KPI Cards */}
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Omzet Penjualan</span>
            <span className="text-[26px] font-bold text-primary tabular-nums">
              {formatRupiah(report?.revenue ?? 0)}
            </span>
            <span className="text-[12px] text-text-muted">Penjualan bersih periode terpilih</span>
          </article>
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">HPP (COGS)</span>
            <span className="text-[26px] font-bold text-on-surface tabular-nums">
              {formatRupiah(report?.cogs ?? 0)}
            </span>
            <span className="text-[12px] text-text-muted">Modal barang terjual bersih retur</span>
          </article>
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Laba Kotor</span>
            <span className="text-[26px] font-bold text-success-text tabular-nums">
              {formatRupiah(report?.grossProfit ?? 0)}
            </span>
            <span className="text-[12px] text-success-text tabular-nums">
              Margin kotor: {(report?.grossMarginPct ?? 0).toFixed(1).replace('.', ',')}%
            </span>
          </article>
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Jumlah Invoice</span>
            <span className="text-[26px] font-bold text-on-surface tabular-nums">
              {report?.invoiceCount ?? 0}
            </span>
            <span className="text-[12px] text-text-muted tabular-nums">
              Rata-rata: {formatRupiah(report?.avgInvoice ?? 0)} / struk
            </span>
          </article>
        </section>

        {/* Top Products Table */}
        <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-semibold text-on-surface">Produk Terlaris Berdasarkan Omzet</h2>
            <span className="text-[12px] text-text-muted">Top {report?.topProducts.length ?? 0} SKU</span>
          </div>
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-text-muted text-[12px] font-medium">
                  <th scope="col" className="pb-3 pr-4">Produk</th>
                  <th scope="col" className="pb-3 pr-4">SKU</th>
                  <th scope="col" className="pb-3 pr-4">Qty Terjual</th>
                  <th scope="col" className="pb-3 pr-4">Omzet</th>
                  <th scope="col" className="pb-3 text-right">Margin Kotor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[13px] text-text-muted">
                      Menyusun laporan penjualan...
                    </td>
                  </tr>
                ) : (report?.topProducts ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[13px] text-text-muted">
                      Belum ada data penjualan pada rentang tanggal ini.
                    </td>
                  </tr>
                ) : (
                  (report?.topProducts ?? []).map((p) => (
                    <tr key={p.id} className="hover:bg-surface-subtle">
                      <td className="py-3 pr-4">
                        <div className="flex items-center gap-3">
                          <SafeImage
                            src={p.image_url}
                            alt={p.name}
                            className="w-10 h-8 rounded object-cover border border-border-subtle shrink-0"
                          />
                          <span className="text-[14px] font-semibold text-on-surface">{p.name}</span>
                        </div>
                      </td>
                      <td className="py-3 pr-4 text-[13px] text-text-muted tabular-nums">{p.sku}</td>
                      <td className="py-3 pr-4 text-[13px] font-semibold text-on-surface tabular-nums">
                        {p.qty_sold} unit
                      </td>
                      <td className="py-3 pr-4 text-[14px] font-bold text-primary tabular-nums">
                        {formatRupiah(p.revenue)}
                      </td>
                      <td className="py-3 text-right tabular-nums">
                        <span className="px-2.5 py-0.5 rounded-full bg-success-soft text-success-text text-[12px] font-semibold">
                          {p.marginPct.toFixed(1).replace('.', ',')}%
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Bottom Grid: By Customer Category & By Cashier */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
            <h2 className="text-[16px] font-semibold text-on-surface">Penjualan per Kategori Pelanggan</h2>
            <div className="flex flex-col gap-3">
              {(report?.byCustomerCategory ?? []).length === 0 ? (
                <p className="text-[13px] text-text-muted py-4 text-center">Belum ada transaksi pelanggan.</p>
              ) : (
                (report?.byCustomerCategory ?? []).map((cat) => {
                  const pct = report && report.revenue > 0 ? Math.round((cat.revenue / report.revenue) * 100) : 0;
                  return (
                    <div key={cat.code} className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between text-[13px]">
                        <span className="font-semibold text-on-surface">
                          {cat.name} <span className="text-[11px] font-normal text-text-muted">({cat.invoice_count}x)</span>
                        </span>
                        <span className="font-semibold text-on-surface tabular-nums">
                          {formatRupiah(cat.revenue)} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-surface-subtle overflow-hidden">
                        <div className="h-full bg-primary rounded-full" style={{ width: `${Math.min(100, pct)}%` }} />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
            <h2 className="text-[16px] font-semibold text-on-surface">Performa Penjualan per Kasir</h2>
            <div className="divide-y divide-border-subtle">
              {(report?.byCashier ?? []).length === 0 ? (
                <p className="text-[13px] text-text-muted py-4 text-center">Belum ada aktivitas kasir.</p>
              ) : (
                (report?.byCashier ?? []).map((c) => (
                  <div key={c.cashier_id} className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <SafeImage src={c.avatar_url} alt={c.cashier_name} kind="avatar" className="w-9 h-9 rounded-full" />
                      <div>
                        <p className="text-[14px] font-semibold text-on-surface">{c.cashier_name}</p>
                        <p className="text-[12px] text-text-muted tabular-nums">{c.invoice_count} invoice selesai</p>
                      </div>
                    </div>
                    <span className="text-[14px] font-bold text-primary tabular-nums">{formatRupiah(c.revenue)}</span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </main>
    </AppShell>
  );
}
