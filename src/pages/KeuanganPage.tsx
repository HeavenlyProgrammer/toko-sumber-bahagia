import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { Modal } from '../components/ui/Modal';
import { useAuth } from '../context/AuthContext';
import { apiFetch, ApiError } from '../lib/api';
import { formatRupiah, parseRupiahInput } from '../shared/money';
import { can } from '../shared/rbac';
import { dateKeyWIB, formatWIB } from '../shared/time';

interface FinanceOverview {
  netProfit: number;
  totalIncome: number;
  incomeCount: number;
  totalExpense: number;
  cogs: number;
  openReceivableAmount: number;
  openReceivableCount: number;
  accountBalances: { KAS: number; BANK: number; QRIS: number };
  cashFlow: { label: string; income: number; expense: number }[];
}

interface FinanceEntry {
  id: number;
  entry_date: string;
  type: 'PEMASUKAN' | 'PENGELUARAN';
  category: string;
  account: 'KAS' | 'BANK' | 'QRIS';
  amount: number;
  description: string;
  ref_type: string | null;
  ref_id: string | null;
  actor_name: string | null;
  is_reversed: number;
  created_at: string;
}

export function KeuanganPage() {
  const { user } = useAuth();
  const canWrite = can(user?.role, 'finance:write');

  const [overview, setOverview] = useState<FinanceOverview | null>(null);
  const [entries, setEntries] = useState<FinanceEntry[]>([]);
  const [typeFilter, setTypeFilter] = useState<'SEMUA' | 'PEMASUKAN' | 'PENGELUARAN'>('SEMUA');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  // Add Entry Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [entryType, setEntryType] = useState<'PEMASUKAN' | 'PENGELUARAN'>('PENGELUARAN');
  const [category, setCategory] = useState('Operasional Toko');
  const [account, setAccount] = useState<'KAS' | 'BANK' | 'QRIS'>('KAS');
  const [amountText, setAmountText] = useState('');
  const [description, setDescription] = useState('');
  const [entryDate, setEntryDate] = useState(dateKeyWIB());
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, ent] = await Promise.all([
        apiFetch<FinanceOverview>('/api/finance/overview'),
        apiFetch<{ entries: FinanceEntry[] }>('/api/finance/entries'),
      ]);
      setOverview(ov);
      setEntries(ent.entries);
    } catch {
      setFeedback({ type: 'error', text: 'Gagal memuat ringkasan keuangan.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries
      .filter((e) => (typeFilter === 'SEMUA' ? true : e.type === typeFilter))
      .filter((e) => {
        if (!q) return true;
        return e.description.toLowerCase().includes(q) || e.category.toLowerCase().includes(q);
      })
      .slice(0, 25);
  }, [entries, typeFilter, searchQuery]);

  const cashFlowMax = useMemo(() => {
    const vals = (overview?.cashFlow ?? []).flatMap((c) => [c.income, c.expense]);
    return Math.max(1_000_000, ...vals);
  }, [overview]);

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiFetch('/api/finance/entries', {
        method: 'POST',
        body: JSON.stringify({
          entryDate,
          type: entryType,
          category,
          account,
          amount: parseRupiahInput(amountText),
          description,
        }),
      });
      setModalOpen(false);
      setAmountText('');
      setDescription('');
      setFeedback({ type: 'success', text: 'Transaksi keuangan berhasil dibukukan.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal menyimpan transaksi.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell bodyBg="bg-warm-canvas">
      <main className="flex-1 p-6 lg:p-8 pb-24 lg:pb-8 flex flex-col gap-6 min-w-0">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-headline text-[22px] font-bold text-on-surface">Ringkasan Keuangan</h1>
            <p className="text-[13px] text-text-muted">
              Arus kas pemasukan, beban operasional, piutang tempo, dan posisi likuiditas akun Toko Sumber Bahagia
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/pemasukan-pengeluaran"
              className="inline-flex items-center gap-2 bg-surface text-on-surface border border-border-subtle rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-surface-subtle transition-colors"
            >
              <span className="material-symbols-outlined text-[18px]">menu_book</span>
              <span>Buku Besar Kas</span>
            </Link>
            {canWrite && (
              <button
                type="button"
                onClick={() => setModalOpen(true)}
                className="inline-flex items-center gap-2 bg-primary text-on-primary rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-on-primary-soft transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]">add</span>
                <span>Catat Transaksi</span>
              </button>
            )}
          </div>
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

        {/* 4 Summary Cards */}
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Laba Bersih Operasional</span>
            <span className="text-[26px] font-bold text-primary tabular-nums">
              {formatRupiah(overview?.netProfit ?? 0)}
            </span>
            <span className="text-[12px] text-success-text">Pemasukan dikurangi HPP &amp; beban</span>
          </article>
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Total Pemasukan</span>
            <span className="text-[26px] font-bold text-on-surface tabular-nums">
              {formatRupiah(overview?.totalIncome ?? 0)}
            </span>
            <span className="text-[12px] text-text-muted tabular-nums">
              {overview?.incomeCount ?? 0} entri pemasukan tercatat
            </span>
          </article>
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Total Pengeluaran</span>
            <span className="text-[26px] font-bold text-on-surface tabular-nums">
              {formatRupiah(overview?.totalExpense ?? 0)}
            </span>
            <span className="text-[12px] text-text-muted tabular-nums">
              HPP Tercatat: {formatRupiah(overview?.cogs ?? 0)}
            </span>
          </article>
          <article className="bg-surface rounded-lg p-5 border border-highlight shadow-[0_4px_20px_-2px_rgba(217,3,104,0.08)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Piutang Aktif (Tempo)</span>
            <span className="text-[26px] font-bold text-highlight tabular-nums">
              {formatRupiah(overview?.openReceivableAmount ?? 0)}
            </span>
            <span className="text-[12px] text-text-muted tabular-nums">
              {overview?.openReceivableCount ?? 0} tagihan belum lunas
            </span>
          </article>
        </section>

        {/* Cash Flow Chart & Liquidity Balances */}
        <div className="grid grid-cols-1 xl:grid-cols-[2fr_1fr] gap-6">
          <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[16px] font-semibold text-on-surface">Arus Kas Masuk vs Keluar</h2>
                <p className="text-[12px] text-text-muted">Perbandingan pemasukan dan pengeluaran per periode</p>
              </div>
              <div className="flex items-center gap-4 text-[12px]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-primary" /> Pemasukan
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-highlight" /> Pengeluaran
                </span>
              </div>
            </div>

            <div className="w-full overflow-x-auto">
              <svg viewBox="0 0 640 220" className="w-full h-52" role="img" aria-label="Grafik batang arus kas">
                {[30, 80, 130, 180].map((y, idx) => (
                  <line key={idx} x1="40" y1={y} x2="620" y2={y} stroke="#F3F4F6" strokeWidth="1" />
                ))}
                {(overview?.cashFlow ?? []).map((item, idx) => {
                  const slotW = 560 / Math.max(1, (overview?.cashFlow ?? []).length);
                  const baseX = 55 + idx * slotW;
                  const incH = Math.max(4, Math.round((item.income / cashFlowMax) * 145));
                  const expH = Math.max(4, Math.round((item.expense / cashFlowMax) * 145));
                  return (
                    <g key={item.label}>
                      <rect x={baseX} y={180 - incH} width="18" height={incH} rx="3" fill="#1B4D2E" />
                      <rect x={baseX + 22} y={180 - expH} width="18" height={expH} rx="3" fill="#D90368" />
                      <text x={baseX + 20} y="202" textAnchor="middle" fill="#6B7280" fontSize="11">
                        {item.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </section>

          <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
            <h2 className="text-[16px] font-semibold text-on-surface">Saldo per Akun Kas</h2>
            <div className="flex flex-col gap-3">
              <div className="p-4 rounded-lg bg-warm-canvas border border-border-subtle flex items-center justify-between">
                <div>
                  <p className="text-[12px] text-text-muted">Kas Tunai Laci</p>
                  <p className="text-[18px] font-bold text-on-surface tabular-nums mt-0.5">
                    {formatRupiah(overview?.accountBalances.KAS ?? 0)}
                  </p>
                </div>
                <span className="material-symbols-outlined text-primary text-[24px]">payments</span>
              </div>
              <div className="p-4 rounded-lg bg-warm-canvas border border-border-subtle flex items-center justify-between">
                <div>
                  <p className="text-[12px] text-text-muted">Rekening Bank (BCA)</p>
                  <p className="text-[18px] font-bold text-on-surface tabular-nums mt-0.5">
                    {formatRupiah(overview?.accountBalances.BANK ?? 0)}
                  </p>
                </div>
                <span className="material-symbols-outlined text-primary text-[24px]">account_balance</span>
              </div>
              <div className="p-4 rounded-lg bg-warm-canvas border border-border-subtle flex items-center justify-between">
                <div>
                  <p className="text-[12px] text-text-muted">Dompet QRIS</p>
                  <p className="text-[18px] font-bold text-on-surface tabular-nums mt-0.5">
                    {formatRupiah(overview?.accountBalances.QRIS ?? 0)}
                  </p>
                </div>
                <span className="material-symbols-outlined text-primary text-[24px]">qr_code_2</span>
              </div>
            </div>
          </section>
        </div>

        {/* Recent Financial Entries */}
        <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              {(['SEMUA', 'PEMASUKAN', 'PENGELUARAN'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={`px-3.5 py-1.5 rounded-full text-[12px] font-semibold ${
                    typeFilter === t
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface-subtle text-on-surface-subtle hover:bg-border-subtle'
                  }`}
                >
                  {t === 'SEMUA' ? 'Semua' : t === 'PEMASUKAN' ? 'Pemasukan' : 'Pengeluaran'}
                </button>
              ))}
            </div>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari keterangan atau kategori..."
              className="w-full sm:w-72 rounded-full border border-border-subtle px-4 py-2 text-[13px]"
            />
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-text-muted text-[12px] font-medium">
                  <th scope="col" className="pb-3 pr-4">Tanggal</th>
                  <th scope="col" className="pb-3 pr-4">Kategori</th>
                  <th scope="col" className="pb-3 pr-4">Keterangan</th>
                  <th scope="col" className="pb-3 pr-4">Akun</th>
                  <th scope="col" className="pb-3 text-right">Nominal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[13px] text-text-muted">
                      Memuat transaksi keuangan...
                    </td>
                  </tr>
                ) : filteredEntries.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[13px] text-text-muted">
                      Belum ada catatan transaksi keuangan.
                    </td>
                  </tr>
                ) : (
                  filteredEntries.map((entry) => (
                    <tr key={entry.id} className="hover:bg-surface-subtle transition-colors">
                      <td className="py-3 pr-4 text-[12px] text-text-muted tabular-nums whitespace-nowrap">
                        {formatWIB(entry.entry_date)}
                      </td>
                      <td className="py-3 pr-4">
                        <span className="px-2.5 py-0.5 rounded bg-surface-subtle text-[11px] font-semibold text-on-surface-subtle">
                          {entry.category}
                        </span>
                      </td>
                      <td className="py-3 pr-4 text-[13px] text-on-surface">
                        {entry.description}
                        {entry.is_reversed === 1 && (
                          <span className="ml-2 text-[11px] text-warning-text font-semibold">(Dikoreksi)</span>
                        )}
                      </td>
                      <td className="py-3 pr-4 text-[12px] font-semibold text-text-muted">{entry.account}</td>
                      <td
                        className={`py-3 text-right tabular-nums text-[14px] font-semibold whitespace-nowrap ${
                          entry.type === 'PEMASUKAN' ? 'text-success-text' : 'text-danger-text'
                        }`}
                      >
                        {entry.type === 'PEMASUKAN' ? '+' : '-'} {formatRupiah(entry.amount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Catat Transaksi Keuangan Baru">
        <form onSubmit={handleSaveEntry} className="flex flex-col gap-3.5">
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Tipe Arus Kas</span>
              <select
                value={entryType}
                onChange={(e) => setEntryType(e.target.value as 'PEMASUKAN' | 'PENGELUARAN')}
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              >
                <option value="PENGELUARAN">Pengeluaran</option>
                <option value="PEMASUKAN">Pemasukan</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Akun Kas / Bank</span>
              <select
                value={account}
                onChange={(e) => setAccount(e.target.value as 'KAS' | 'BANK' | 'QRIS')}
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              >
                <option value="KAS">Kas Tunai Laci</option>
                <option value="BANK">Transfer Bank (BCA)</option>
                <option value="QRIS">Dompet QRIS</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Kategori</span>
              <input
                type="text"
                required
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Misal: Listrik & Air, Gaji, Modal"
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Tanggal</span>
              <input
                type="date"
                required
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums"
              />
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-on-surface-subtle">Nominal (Rp)</span>
            <input
              type="text"
              inputMode="numeric"
              required
              value={amountText}
              onChange={(e) => setAmountText(e.target.value.replace(/[^\d]/g, ''))}
              className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-on-surface-subtle">Keterangan Lengkap</span>
            <input
              type="text"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Contoh: Pembayaran tagihan listrik toko bulan ini"
              className="rounded border border-border-subtle px-3 py-2 text-[14px]"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded bg-primary text-on-primary text-[13px] font-semibold"
            >
              {submitting ? 'Menyimpan...' : 'Simpan ke Buku Besar'}
            </button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
