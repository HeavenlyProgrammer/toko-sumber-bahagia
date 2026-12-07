import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { Modal } from '../components/ui/Modal';
import { SafeImage } from '../components/ui/SafeImage';
import { useAuth } from '../context/AuthContext';
import { apiFetch, ApiError } from '../lib/api';
import { formatRupiah } from '../shared/money';
import { can } from '../shared/rbac';
import { formatWIB } from '../shared/time';

interface StockItem {
  id: number;
  sku: string;
  name: string;
  categoryCode: string;
  categoryName: string;
  onHand: number;
  minStock: number;
  buyPrice: number;
  sellPrice: number;
  imageUrl: string | null;
  status: 'AMAN' | 'MENIPIS' | 'HABIS';
}

interface StockMovementRow {
  id: number;
  product_id: number;
  product_name: string;
  sku: string;
  qty: number;
  type: string;
  note: string | null;
  actor_name: string | null;
  created_at: string;
}

export function StokPage() {
  const { user } = useAuth();
  const canAdjust = can(user?.role, 'stock:adjust');
  const canOpname = can(user?.role, 'stock:opname');

  const [summary, setSummary] = useState({ totalSku: 0, lowStockCount: 0, outOfStockCount: 0 });
  const [items, setItems] = useState<StockItem[]>([]);
  const [movements, setMovements] = useState<StockMovementRow[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [catFilter, setCatFilter] = useState('SEMUA');

  const [adjustOpen, setAdjustOpen] = useState(false);
  const [selectedProdId, setSelectedProdId] = useState<number>(0);
  const [moveType, setMoveType] = useState<'PURCHASE_IN' | 'ADJUSTMENT'>('PURCHASE_IN');
  const [moveQty, setMoveQty] = useState('5');
  const [moveNote, setMoveNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [sumRes, movRes] = await Promise.all([
        apiFetch<{ summary: typeof summary; items: StockItem[] }>('/api/stock/summary'),
        apiFetch<{ movements: StockMovementRow[] }>('/api/stock/movements'),
      ]);
      setSummary(sumRes.summary);
      setItems(sumRes.items);
      setMovements(movRes.movements);
      if (sumRes.items[0] && !selectedProdId) {
        setSelectedProdId(sumRes.items[0].id);
      }
    } catch {
      // ignore
    }
  }, [selectedProdId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const categories = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) map.set(item.categoryCode, item.categoryName);
    return Array.from(map.entries());
  }, [items]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items
      .filter((i) => (catFilter === 'SEMUA' ? true : i.categoryCode === catFilter))
      .filter((i) => {
        if (!q) return true;
        return i.name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q);
      });
  }, [items, catFilter, searchQuery]);

  const handlePostMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiFetch('/api/stock/movements', {
        method: 'POST',
        body: JSON.stringify({
          productId: selectedProdId,
          qty: Number.parseInt(moveQty, 10),
          type: moveType,
          note: moveNote || undefined,
        }),
      });
      setAdjustOpen(false);
      setMoveNote('');
      await loadData();
    } catch (err) {
      setFeedback(err instanceof ApiError ? err.message : 'Gagal memperbarui stok.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell bodyBg="bg-warm-canvas">
      <main className="flex-1 p-6 lg:p-8 pb-24 lg:pb-8 flex flex-col gap-6 min-w-0">
        {/* Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-headline text-[22px] font-bold text-on-surface">Manajemen Stok</h1>
            <p className="text-[13px] text-text-muted">
              Pantau jumlah unit sepeda, suku cadang, dan aksesoris gudang
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="inline-flex items-center gap-2 bg-surface text-on-surface border border-border-subtle rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-surface-subtle"
            >
              <span className="material-symbols-outlined text-[18px]">history</span>
              <span>Riwayat Mutasi</span>
            </button>
            {canOpname && (
              <Link
                to="/stok/opname"
                className="inline-flex items-center gap-2 bg-surface text-on-surface border border-border-subtle rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-surface-subtle transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  fact_check
                </span>
                <span>Stok Opname</span>
              </Link>
            )}
            {canAdjust && (
              <button
                type="button"
                onClick={() => setAdjustOpen(true)}
                className="inline-flex items-center gap-2 bg-primary text-on-primary rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-on-primary-soft transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  add
                </span>
                <span>Tambah Stok</span>
              </button>
            )}
          </div>
        </div>

        {/* Summary Cards */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex items-center justify-between h-full">
            <div>
              <p className="text-[13px] text-text-muted">Total Item Produk</p>
              <p className="text-[28px] leading-[34px] font-bold text-on-surface tabular-nums mt-1">
                {summary.totalSku} SKU
              </p>
            </div>
            <span className="w-12 h-12 rounded-full bg-primary-soft text-primary inline-flex items-center justify-center">
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                inventory_2
              </span>
            </span>
          </article>

          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex items-center justify-between h-full">
            <div>
              <p className="text-[13px] text-text-muted">Stok Menipis</p>
              <p className="text-[28px] leading-[34px] font-bold text-warning-text tabular-nums mt-1">
                {summary.lowStockCount} SKU
              </p>
            </div>
            <span className="w-12 h-12 rounded-full bg-warning-soft text-warning-text inline-flex items-center justify-center">
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                warning
              </span>
            </span>
          </article>

          <article className="bg-surface rounded-lg p-5 border border-highlight shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex items-center justify-between h-full">
            <div>
              <div className="flex items-center gap-2">
                <p className="text-[13px] text-text-muted">Stok Habis</p>
                <span className="bg-highlight text-on-highlight px-2 py-0.5 rounded-full text-[11px] font-semibold">
                  Restok
                </span>
              </div>
              <p className="text-[28px] leading-[34px] font-bold text-highlight tabular-nums mt-1">
                {summary.outOfStockCount} SKU
              </p>
            </div>
            <span className="w-12 h-12 rounded-full bg-highlight-soft text-highlight inline-flex items-center justify-center">
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                error
              </span>
            </span>
          </article>
        </section>

        {/* Stock Table Card */}
        <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="relative w-full sm:w-80">
              <span
                className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted text-[16px] pointer-events-none"
                aria-hidden="true"
              >
                search
              </span>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari produk atau SKU..."
                className="w-full rounded-full border border-border-subtle bg-surface pl-10 pr-4 py-2 text-[14px] text-on-surface placeholder:text-text-muted focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </div>
            <div className="flex items-center gap-2">
              <select
                value={catFilter}
                onChange={(e) => setCatFilter(e.target.value)}
                aria-label="Filter kategori"
                className="rounded border border-border-subtle bg-surface px-3.5 py-2 text-[13px] text-on-surface-subtle focus:border-primary focus:ring-1 focus:ring-primary"
              >
                <option value="SEMUA">Semua Kategori</option>
                {categories.map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-text-muted text-[12px] font-medium">
                  <th scope="col" className="pb-3 pr-4">Produk</th>
                  <th scope="col" className="pb-3 pr-4">SKU</th>
                  <th scope="col" className="pb-3 pr-4">Kategori</th>
                  <th scope="col" className="pb-3 pr-4">Stok</th>
                  <th scope="col" className="pb-3 pr-4">Min. Stok</th>
                  <th scope="col" className="pb-3 pr-4">Harga Beli</th>
                  <th scope="col" className="pb-3 pr-4">Harga Jual</th>
                  <th scope="col" className="pb-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {filtered.map((item) => (
                  <tr key={item.id} className="hover:bg-surface-subtle transition-colors">
                    <td className="py-3.5 pr-4">
                      <div className="flex items-center gap-3">
                        <SafeImage
                          src={item.imageUrl}
                          alt={item.name}
                          className="w-11 h-9 rounded object-cover border border-border-subtle shrink-0"
                        />
                        <span className="text-[14px] font-semibold text-on-surface">{item.name}</span>
                      </div>
                    </td>
                    <td className="py-3.5 pr-4 tabular-nums text-[13px] text-text-muted">{item.sku}</td>
                    <td className="py-3.5 pr-4 text-[13px] text-on-surface-subtle">{item.categoryName}</td>
                    <td className="py-3.5 pr-4 tabular-nums font-semibold text-[14px]">{item.onHand}</td>
                    <td className="py-3.5 pr-4 tabular-nums text-[13px] text-text-muted">{item.minStock}</td>
                    <td className="py-3.5 pr-4 tabular-nums text-[13px] text-on-surface-subtle">
                      {formatRupiah(item.buyPrice)}
                    </td>
                    <td className="py-3.5 pr-4 tabular-nums font-semibold text-[14px] text-on-surface">
                      {formatRupiah(item.sellPrice)}
                    </td>
                    <td className="py-3.5">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-semibold ${
                          item.status === 'AMAN'
                            ? 'bg-success-soft text-success-text'
                            : item.status === 'MENIPIS'
                              ? 'bg-warning-soft text-warning-text'
                              : 'bg-danger-soft text-danger-text'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            item.status === 'AMAN'
                              ? 'bg-success'
                              : item.status === 'MENIPIS'
                                ? 'bg-warning'
                                : 'bg-danger'
                          }`}
                        />
                        {item.status === 'AMAN' ? 'Aman' : item.status === 'MENIPIS' ? 'Menipis' : 'Habis'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      {/* Tambah / Penyesuaian Stok Modal */}
      <Modal
        open={adjustOpen}
        onClose={() => setAdjustOpen(false)}
        title="Tambah / Penyesuaian Stok Gudang"
        subtitle="Setiap perubahan stok tercatat permanen dalam buku besar mutasi."
      >
        <form onSubmit={handlePostMovement} className="flex flex-col gap-4">
          {feedback && <p className="text-[13px] text-danger-text">{feedback}</p>}
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-on-surface-subtle">Produk</span>
            <select
              value={selectedProdId}
              onChange={(e) => setSelectedProdId(Number(e.target.value))}
              className="rounded border border-border-subtle px-3 py-2 text-[14px]"
            >
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.sku}) — Stok: {i.onHand}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Jenis Mutasi</span>
              <select
                value={moveType}
                onChange={(e) => setMoveType(e.target.value as 'PURCHASE_IN' | 'ADJUSTMENT')}
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              >
                <option value="PURCHASE_IN">Stok Masuk</option>
                <option value="ADJUSTMENT">Penyesuaian (+/-)</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Jumlah (+/-)</span>
              <input
                type="number"
                value={moveQty}
                onChange={(e) => setMoveQty(e.target.value)}
                required
                className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums"
              />
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-on-surface-subtle">Catatan</span>
            <input
              type="text"
              value={moveNote}
              onChange={(e) => setMoveNote(e.target.value)}
              placeholder="Contoh: Restok rak display"
              className="rounded border border-border-subtle px-3 py-2 text-[14px]"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAdjustOpen(false)}
              className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded bg-primary text-on-primary text-[13px] font-semibold"
            >
              {submitting ? 'Menyimpan...' : 'Catat Mutasi'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Mutasi Stok Ledger Modal */}
      <Modal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title="Riwayat Mutasi Stok (Ledger)"
        maxWidth="max-w-2xl"
      >
        <div className="flex flex-col gap-2 max-h-96 overflow-y-auto">
          {movements.map((m) => (
            <div
              key={m.id}
              className="p-3 rounded bg-warm-canvas border border-border-subtle flex items-center justify-between gap-3 text-[13px]"
            >
              <div>
                <p className="font-semibold text-on-surface">
                  {m.product_name} <span className="text-text-muted font-normal">({m.sku})</span>
                </p>
                <p className="text-[11px] text-text-muted">
                  {m.type} · {m.note || '-'} · {m.actor_name || 'Sistem'} · {formatWIB(m.created_at)}
                </p>
              </div>
              <span
                className={`font-bold tabular-nums ${
                  m.qty >= 0 ? 'text-success-text' : 'text-danger-text'
                }`}
              >
                {m.qty > 0 ? `+${m.qty}` : m.qty}
              </span>
            </div>
          ))}
        </div>
      </Modal>
    </AppShell>
  );
}
