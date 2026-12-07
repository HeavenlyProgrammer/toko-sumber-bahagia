import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { Modal } from '../components/ui/Modal';
import { useAuth } from '../context/AuthContext';
import { apiFetch, ApiError, downloadAuthorizedFile } from '../lib/api';
import { formatRupiah } from '../shared/money';
import { can } from '../shared/rbac';
import { formatWIB } from '../shared/time';

interface SaleRow {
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
  status: 'SELESAI' | 'RETUR_SEBAGIAN' | 'DIBATALKAN' | string;
  void_reason: string | null;
  payment_methods: string | null;
  created_at: string;
}

interface HeldCartRow {
  id: number;
  ref_code: string;
  cashier_name: string;
  customer_name: string;
  items: { productId: number; qty: number }[];
  created_at: string;
}

interface SaleLineDetail {
  id: number;
  product_id: number;
  product_name: string;
  sku: string;
  qty: number;
  returned_qty: number;
  unit_price: number;
  line_total: number;
}

export function RiwayatTransaksiPage() {
  const { user } = useAuth();
  const canDirectVoid = can(user?.role, 'sale:void');
  const canDirectReturn = can(user?.role, 'sale:return');
  const canExport = can(user?.role, 'report:export');

  const [sales, setSales] = useState<SaleRow[]>([]);
  const [heldCarts, setHeldCarts] = useState<HeldCartRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('SEMUA');
  const [cashierFilter, setCashierFilter] = useState('SEMUA');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  // Void Modal
  const [voidTarget, setVoidTarget] = useState<SaleRow | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidPin, setVoidPin] = useState('');

  // Return Modal
  const [returnTarget, setReturnTarget] = useState<SaleRow | null>(null);
  const [returnLines, setReturnLines] = useState<SaleLineDetail[]>([]);
  const [returnQtyMap, setReturnQtyMap] = useState<Record<number, number>>({});
  const [returnReason, setReturnReason] = useState('');
  const [refundMethod, setRefundMethod] = useState<'TUNAI' | 'TRANSFER' | 'QRIS'>('TUNAI');
  const [restock, setRestock] = useState(true);
  const [returnPin, setReturnPin] = useState('');

  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ sales: SaleRow[]; heldCarts: HeldCartRow[] }>('/api/sales');
      setSales(res.sales);
      setHeldCarts(res.heldCarts);
    } catch {
      setFeedback({ type: 'error', text: 'Gagal memuat riwayat transaksi.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const cashiers = useMemo(() => {
    return Array.from(new Set(sales.map((s) => s.cashier_name))).sort();
  }, [sales]);

  const filteredSales = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sales
      .filter((s) => (statusFilter === 'SEMUA' ? true : s.status === statusFilter))
      .filter((s) => (cashierFilter === 'SEMUA' ? true : s.cashier_name === cashierFilter))
      .filter((s) => {
        if (!q) return true;
        return (
          s.invoice_no.toLowerCase().includes(q) ||
          s.customer_name.toLowerCase().includes(q) ||
          s.cashier_name.toLowerCase().includes(q)
        );
      });
  }, [sales, statusFilter, cashierFilter, searchQuery]);

  const handleVoidSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/sales/${voidTarget.id}/void`, {
        method: 'POST',
        body: JSON.stringify({
          reason: voidReason,
          supervisorPin: !canDirectVoid ? voidPin : undefined,
        }),
      });
      setVoidTarget(null);
      setVoidReason('');
      setVoidPin('');
      setFeedback({
        type: 'success',
        text: `Invoice ${voidTarget.invoice_no} berhasil dibatalkan (Void). Stok dan jurnal kas otomatis disesuaikan.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal membatalkan transaksi.' });
    } finally {
      setSubmitting(false);
    }
  };

  const openReturnModal = async (s: SaleRow) => {
    setReturnTarget(s);
    setReturnLines([]);
    setReturnQtyMap({});
    setReturnReason('');
    setReturnPin('');
    setRefundMethod('TUNAI');
    setRestock(true);
    try {
      const detail = await apiFetch<{ lines: SaleLineDetail[] }>(`/api/sales/${s.id}`);
      setReturnLines(detail.lines);
      const map: Record<number, number> = {};
      detail.lines.forEach((l) => {
        map[l.id] = 0;
      });
      setReturnQtyMap(map);
    } catch {
      setFeedback({ type: 'error', text: 'Gagal memuat item invoice untuk retur.' });
      setReturnTarget(null);
    }
  };

  const handleReturnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnTarget) return;
    const chosen = Object.entries(returnQtyMap)
      .map(([lineId, qty]) => ({ lineId: Number(lineId), qty }))
      .filter((x) => x.qty > 0);
    if (chosen.length === 0) {
      setFeedback({ type: 'error', text: 'Pilih minimal 1 item dengan jumlah retur > 0.' });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/sales/${returnTarget.id}/return`, {
        method: 'POST',
        body: JSON.stringify({
          lines: chosen,
          reason: returnReason,
          refundMethod,
          restock,
          supervisorPin: !canDirectReturn ? returnPin : undefined,
        }),
      });
      setReturnTarget(null);
      setFeedback({
        type: 'success',
        text: `Retur barang untuk invoice ${returnTarget.invoice_no} berhasil diproses.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal memproses retur.' });
    } finally {
      setSubmitting(false);
    }
  };

  const statusBadge = (status: string) => {
    if (status === 'SELESAI') {
      return <span className="px-2.5 py-0.5 rounded-full bg-success-soft text-success-text text-[11px] font-semibold">Selesai</span>;
    }
    if (status === 'RETUR_SEBAGIAN' || status === 'RETUR') {
      return <span className="px-2.5 py-0.5 rounded-full bg-warning-soft text-warning-text text-[11px] font-semibold">Retur</span>;
    }
    return <span className="px-2.5 py-0.5 rounded-full bg-danger-soft text-danger-text text-[11px] font-semibold">Dibatalkan</span>;
  };

  return (
    <AppShell bodyBg="bg-warm-canvas">
      <main className="flex-1 p-6 lg:p-8 pb-24 lg:pb-8 flex flex-col gap-6 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-headline text-[22px] font-bold text-on-surface">Riwayat Transaksi &amp; Retur</h1>
            <p className="text-[13px] text-text-muted">
              Lacak semua invoice kasir, keranjang ditahan (Hold), cetak ulang struk 80mm, retur barang, dan pembatalan (Void)
            </p>
          </div>
          {canExport && (
            <button
              type="button"
              onClick={() =>
                downloadAuthorizedFile('/api/sales/export.xlsx', 'riwayat-transaksi-sumber-bahagia.xlsx')
              }
              className="inline-flex items-center gap-2 bg-surface text-on-surface border border-border-subtle rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-surface-subtle transition-colors"
            >
              <span className="material-symbols-outlined text-[18px]">download</span>
              <span>Ekspor XLSX</span>
            </button>
          )}
        </div>

        {feedback && (
          <div
            className={`rounded-lg px-4 py-3 text-[13px] flex items-center justify-between ${
              feedback.type === 'error'
                ? 'bg-danger-soft text-danger-text border border-danger/30'
                : 'bg-success-soft text-success-text border border-success/30'
            }`}
          >
            <span>{feedback.text}</span>
            <button type="button" onClick={() => setFeedback(null)} className="underline text-[12px]">
              Tutup
            </button>
          </div>
        )}

        {/* Held Carts Section */}
        {heldCarts.length > 0 && (
          <section className="bg-surface rounded-lg p-5 border border-highlight/50 shadow-[0_4px_20px_-2px_rgba(217,3,104,0.06)] flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-highlight" />
              <h2 className="text-[15px] font-semibold text-on-surface">
                Transaksi Ditahan / Pending ({heldCarts.length})
              </h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {heldCarts.map((h) => (
                <div
                  key={h.id}
                  className="p-3.5 rounded-lg bg-warm-canvas border border-border-subtle flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-on-surface tabular-nums">{h.ref_code}</p>
                    <p className="text-[12px] text-text-muted truncate">
                      {h.customer_name} · Kasir: {h.cashier_name}
                    </p>
                    <p className="text-[11px] text-text-muted tabular-nums">
                      {h.items.reduce((s, i) => s + i.qty, 0)} item · {formatWIB(h.created_at)}
                    </p>
                  </div>
                  <Link
                    to={`/kasir?heldId=${h.id}`}
                    className="bg-primary text-on-primary rounded px-3.5 py-1.5 text-[12px] font-semibold hover:bg-on-primary-soft shrink-0"
                  >
                    Lanjut
                  </Link>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Main Sales Table */}
        <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { key: 'SEMUA', label: 'Semua Status' },
                  { key: 'SELESAI', label: 'Selesai' },
                  { key: 'RETUR_SEBAGIAN', label: 'Retur' },
                  { key: 'DIBATALKAN', label: 'Dibatalkan' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  className={`px-3.5 py-2 rounded-full text-[12px] font-semibold ${
                    statusFilter === tab.key
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface-subtle text-on-surface-subtle hover:bg-border-subtle'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
              <select
                value={cashierFilter}
                onChange={(e) => setCashierFilter(e.target.value)}
                aria-label="Filter Kasir"
                className="rounded-full border border-border-subtle bg-surface px-3.5 py-2 text-[12px] font-semibold text-on-surface-subtle"
              >
                <option value="SEMUA">Semua Kasir</option>
                {cashiers.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari No. Invoice, pelanggan, atau kasir..."
              className="w-full sm:w-80 rounded-full border border-border-subtle px-4 py-2 text-[13px]"
            />
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-text-muted text-[12px] font-medium">
                  <th scope="col" className="pb-3 pr-4">No. Invoice &amp; Waktu</th>
                  <th scope="col" className="pb-3 pr-4">Pelanggan</th>
                  <th scope="col" className="pb-3 pr-4">Kasir &amp; Metode</th>
                  <th scope="col" className="pb-3 pr-4">Total</th>
                  <th scope="col" className="pb-3 pr-4">Status</th>
                  <th scope="col" className="pb-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[13px] text-text-muted">
                      Memuat riwayat transaksi...
                    </td>
                  </tr>
                ) : filteredSales.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[13px] text-text-muted">
                      Tidak ada transaksi sesuai filter.
                    </td>
                  </tr>
                ) : (
                  filteredSales.map((s) => (
                    <tr key={s.id} className="hover:bg-surface-subtle transition-colors">
                      <td className="py-3.5 pr-4 tabular-nums">
                        <p className="text-[13px] font-semibold text-on-surface">{s.invoice_no}</p>
                        <p className="text-[11px] text-text-muted">{formatWIB(s.created_at)}</p>
                      </td>
                      <td className="py-3.5 pr-4">
                        <p className="text-[13px] font-medium text-on-surface">{s.customer_name}</p>
                        <p className="text-[11px] text-text-muted">{s.customer_category_code}</p>
                      </td>
                      <td className="py-3.5 pr-4">
                        <p className="text-[13px] text-on-surface-subtle">{s.cashier_name}</p>
                        <p className="text-[11px] text-text-muted">{s.payment_methods || 'TEMPO / KREDIT'}</p>
                      </td>
                      <td className="py-3.5 pr-4 tabular-nums">
                        <p className="text-[14px] font-bold text-on-surface">{formatRupiah(s.total)}</p>
                        {s.discount_total > 0 && (
                          <p className="text-[11px] text-success-text">Hemat {formatRupiah(s.discount_total)}</p>
                        )}
                      </td>
                      <td className="py-3.5 pr-4">
                        {statusBadge(s.status)}
                        {s.void_reason && <p className="text-[11px] text-danger-text mt-1">{s.void_reason}</p>}
                      </td>
                      <td className="py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Link
                            to={`/struk/${s.id}`}
                            className="px-2.5 py-1.5 rounded border border-border-subtle text-[12px] font-semibold text-on-surface hover:bg-surface-subtle"
                          >
                            Struk
                          </Link>
                          {s.status !== 'DIBATALKAN' && (
                            <button
                              type="button"
                              onClick={() => openReturnModal(s)}
                              className="px-2.5 py-1.5 rounded border border-border-subtle text-[12px] font-semibold text-warning-text hover:bg-warning-soft"
                            >
                              Retur
                            </button>
                          )}
                          {s.status === 'SELESAI' && (
                            <button
                              type="button"
                              onClick={() => {
                                setVoidTarget(s);
                                setVoidReason('');
                                setVoidPin('');
                              }}
                              className="px-2.5 py-1.5 rounded border border-border-subtle text-[12px] font-semibold text-danger-text hover:bg-danger-soft"
                            >
                              Void
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      {/* Void Modal */}
      <Modal
        open={Boolean(voidTarget)}
        onClose={() => setVoidTarget(null)}
        title={voidTarget ? `Batalkan Transaksi (Void): ${voidTarget.invoice_no}` : ''}
        subtitle="Stok akan dikembalikan utuh dan jurnal kas pembalik akan dicatat otomatis."
      >
        {voidTarget && (
          <form onSubmit={handleVoidSubmit} className="flex flex-col gap-3.5">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Alasan Pembatalan</span>
              <input
                type="text"
                required
                minLength={3}
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Misal: Pelanggan batal beli / salah input item"
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              />
            </label>
            {!canDirectVoid && (
              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-medium text-highlight">
                  PIN Supervisor (Owner / Admin)
                </span>
                <input
                  type="password"
                  required
                  inputMode="numeric"
                  value={voidPin}
                  onChange={(e) => setVoidPin(e.target.value)}
                  placeholder="Masukkan PIN Supervisor"
                  className="rounded border border-highlight px-3 py-2 text-[14px]"
                />
              </label>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded bg-danger text-white text-[13px] font-semibold"
              >
                {submitting ? 'Memproses...' : 'Konfirmasi Void'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Return Modal */}
      <Modal
        open={Boolean(returnTarget)}
        onClose={() => setReturnTarget(null)}
        title={returnTarget ? `Retur Barang: ${returnTarget.invoice_no}` : ''}
        subtitle={returnTarget ? `Pelanggan: ${returnTarget.customer_name}` : ''}
        maxWidth="max-w-2xl"
      >
        {returnTarget && (
          <form onSubmit={handleReturnSubmit} className="flex flex-col gap-4">
            <div className="divide-y divide-border-subtle border-y border-border-subtle max-h-60 overflow-y-auto">
              {returnLines.map((line) => {
                const maxReturn = Math.max(0, line.qty - line.returned_qty);
                return (
                  <div key={line.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[13px] font-semibold text-on-surface">{line.product_name}</p>
                      <p className="text-[12px] text-text-muted tabular-nums">
                        Dibeli: {line.qty} · Sudah diretur: {line.returned_qty} · Sisa bisa retur: {maxReturn}
                      </p>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={maxReturn}
                      disabled={maxReturn === 0}
                      value={returnQtyMap[line.id] ?? 0}
                      onChange={(e) =>
                        setReturnQtyMap((prev) => ({
                          ...prev,
                          [line.id]: Math.min(maxReturn, Math.max(0, Number.parseInt(e.target.value || '0', 10))),
                        }))
                      }
                      className="w-24 rounded border border-border-subtle px-2.5 py-1.5 text-[13px] tabular-nums"
                    />
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-medium text-on-surface-subtle">Metode Pengembalian Dana</span>
                <select
                  value={refundMethod}
                  onChange={(e) => setRefundMethod(e.target.value as 'TUNAI' | 'TRANSFER' | 'QRIS')}
                  className="rounded border border-border-subtle px-3 py-2 text-[14px]"
                >
                  <option value="TUNAI">Tunai Laci Kasir</option>
                  <option value="TRANSFER">Transfer Bank</option>
                  <option value="QRIS">Dompet QRIS</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-medium text-on-surface-subtle">Alasan Retur</span>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder="Misal: Ukuran frame kurang sesuai"
                  className="rounded border border-border-subtle px-3 py-2 text-[14px]"
                />
              </label>
            </div>

            <label className="inline-flex items-center gap-2 text-[13px] text-on-surface-subtle cursor-pointer">
              <input
                type="checkbox"
                checked={restock}
                onChange={(e) => setRestock(e.target.checked)}
                className="rounded border-border-subtle text-primary"
              />
              <span>Masukkan kembali barang retur ke stok jual (kondisi layak jual)</span>
            </label>

            {!canDirectReturn && (
              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-medium text-highlight">PIN Supervisor (Owner / Admin)</span>
                <input
                  type="password"
                  required
                  inputMode="numeric"
                  value={returnPin}
                  onChange={(e) => setReturnPin(e.target.value)}
                  placeholder="Masukkan PIN Supervisor"
                  className="rounded border border-highlight px-3 py-2 text-[14px]"
                />
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReturnTarget(null)}
                className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded bg-primary text-on-primary text-[13px] font-semibold"
              >
                {submitting ? 'Memproses...' : 'Proses Retur Barang'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </AppShell>
  );
}
