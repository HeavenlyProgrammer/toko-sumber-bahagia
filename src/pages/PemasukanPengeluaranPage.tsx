import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppShell } from '../components/layout/AppShell';
import { Modal } from '../components/ui/Modal';
import { useAuth } from '../context/AuthContext';
import { apiFetch, ApiError } from '../lib/api';
import { formatRupiah, parseRupiahInput } from '../shared/money';
import { can } from '../shared/rbac';
import { dateKeyWIB, formatWIB } from '../shared/time';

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

export function PemasukanPengeluaranPage() {
  const { user } = useAuth();
  const canWrite = can(user?.role, 'finance:write');

  const [entries, setEntries] = useState<FinanceEntry[]>([]);
  const [accountBalances, setAccountBalances] = useState({ KAS: 0, BANK: 0, QRIS: 0 });
  const [typeFilter, setTypeFilter] = useState<'SEMUA' | 'PEMASUKAN' | 'PENGELUARAN'>('SEMUA');
  const [accountFilter, setAccountFilter] = useState<'SEMUA' | 'KAS' | 'BANK' | 'QRIS'>('SEMUA');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  // Add Entry Modal
  const [addOpen, setAddOpen] = useState(false);
  const [entryType, setEntryType] = useState<'PEMASUKAN' | 'PENGELUARAN'>('PEMASUKAN');
  const [category, setCategory] = useState('Pendapatan Lain');
  const [account, setAccount] = useState<'KAS' | 'BANK' | 'QRIS'>('KAS');
  const [amountText, setAmountText] = useState('');
  const [description, setDescription] = useState('');
  const [entryDate, setEntryDate] = useState(dateKeyWIB());
  const [submitting, setSubmitting] = useState(false);

  // Reverse Modal (append-only correction)
  const [reverseTarget, setReverseTarget] = useState<FinanceEntry | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, ent] = await Promise.all([
        apiFetch<{ accountBalances: { KAS: number; BANK: number; QRIS: number } }>('/api/finance/overview'),
        apiFetch<{ entries: FinanceEntry[] }>('/api/finance/entries'),
      ]);
      setAccountBalances(ov.accountBalances);
      setEntries(ent.entries);
    } catch {
      setFeedback({ type: 'error', text: 'Gagal memuat buku besar kas.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries
      .filter((e) => (typeFilter === 'SEMUA' ? true : e.type === typeFilter))
      .filter((e) => (accountFilter === 'SEMUA' ? true : e.account === accountFilter))
      .filter((e) => {
        if (!q) return true;
        return (
          e.description.toLowerCase().includes(q) ||
          e.category.toLowerCase().includes(q) ||
          (e.actor_name && e.actor_name.toLowerCase().includes(q))
        );
      });
  }, [entries, typeFilter, accountFilter, searchQuery]);

  const handleAddEntry = async (e: React.FormEvent) => {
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
      setAddOpen(false);
      setAmountText('');
      setDescription('');
      setFeedback({ type: 'success', text: 'Entri baru berhasil dicatat ke buku besar append-only.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal menyimpan entri.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleReverse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseTarget) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/finance/entries/${reverseTarget.id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: reverseReason }),
      });
      setReverseTarget(null);
      setReverseReason('');
      setFeedback({
        type: 'success',
        text: 'Jurnal pembalik (koreksi) berhasil dibuat tanpa menghapus riwayat lama.',
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal membuat jurnal pembalik.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell bodyBg="bg-warm-canvas">
      <main className="flex-1 p-6 lg:p-8 pb-24 lg:pb-8 flex flex-col gap-6 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-headline text-[22px] font-bold text-on-surface">Pemasukan &amp; Pengeluaran</h1>
            <p className="text-[13px] text-text-muted">
              Buku besar arus kas append-only — kesalahan entri dikoreksi via jurnal pembalik agar jejak audit tetap utuh
            </p>
          </div>
          {canWrite && (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="inline-flex items-center gap-2 bg-primary text-on-primary rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-on-primary-soft transition-colors"
            >
              <span className="material-symbols-outlined text-[18px]">add</span>
              <span>Catat Entri Kas</span>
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

        {/* 3 Account Balance Cards */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Saldo Kas Tunai Laci (KAS)</span>
            <span className="text-[26px] font-bold text-on-surface tabular-nums">
              {formatRupiah(accountBalances.KAS)}
            </span>
            <span className="text-[12px] text-text-muted">Uang fisik kasir &amp; brankas</span>
          </article>
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Saldo Rekening Bank (BANK)</span>
            <span className="text-[26px] font-bold text-primary tabular-nums">
              {formatRupiah(accountBalances.BANK)}
            </span>
            <span className="text-[12px] text-text-muted">Transfer &amp; kartu debit/kredit</span>
          </article>
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Saldo Dompet QRIS (QRIS)</span>
            <span className="text-[26px] font-bold text-on-surface tabular-nums">
              {formatRupiah(accountBalances.QRIS)}
            </span>
            <span className="text-[12px] text-text-muted">Settlement pembayaran QRIS toko</span>
          </article>
        </section>

        {/* Ledger Table */}
        <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              {(['SEMUA', 'PEMASUKAN', 'PENGELUARAN'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={`px-3.5 py-2 rounded-full text-[12px] font-semibold ${
                    typeFilter === t
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface-subtle text-on-surface-subtle hover:bg-border-subtle'
                  }`}
                >
                  {t === 'SEMUA' ? 'Semua Tipe' : t === 'PEMASUKAN' ? 'Pemasukan' : 'Pengeluaran'}
                </button>
              ))}
              <select
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value as 'SEMUA' | 'KAS' | 'BANK' | 'QRIS')}
                aria-label="Filter Akun Kas"
                className="rounded-full border border-border-subtle bg-surface px-3.5 py-2 text-[12px] font-semibold text-on-surface-subtle"
              >
                <option value="SEMUA">Semua Akun</option>
                <option value="KAS">KAS (Tunai)</option>
                <option value="BANK">BANK (Transfer)</option>
                <option value="QRIS">QRIS</option>
              </select>
            </div>

            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari kategori, deskripsi, atau petugas..."
              className="w-full sm:w-80 rounded-full border border-border-subtle px-4 py-2 text-[13px]"
            />
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-text-muted text-[12px] font-medium">
                  <th scope="col" className="pb-3 pr-4">Tanggal (WIB)</th>
                  <th scope="col" className="pb-3 pr-4">Tipe &amp; Kategori</th>
                  <th scope="col" className="pb-3 pr-4">Deskripsi</th>
                  <th scope="col" className="pb-3 pr-4">Akun</th>
                  <th scope="col" className="pb-3 pr-4">Nominal</th>
                  <th scope="col" className="pb-3 text-right">Koreksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[13px] text-text-muted">
                      Memuat buku besar...
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[13px] text-text-muted">
                      Tidak ada entri sesuai filter.
                    </td>
                  </tr>
                ) : (
                  filtered.map((entry) => (
                    <tr key={entry.id} className="hover:bg-surface-subtle transition-colors">
                      <td className="py-3.5 pr-4 text-[12px] text-text-muted tabular-nums whitespace-nowrap">
                        <p>{formatWIB(entry.entry_date)}</p>
                        <p className="text-[11px]">{entry.actor_name || 'Sistem'}</p>
                      </td>
                      <td className="py-3.5 pr-4">
                        <span
                          className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                            entry.type === 'PEMASUKAN'
                              ? 'bg-success-soft text-success-text'
                              : 'bg-danger-soft text-danger-text'
                          }`}
                        >
                          {entry.type}
                        </span>
                        <p className="text-[12px] text-on-surface-subtle mt-1">{entry.category}</p>
                      </td>
                      <td className="py-3.5 pr-4 text-[13px] text-on-surface">
                        {entry.description}
                        {entry.ref_type && (
                          <p className="text-[11px] text-text-muted">
                            Ref: {entry.ref_type} {entry.ref_id ? `#${entry.ref_id}` : ''}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 pr-4 text-[12px] font-semibold text-on-surface-subtle">{entry.account}</td>
                      <td
                        className={`py-3.5 pr-4 tabular-nums text-[14px] font-bold whitespace-nowrap ${
                          entry.type === 'PEMASUKAN' ? 'text-success-text' : 'text-danger-text'
                        }`}
                      >
                        {entry.type === 'PEMASUKAN' ? '+' : '-'} {formatRupiah(entry.amount)}
                      </td>
                      <td className="py-3.5 text-right whitespace-nowrap">
                        {entry.is_reversed === 1 ? (
                          <span className="text-[11px] font-semibold text-warning-text">Sudah Dikoreksi</span>
                        ) : entry.ref_type === 'FinanceCorrection' ? (
                          <span className="text-[11px] text-text-muted">Jurnal Pembalik</span>
                        ) : canWrite ? (
                          <button
                            type="button"
                            onClick={() => {
                              setReverseTarget(entry);
                              setReverseReason('');
                            }}
                            className="px-2.5 py-1 rounded border border-border-subtle text-[12px] font-semibold text-on-surface-subtle hover:bg-surface-subtle"
                          >
                            Koreksi
                          </button>
                        ) : (
                          <span className="text-[11px] text-text-muted">-</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      {/* Add Ledger Entry Modal */}
      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Catat Entri Kas / Bank Baru">
        <form onSubmit={handleAddEntry} className="flex flex-col gap-3.5">
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Tipe</span>
              <select
                value={entryType}
                onChange={(e) => setEntryType(e.target.value as 'PEMASUKAN' | 'PENGELUARAN')}
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              >
                <option value="PEMASUKAN">Pemasukan</option>
                <option value="PENGELUARAN">Pengeluaran</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Akun</span>
              <select
                value={account}
                onChange={(e) => setAccount(e.target.value as 'KAS' | 'BANK' | 'QRIS')}
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              >
                <option value="KAS">KAS (Tunai Laci)</option>
                <option value="BANK">BANK (Transfer)</option>
                <option value="QRIS">QRIS</option>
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
            <span className="text-[12px] font-medium text-on-surface-subtle">Keterangan</span>
            <input
              type="text"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="rounded border border-border-subtle px-3 py-2 text-[14px]"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded bg-primary text-on-primary text-[13px] font-semibold"
            >
              {submitting ? 'Menyimpan...' : 'Simpan Entri'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Reverse Entry Modal */}
      <Modal
        open={Boolean(reverseTarget)}
        onClose={() => setReverseTarget(null)}
        title="Buat Jurnal Pembalik (Koreksi)"
        subtitle={
          reverseTarget
            ? `Membalik entri ${reverseTarget.type} senilai ${formatRupiah(reverseTarget.amount)} (${reverseTarget.description})`
            : ''
        }
      >
        {reverseTarget && (
          <form onSubmit={handleReverse} className="flex flex-col gap-3.5">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Alasan Koreksi</span>
              <input
                type="text"
                required
                minLength={2}
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="Misal: Salah input nominal atau salah pilih akun"
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReverseTarget(null)}
                className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded bg-danger text-white text-[13px] font-semibold"
              >
                {submitting ? 'Membalik...' : 'Terbitkan Jurnal Pembalik'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </AppShell>
  );
}
