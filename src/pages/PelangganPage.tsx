import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppShell } from '../components/layout/AppShell';
import { Modal } from '../components/ui/Modal';
import { useAuth } from '../context/AuthContext';
import { apiFetch, ApiError } from '../lib/api';
import { formatRupiah, parseRupiahInput } from '../shared/money';
import { can } from '../shared/rbac';
import { formatWIB } from '../shared/time';

interface CustomerRow {
  id: number;
  name: string;
  phone: string;
  code: string | null;
  category_code: string;
  category_name: string;
  base_discount_bps: number;
  discount_scope: string;
  credit_term_days: number;
  credit_limit: number;
  credit_limit_override: number | null;
  lifetime_spend_12m: number;
  tx_count_12m: number;
  open_receivable: number;
  created_at: string;
}

interface ReceivableRow {
  id: number;
  customer_id: number;
  customer_name: string;
  category_code: string;
  sale_id: number;
  invoice_no: string;
  total_amount: number;
  paid_amount: number;
  due_date: string;
  status: 'BELUM_LUNAS' | 'LUNAS' | 'TERLAMBAT';
}

interface CategoryRuleRow {
  code: string;
  name: string;
  kind: string;
  base_discount_bps: number;
  scope: string;
  credit_term_days: number;
  credit_limit: number;
}

interface CustomerHistoryData {
  sales: { id: number; invoice_no: string; total: number; paid_amount: number; status: string; created_at: string }[];
  receivables: ReceivableRow[];
}

export function PelangganPage() {
  const { user } = useAuth();
  const canWrite = can(user?.role, 'customer:write');
  const canWriteFinance = can(user?.role, 'finance:write');

  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [receivables, setReceivables] = useState<ReceivableRow[]>([]);
  const [categories, setCategories] = useState<CategoryRuleRow[]>([]);
  const [summary, setSummary] = useState({
    totalCustomers: 0,
    memberAndLoyalty: 0,
    b2bCount: 0,
    totalOpenReceivable: 0,
  });

  const [activeCategory, setActiveCategory] = useState('SEMUA');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  // Form Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerRow | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [categoryCode, setCategoryCode] = useState('MEMBER');
  const [limitOverride, setLimitOverride] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // History Modal
  const [historyTarget, setHistoryTarget] = useState<CustomerRow | null>(null);
  const [historyData, setHistoryData] = useState<CustomerHistoryData | null>(null);

  // Settle Receivable Modal
  const [settleTarget, setSettleTarget] = useState<ReceivableRow | null>(null);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleAccount, setSettleAccount] = useState<'KAS' | 'BANK' | 'QRIS'>('BANK');
  const [settleNote, setSettleNote] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        customers: CustomerRow[];
        receivables: ReceivableRow[];
        categories: CategoryRuleRow[];
        summary: {
          totalCustomers: number;
          memberAndLoyalty: number;
          b2bCount: number;
          totalOpenReceivable: number;
        };
      }>('/api/customers');
      setCustomers(res.customers);
      setReceivables(res.receivables);
      setCategories(res.categories);
      setSummary(res.summary);
    } catch {
      setFeedback({ type: 'error', text: 'Gagal memuat data pelanggan.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return customers
      .filter((c) => (activeCategory === 'SEMUA' ? true : c.category_code === activeCategory))
      .filter((c) => {
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          (c.code && c.code.toLowerCase().includes(q)) ||
          c.category_name.toLowerCase().includes(q)
        );
      });
  }, [customers, activeCategory, searchQuery]);

  const openCreateModal = () => {
    setEditing(null);
    setName('');
    setPhone('');
    setCode('');
    setCategoryCode('MEMBER');
    setLimitOverride('');
    setFormOpen(true);
  };

  const openEditModal = (c: CustomerRow) => {
    setEditing(c);
    setName(c.name);
    setPhone(c.phone);
    setCode(c.code ?? '');
    setCategoryCode(c.category_code);
    setLimitOverride(c.credit_limit_override !== null ? String(c.credit_limit_override) : '');
    setFormOpen(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const payload = {
        name,
        phone,
        code: code.trim() || null,
        categoryCode,
        creditLimitOverride: limitOverride.trim() ? parseRupiahInput(limitOverride) : null,
      };
      if (editing) {
        await apiFetch(`/api/customers/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setFeedback({ type: 'success', text: `Data pelanggan ${name} berhasil diperbarui.` });
      } else {
        await apiFetch('/api/customers', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setFeedback({ type: 'success', text: `Pelanggan ${name} berhasil didaftarkan.` });
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal menyimpan pelanggan.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleEvaluateTiers = async () => {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ upgraded?: number }>('/api/customers/evaluate-tiers', { method: 'POST' });
      setFeedback({
        type: 'success',
        text: `Evaluasi tier loyalitas selesai (${res.upgraded ?? 0} pelanggan naik level).`,
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal mengevaluasi tier.' });
    } finally {
      setSubmitting(false);
    }
  };

  const openHistory = async (c: CustomerRow) => {
    setHistoryTarget(c);
    setHistoryData(null);
    try {
      const res = await apiFetch<CustomerHistoryData>(`/api/customers/${c.id}/history`);
      setHistoryData(res);
    } catch {
      setHistoryData({ sales: [], receivables: [] });
    }
  };

  const openSettle = (r: ReceivableRow) => {
    setSettleTarget(r);
    const rem = Math.max(0, r.total_amount - r.paid_amount);
    setSettleAmount(String(rem));
    setSettleAccount('BANK');
    setSettleNote(`Pelunasan piutang ${r.invoice_no}`);
  };

  const handleSettleReceivable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleTarget) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiFetch('/api/finance/settlements', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'PIUTANG',
          id: settleTarget.id,
          amount: parseRupiahInput(settleAmount),
          account: settleAccount,
          note: settleNote || undefined,
        }),
      });
      setSettleTarget(null);
      setFeedback({
        type: 'success',
        text: `Pelunasan piutang ${settleTarget.invoice_no} berhasil dibukukan.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal mencatat pelunasan.' });
    } finally {
      setSubmitting(false);
    }
  };

  const categoryBadge = (c: CustomerRow) => {
    if (c.category_code === 'PLATINUM' || c.category_code === 'GOLD') {
      return 'bg-warning-soft text-warning-text';
    }
    if (['BENGKEL', 'RESELLER', 'INSTANSI'].includes(c.category_code)) {
      return 'bg-primary-soft text-on-primary-soft';
    }
    if (c.category_code === 'KOMUNITAS' || c.category_code === 'KARYAWAN') {
      return 'bg-highlight-soft text-highlight';
    }
    return 'bg-surface-subtle text-on-surface-subtle';
  };

  return (
    <AppShell bodyBg="bg-warm-canvas">
      <main className="flex-1 p-6 lg:p-8 pb-24 lg:pb-8 flex flex-col gap-6 min-w-0">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-headline text-[22px] font-bold text-on-surface">Pelanggan &amp; Kategori Member</h1>
            <p className="text-[13px] text-text-muted">
              Kelola 11 kategori diskon otomatis, tier loyalitas, limit kredit B2B, dan pelunasan piutang tempo
            </p>
          </div>
          {canWrite && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleEvaluateTiers}
                disabled={submitting}
                className="inline-flex items-center gap-2 bg-surface text-on-surface border border-border-subtle rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-surface-subtle transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  workspace_premium
                </span>
                <span>Evaluasi Tier Otomatis</span>
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-2 bg-primary text-on-primary rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-on-primary-soft transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  person_add
                </span>
                <span>Tambah Pelanggan</span>
              </button>
            </div>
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

        {/* 4 Summary Cards */}
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Total Pelanggan Terdaftar</span>
            <span className="text-[28px] font-bold text-on-surface tabular-nums">{summary.totalCustomers}</span>
            <span className="text-[12px] text-text-muted">Basis pelanggan aktif toko</span>
          </article>
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Member &amp; Loyalitas</span>
            <span className="text-[28px] font-bold text-on-surface tabular-nums">{summary.memberAndLoyalty}</span>
            <span className="text-[12px] text-success-text">Member, Silver, Gold, Platinum</span>
          </article>
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Mitra B2B &amp; Komunitas</span>
            <span className="text-[28px] font-bold text-on-surface tabular-nums">{summary.b2bCount}</span>
            <span className="text-[12px] text-text-muted">Bengkel, Reseller, Instansi, Klub</span>
          </article>
          <article className="bg-surface rounded-lg p-5 border border-highlight shadow-[0_4px_20px_-2px_rgba(217,3,104,0.08)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Total Piutang Tempo</span>
            <span className="text-[28px] font-bold text-highlight tabular-nums">
              {formatRupiah(summary.totalOpenReceivable)}
            </span>
            <span className="text-[12px] text-text-muted">Tagihan kredit pelanggan aktif</span>
          </article>
        </section>

        {/* Customer Table */}
        <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveCategory('SEMUA')}
                className={`px-3 py-1.5 rounded-full text-[12px] font-semibold transition-colors ${
                  activeCategory === 'SEMUA'
                    ? 'bg-primary text-on-primary'
                    : 'bg-surface-subtle text-on-surface-subtle hover:bg-border-subtle'
                }`}
              >
                Semua ({customers.length})
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.code}
                  type="button"
                  onClick={() => setActiveCategory(cat.code)}
                  className={`px-3 py-1.5 rounded-full text-[12px] font-semibold transition-colors ${
                    activeCategory === cat.code
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface-subtle text-on-surface-subtle hover:bg-border-subtle'
                  }`}
                >
                  {cat.code}
                </button>
              ))}
            </div>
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
                placeholder="Cari nama, telepon, atau kode..."
                className="w-full rounded-full border border-border-subtle bg-surface pl-10 pr-4 py-2 text-[14px] text-on-surface placeholder:text-text-muted focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </div>
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-text-muted text-[12px] font-medium">
                  <th scope="col" className="pb-3 pr-4">Pelanggan</th>
                  <th scope="col" className="pb-3 pr-4">Kategori &amp; Diskon</th>
                  <th scope="col" className="pb-3 pr-4">Belanja 12 Bln</th>
                  <th scope="col" className="pb-3 pr-4">Limit &amp; Termin</th>
                  <th scope="col" className="pb-3 pr-4">Piutang</th>
                  <th scope="col" className="pb-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[13px] text-text-muted">
                      Memuat daftar pelanggan...
                    </td>
                  </tr>
                ) : filteredCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[13px] text-text-muted">
                      Tidak ada pelanggan sesuai filter.
                    </td>
                  </tr>
                ) : (
                  filteredCustomers.map((c) => {
                    const effectiveLimit = c.credit_limit_override ?? c.credit_limit;
                    return (
                      <tr key={c.id} className="hover:bg-surface-subtle transition-colors">
                        <td className="py-3.5 pr-4">
                          <p className="text-[14px] font-semibold text-on-surface">{c.name}</p>
                          <p className="text-[12px] text-text-muted tabular-nums">
                            {c.phone} {c.code ? `· ${c.code}` : ''}
                          </p>
                        </td>
                        <td className="py-3.5 pr-4">
                          <span className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${categoryBadge(c)}`}>
                            {c.category_name}
                          </span>
                          <p className="text-[11px] text-text-muted mt-1 tabular-nums">
                            Diskon {(c.base_discount_bps / 100).toFixed(1).replace('.0', '')}% ({c.discount_scope})
                          </p>
                        </td>
                        <td className="py-3.5 pr-4 tabular-nums">
                          <p className="text-[13px] font-semibold text-on-surface">
                            {formatRupiah(c.lifetime_spend_12m)}
                          </p>
                          <p className="text-[11px] text-text-muted">{c.tx_count_12m} transaksi</p>
                        </td>
                        <td className="py-3.5 pr-4 tabular-nums text-[12px] text-on-surface-subtle">
                          {effectiveLimit > 0 ? (
                            <>
                              <p className="font-medium">{formatRupiah(effectiveLimit)}</p>
                              <p className="text-text-muted">Tempo {c.credit_term_days} hari</p>
                            </>
                          ) : (
                            <span className="text-text-muted">Tunai</span>
                          )}
                        </td>
                        <td className="py-3.5 pr-4 tabular-nums text-[13px] font-semibold">
                          <span className={c.open_receivable > 0 ? 'text-highlight' : 'text-on-surface-subtle'}>
                            {formatRupiah(c.open_receivable)}
                          </span>
                        </td>
                        <td className="py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openHistory(c)}
                              className="px-2.5 py-1.5 rounded border border-border-subtle text-[12px] text-on-surface-subtle hover:bg-surface-subtle"
                            >
                              Riwayat
                            </button>
                            {canWrite && (
                              <button
                                type="button"
                                onClick={() => openEditModal(c)}
                                className="px-3 py-1.5 rounded border border-border-subtle text-[12px] font-semibold text-on-surface hover:bg-surface-subtle"
                              >
                                Ubah
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Receivables Table */}
        <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-semibold text-on-surface">Daftar Piutang Pelanggan (Tempo)</h2>
            <span className="text-[12px] text-text-muted tabular-nums">
              {receivables.filter((r) => r.status !== 'LUNAS').length} tagihan aktif
            </span>
          </div>
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-text-muted text-[12px] font-medium">
                  <th scope="col" className="pb-3 pr-4">Invoice</th>
                  <th scope="col" className="pb-3 pr-4">Pelanggan</th>
                  <th scope="col" className="pb-3 pr-4">Jatuh Tempo</th>
                  <th scope="col" className="pb-3 pr-4">Sisa Tagihan</th>
                  <th scope="col" className="pb-3 pr-4">Status</th>
                  <th scope="col" className="pb-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {receivables.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-[13px] text-text-muted">
                      Belum ada catatan piutang tempo.
                    </td>
                  </tr>
                ) : (
                  receivables.map((r) => {
                    const remaining = Math.max(0, r.total_amount - r.paid_amount);
                    return (
                      <tr key={r.id} className="hover:bg-surface-subtle transition-colors">
                        <td className="py-3 pr-4 text-[13px] font-semibold text-on-surface tabular-nums">
                          {r.invoice_no}
                        </td>
                        <td className="py-3 pr-4 text-[13px] text-on-surface-subtle">
                          {r.customer_name} <span className="text-[11px] text-text-muted">({r.category_code})</span>
                        </td>
                        <td className="py-3 pr-4 text-[13px] text-text-muted tabular-nums">
                          {formatWIB(r.due_date, 'date')}
                        </td>
                        <td className="py-3 pr-4 tabular-nums">
                          <p className="text-[13px] font-bold text-on-surface">{formatRupiah(remaining)}</p>
                          <p className="text-[11px] text-text-muted">Total {formatRupiah(r.total_amount)}</p>
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                              r.status === 'LUNAS'
                                ? 'bg-success-soft text-success-text'
                                : r.status === 'TERLAMBAT'
                                  ? 'bg-danger-soft text-danger-text'
                                  : 'bg-warning-soft text-warning-text'
                            }`}
                          >
                            {r.status === 'LUNAS' ? 'Lunas' : r.status === 'TERLAMBAT' ? 'Terlambat' : 'Belum Lunas'}
                          </span>
                        </td>
                        <td className="py-3 text-right">
                          {canWriteFinance && remaining > 0 ? (
                            <button
                              type="button"
                              onClick={() => openSettle(r)}
                              className="bg-primary text-on-primary rounded px-3.5 py-1.5 text-[12px] font-semibold hover:bg-on-primary-soft"
                            >
                              Catat Pelunasan
                            </button>
                          ) : (
                            <span className="text-[12px] font-semibold text-success-text">Lunas</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      {/* Add/Edit Customer Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `Ubah Pelanggan: ${editing.name}` : 'Tambah Pelanggan Baru'}
      >
        <form onSubmit={handleSaveCustomer} className="flex flex-col gap-3.5">
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-on-surface-subtle">Nama Lengkap / Instansi / Bengkel</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded border border-border-subtle px-3 py-2 text-[14px]"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">No. Telepon / WhatsApp</span>
              <input
                type="text"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Kode Member / Pelanggan (Opsional)</span>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Misal: MBR-008"
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              />
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-on-surface-subtle">Kategori Pelanggan</span>
            <select
              value={categoryCode}
              onChange={(e) => setCategoryCode(e.target.value)}
              className="rounded border border-border-subtle px-3 py-2 text-[14px]"
            >
              {categories.map((cat) => (
                <option key={cat.code} value={cat.code}>
                  {cat.name} — Diskon {(cat.base_discount_bps / 100).toFixed(1).replace('.0', '')}%
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-on-surface-subtle">
              Override Limit Kredit Khusus (Rp, kosongkan untuk ikuti default kategori)
            </span>
            <input
              type="text"
              inputMode="numeric"
              value={limitOverride}
              onChange={(e) => setLimitOverride(e.target.value.replace(/[^\d]/g, ''))}
              placeholder="Opsional"
              className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded bg-primary text-on-primary text-[13px] font-semibold"
            >
              {submitting ? 'Menyimpan...' : 'Simpan Pelanggan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Customer History Modal */}
      <Modal
        open={Boolean(historyTarget)}
        onClose={() => setHistoryTarget(null)}
        title={historyTarget ? `Riwayat Belanja: ${historyTarget.name}` : ''}
        subtitle={historyTarget ? `${historyTarget.category_name} · ${historyTarget.phone}` : ''}
        maxWidth="max-w-2xl"
      >
        {historyData ? (
          <div className="flex flex-col gap-4 max-h-96 overflow-y-auto">
            {historyData.sales.length === 0 ? (
              <p className="text-[13px] text-text-muted py-4 text-center">Belum ada transaksi tercatat.</p>
            ) : (
              <div className="divide-y divide-border-subtle border-y border-border-subtle">
                {historyData.sales.map((s) => (
                  <div key={s.id} className="py-2.5 flex items-center justify-between text-[13px]">
                    <div>
                      <p className="font-semibold text-on-surface tabular-nums">{s.invoice_no}</p>
                      <p className="text-[12px] text-text-muted">{formatWIB(s.created_at)}</p>
                    </div>
                    <div className="text-right tabular-nums">
                      <p className="font-semibold text-on-surface">{formatRupiah(s.total)}</p>
                      <p className="text-[11px] text-text-muted">{s.status}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <p className="text-[13px] text-text-muted py-6 text-center">Memuat riwayat...</p>
        )}
      </Modal>

      {/* Settle Receivable Modal */}
      <Modal
        open={Boolean(settleTarget)}
        onClose={() => setSettleTarget(null)}
        title={settleTarget ? `Pelunasan Piutang: ${settleTarget.invoice_no}` : ''}
        subtitle={
          settleTarget
            ? `${settleTarget.customer_name} · Sisa tagihan ${formatRupiah(
                Math.max(0, settleTarget.total_amount - settleTarget.paid_amount),
              )}`
            : ''
        }
      >
        {settleTarget && (
          <form onSubmit={handleSettleReceivable} className="flex flex-col gap-3.5">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Nominal Diterima (Rp)</span>
              <input
                type="text"
                inputMode="numeric"
                required
                value={settleAmount}
                onChange={(e) => setSettleAmount(e.target.value.replace(/[^\d]/g, ''))}
                className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Masuk ke Akun</span>
              <select
                value={settleAccount}
                onChange={(e) => setSettleAccount(e.target.value as 'KAS' | 'BANK' | 'QRIS')}
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              >
                <option value="BANK">Transfer Bank (BCA Toko)</option>
                <option value="KAS">Kas Tunai Laci</option>
                <option value="QRIS">Dompet QRIS</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Keterangan</span>
              <input
                type="text"
                value={settleNote}
                onChange={(e) => setSettleNote(e.target.value)}
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSettleTarget(null)}
                className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded bg-primary text-on-primary text-[13px] font-semibold"
              >
                {submitting ? 'Menyimpan...' : 'Simpan Pelunasan'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </AppShell>
  );
}
