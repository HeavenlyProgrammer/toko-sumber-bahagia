import React, { useCallback, useEffect, useState } from 'react';
import { AppShell } from '../components/layout/AppShell';
import { Modal } from '../components/ui/Modal';
import { SafeImage } from '../components/ui/SafeImage';
import { useAuth, type StoreSettings } from '../context/AuthContext';
import { apiFetch, ApiError } from '../lib/api';
import { formatRupiah, parseRupiahInput } from '../shared/money';
import type { PricingRules } from '../shared/pricing';
import { can, type Role } from '../shared/rbac';
import { formatWIB } from '../shared/time';

interface StaffRow {
  id: number;
  name: string;
  email: string;
  role: Role;
  avatar_url: string | null;
  active: number;
  created_at: string;
}

interface AuditLogRow {
  id: number;
  user_id: number | null;
  user_name: string;
  action: string;
  entity: string;
  entity_id: string | null;
  created_at: string;
}

export function PengaturanPage() {
  const { user, refreshSession } = useAuth();
  const canWriteSettings = can(user?.role, 'settings:write');
  const canManageStaff = can(user?.role, 'staff:manage');
  const canReadAudit = can(user?.role, 'audit:read');

  const [settings, setSettings] = useState<StoreSettings | null>(null);
  const [pricingRules, setPricingRules] = useState<PricingRules | null>(null);
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  // Store Settings Form
  const [storeName, setStoreName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [ppnPct, setPpnPct] = useState('11');
  const [maxManualPct, setMaxManualPct] = useState('5');
  const [savingStore, setSavingStore] = useState(false);

  // Pricing Edit Modal
  const [pricingModalOpen, setPricingModalOpen] = useState(false);
  const [editCategories, setEditCategories] = useState<PricingRules['customerCategories']>([]);
  const [savingPricing, setSavingPricing] = useState(false);

  // Staff Modal
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffRow | null>(null);
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffRole, setStaffRole] = useState<Role>('KASIR');
  const [staffPassword, setStaffPassword] = useState('');
  const [staffPin, setStaffPin] = useState('');
  const [staffActive, setStaffActive] = useState(true);
  const [savingStaff, setSavingStaff] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [setRes, staffRes, auditRes] = await Promise.all([
        apiFetch<{ settings: StoreSettings; pricingRules: PricingRules }>('/api/settings'),
        apiFetch<{ staff: StaffRow[] }>('/api/staff'),
        canReadAudit
          ? apiFetch<{ logs: AuditLogRow[] }>('/api/audit-logs')
          : Promise.resolve({ logs: [] as AuditLogRow[] }),
      ]);
      setSettings(setRes.settings);
      setPricingRules(setRes.pricingRules);
      setStoreName(setRes.settings.storeName);
      setAddress(setRes.settings.address);
      setPhone(setRes.settings.phone);
      setPpnPct(String(setRes.settings.ppnBps / 100));
      setMaxManualPct(String(setRes.settings.maxManualDiscountBps / 100));
      setStaff(staffRes.staff);
      setAuditLogs(auditRes.logs);
    } catch {
      setFeedback({ type: 'error', text: 'Gagal memuat konfigurasi sistem.' });
    } finally {
      setLoading(false);
    }
  }, [canReadAudit]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSaveStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWriteSettings) return;
    setSavingStore(true);
    setFeedback(null);
    try {
      const ppnBps = Math.round(Number.parseFloat(ppnPct || '0') * 100);
      const maxManualDiscountBps = Math.round(Number.parseFloat(maxManualPct || '0') * 100);
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          storeName,
          address,
          phone,
          ppnBps,
          maxManualDiscountBps,
          timezone: settings?.timezone || 'Asia/Jakarta',
        }),
      });
      await refreshSession();
      await loadData();
      setFeedback({ type: 'success', text: 'Profil & pengaturan pajak toko berhasil disimpan.' });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal menyimpan pengaturan.' });
    } finally {
      setSavingStore(false);
    }
  };

  const openPricingModal = () => {
    if (!pricingRules) return;
    setEditCategories(pricingRules.customerCategories.map((c) => ({ ...c })));
    setPricingModalOpen(true);
  };

  const handleSavePricing = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPricing(true);
    setFeedback(null);
    try {
      await apiFetch('/api/settings/pricing', {
        method: 'PUT',
        body: JSON.stringify({
          customerCategories: editCategories.map((c) => ({
            code: c.code,
            baseDiscountBps: c.baseDiscountBps,
            scope: c.scope,
            creditTermDays: c.creditTermDays,
            creditLimit: c.creditLimit,
          })),
        }),
      });
      setPricingModalOpen(false);
      await refreshSession();
      await loadData();
      setFeedback({ type: 'success', text: 'Aturan diskon kategori pelanggan berhasil diperbarui.' });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal menyimpan aturan harga.' });
    } finally {
      setSavingPricing(false);
    }
  };

  const openCreateStaff = () => {
    setEditingStaff(null);
    setStaffName('');
    setStaffEmail('');
    setStaffRole('KASIR');
    setStaffPassword('');
    setStaffPin('');
    setStaffActive(true);
    setStaffModalOpen(true);
  };

  const openEditStaff = (s: StaffRow) => {
    setEditingStaff(s);
    setStaffName(s.name);
    setStaffEmail(s.email);
    setStaffRole(s.role);
    setStaffPassword('');
    setStaffPin('');
    setStaffActive(s.active === 1);
    setStaffModalOpen(true);
  };

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingStaff(true);
    setFeedback(null);
    try {
      if (editingStaff) {
        await apiFetch(`/api/staff/${editingStaff.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: staffName,
            role: staffRole,
            active: staffActive,
            ...(staffPassword.trim() ? { password: staffPassword.trim() } : {}),
            ...(staffPin.trim() ? { supervisorPin: staffPin.trim() } : {}),
          }),
        });
        setFeedback({ type: 'success', text: `Akun staf ${staffName} berhasil diperbarui.` });
      } else {
        await apiFetch('/api/staff', {
          method: 'POST',
          body: JSON.stringify({
            name: staffName,
            email: staffEmail,
            role: staffRole,
            password: staffPassword,
            ...(staffPin.trim() ? { supervisorPin: staffPin.trim() } : {}),
          }),
        });
        setFeedback({ type: 'success', text: `Akun staf ${staffName} berhasil ditambahkan.` });
      }
      setStaffModalOpen(false);
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal menyimpan data staf.' });
    } finally {
      setSavingStaff(false);
    }
  };

  return (
    <AppShell bodyBg="bg-warm-canvas">
      <main className="flex-1 p-6 lg:p-8 pb-24 lg:pb-8 flex flex-col gap-6 min-w-0">
        <div>
          <h1 className="font-headline text-[22px] font-bold text-on-surface">Pengaturan Sistem &amp; Akses RBAC</h1>
          <p className="text-[13px] text-text-muted">
            Konfigurasi profil toko untuk struk thermal 80mm, tarif PPN, aturan diskon kategori/batch, staf &amp; PIN supervisor
          </p>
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

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          {/* Profil & Pajak Toko */}
          <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
            <div className="flex items-center justify-between border-b border-border-subtle pb-3">
              <h2 className="text-[16px] font-semibold text-on-surface">Profil &amp; Pajak Toko</h2>
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded bg-surface-subtle text-text-muted">
                {settings?.timezone || 'Asia/Jakarta'} (WIB)
              </span>
            </div>

            {loading ? (
              <p className="text-[13px] text-text-muted py-4">Memuat profil toko...</p>
            ) : (
              <form onSubmit={handleSaveStore} className="flex flex-col gap-3.5">
                <label className="flex flex-col gap-1">
                  <span className="text-[12px] font-medium text-on-surface-subtle">Nama Toko (Header Struk)</span>
                  <input
                    type="text"
                    required
                    disabled={!canWriteSettings}
                    value={storeName}
                    onChange={(e) => setStoreName(e.target.value)}
                    className="rounded border border-border-subtle px-3 py-2 text-[14px] disabled:bg-surface-subtle"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[12px] font-medium text-on-surface-subtle">Alamat Toko</span>
                  <input
                    type="text"
                    required
                    disabled={!canWriteSettings}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="rounded border border-border-subtle px-3 py-2 text-[14px] disabled:bg-surface-subtle"
                  />
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-[12px] font-medium text-on-surface-subtle">Telepon Struk</span>
                    <input
                      type="text"
                      required
                      disabled={!canWriteSettings}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums disabled:bg-surface-subtle"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[12px] font-medium text-on-surface-subtle">Tarif PPN (%)</span>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      max={50}
                      required
                      disabled={!canWriteSettings}
                      value={ppnPct}
                      onChange={(e) => setPpnPct(e.target.value)}
                      className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums disabled:bg-surface-subtle"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[12px] font-medium text-on-surface-subtle">Maks. Diskon Kasir (%)</span>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      max={50}
                      required
                      disabled={!canWriteSettings}
                      value={maxManualPct}
                      onChange={(e) => setMaxManualPct(e.target.value)}
                      className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums disabled:bg-surface-subtle"
                    />
                  </label>
                </div>
                {canWriteSettings && (
                  <div className="flex justify-end pt-2">
                    <button
                      type="submit"
                      disabled={savingStore}
                      className="bg-primary text-on-primary rounded px-5 py-2 text-[13px] font-semibold hover:bg-on-primary-soft"
                    >
                      {savingStore ? 'Menyimpan...' : 'Simpan Profil Toko'}
                    </button>
                  </div>
                )}
              </form>
            )}
          </section>

          {/* Aturan Diskon Kategori & Batch */}
          <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
            <div className="flex items-center justify-between border-b border-border-subtle pb-3">
              <div>
                <h2 className="text-[16px] font-semibold text-on-surface">Aturan Diskon Kategori &amp; Batch</h2>
                <p className="text-[12px] text-text-muted">Otomatis berlaku di Kasir POS (non-stacking, ambil terbesar)</p>
              </div>
              {canWriteSettings && (
                <button
                  type="button"
                  onClick={openPricingModal}
                  className="px-3.5 py-1.5 rounded border border-border-subtle text-[12px] font-semibold text-on-surface hover:bg-surface-subtle"
                >
                  Atur Diskon
                </button>
              )}
            </div>

            <div className="max-h-64 overflow-y-auto divide-y divide-border-subtle">
              {(pricingRules?.customerCategories ?? []).map((cat) => (
                <div key={cat.code} className="py-2 flex items-center justify-between text-[13px]">
                  <div>
                    <p className="font-semibold text-on-surface">{cat.name}</p>
                    <p className="text-[11px] text-text-muted">
                      Cakupan: {cat.scope} ·{' '}
                      {cat.creditTermDays > 0 ? `Tempo ${cat.creditTermDays}h (${formatRupiah(cat.creditLimit)})` : 'Tunai'}
                    </p>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full bg-primary-soft text-on-primary-soft text-[12px] font-semibold tabular-nums">
                    {(cat.baseDiscountBps / 100).toFixed(1).replace('.0', '')}%
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Staff & RBAC Table */}
        <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold text-on-surface">Pengguna &amp; Hak Akses (RBAC)</h2>
              <p className="text-[12px] text-text-muted">
                Kelola akun staf, peran akses menu, reset kata sandi, dan PIN Supervisor (Owner/Admin)
              </p>
            </div>
            {canManageStaff && (
              <button
                type="button"
                onClick={openCreateStaff}
                className="inline-flex items-center gap-1.5 bg-primary text-on-primary rounded px-4 py-2 text-[13px] font-semibold hover:bg-on-primary-soft"
              >
                <span className="material-symbols-outlined text-[18px]">person_add</span>
                <span>Tambah Staf</span>
              </button>
            )}
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-text-muted text-[12px] font-medium">
                  <th scope="col" className="pb-3 pr-4">Nama Pengguna</th>
                  <th scope="col" className="pb-3 pr-4">Email Login</th>
                  <th scope="col" className="pb-3 pr-4">Peran (Role)</th>
                  <th scope="col" className="pb-3 pr-4">Status</th>
                  <th scope="col" className="pb-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {staff.map((s) => (
                  <tr key={s.id} className="hover:bg-surface-subtle transition-colors">
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-2.5">
                        <SafeImage src={s.avatar_url} alt={s.name} kind="avatar" className="w-8 h-8 rounded-full" />
                        <span className="text-[14px] font-semibold text-on-surface">{s.name}</span>
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-[13px] text-on-surface-subtle">{s.email}</td>
                    <td className="py-3 pr-4">
                      <span className="px-2.5 py-0.5 rounded-full bg-surface-subtle text-on-surface text-[11px] font-semibold">
                        {s.role}
                      </span>
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                          s.active === 1 ? 'bg-success-soft text-success-text' : 'bg-danger-soft text-danger-text'
                        }`}
                      >
                        {s.active === 1 ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    <td className="py-3 text-right">
                      {canManageStaff && (
                        <button
                          type="button"
                          onClick={() => openEditStaff(s)}
                          className="px-3 py-1.5 rounded border border-border-subtle text-[12px] font-semibold text-on-surface hover:bg-surface-subtle"
                        >
                          Kelola Akun
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Audit Log Viewer */}
        {canReadAudit && (
          <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-semibold text-on-surface">Log Audit Keamanan &amp; Aktivitas</h2>
              <span className="text-[12px] text-text-muted tabular-nums">{auditLogs.length} catatan terbaru</span>
            </div>
            <div className="w-full overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle text-text-muted text-[12px] font-medium">
                    <th scope="col" className="pb-2.5 pr-4">Waktu (WIB)</th>
                    <th scope="col" className="pb-2.5 pr-4">Pengguna</th>
                    <th scope="col" className="pb-2.5 pr-4">Aksi</th>
                    <th scope="col" className="pb-2.5">Entitas / ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle text-[12px]">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-surface-subtle">
                      <td className="py-2.5 pr-4 text-text-muted tabular-nums whitespace-nowrap">
                        {formatWIB(log.created_at)}
                      </td>
                      <td className="py-2.5 pr-4 font-semibold text-on-surface">{log.user_name}</td>
                      <td className="py-2.5 pr-4">
                        <span className="px-2 py-0.5 rounded bg-surface-subtle font-mono text-[11px]">
                          {log.action}
                        </span>
                      </td>
                      <td className="py-2.5 text-on-surface-subtle tabular-nums">
                        {log.entity} {log.entity_id ? `#${log.entity_id}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>

      {/* Edit Pricing Rules Modal */}
      <Modal
        open={pricingModalOpen}
        onClose={() => setPricingModalOpen(false)}
        title="Atur Diskon & Kredit Kategori Pelanggan"
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSavePricing} className="flex flex-col gap-4">
          <div className="max-h-80 overflow-y-auto divide-y divide-border-subtle border-y border-border-subtle">
            {editCategories.map((cat, idx) => (
              <div key={cat.code} className="py-2.5 grid grid-cols-1 sm:grid-cols-[1.2fr_100px_130px_90px] gap-2 items-center">
                <div>
                  <p className="text-[13px] font-semibold text-on-surface">{cat.name}</p>
                  <p className="text-[11px] text-text-muted">{cat.code}</p>
                </div>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-text-muted">Diskon (bps)</span>
                  <input
                    type="number"
                    min={0}
                    max={5000}
                    step={50}
                    value={cat.baseDiscountBps}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value || '0', 10);
                      setEditCategories((prev) => prev.map((c, i) => (i === idx ? { ...c, baseDiscountBps: val } : c)));
                    }}
                    className="rounded border border-border-subtle px-2 py-1 text-[13px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-text-muted">Limit Kredit (Rp)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={cat.creditLimit}
                    onChange={(e) => {
                      const val = parseRupiahInput(e.target.value);
                      setEditCategories((prev) => prev.map((c, i) => (i === idx ? { ...c, creditLimit: val } : c)));
                    }}
                    className="rounded border border-border-subtle px-2 py-1 text-[13px] tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-text-muted">Tempo (Hari)</span>
                  <input
                    type="number"
                    min={0}
                    max={180}
                    value={cat.creditTermDays}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value || '0', 10);
                      setEditCategories((prev) => prev.map((c, i) => (i === idx ? { ...c, creditTermDays: val } : c)));
                    }}
                    className="rounded border border-border-subtle px-2 py-1 text-[13px] tabular-nums"
                  />
                </label>
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPricingModalOpen(false)}
              className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={savingPricing}
              className="px-5 py-2 rounded bg-primary text-on-primary text-[13px] font-semibold"
            >
              {savingPricing ? 'Menyimpan...' : 'Simpan Aturan Diskon'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Staff Modal */}
      <Modal
        open={staffModalOpen}
        onClose={() => setStaffModalOpen(false)}
        title={editingStaff ? `Kelola Staf: ${editingStaff.name}` : 'Tambah Akun Staf Baru'}
      >
        <form onSubmit={handleSaveStaff} className="flex flex-col gap-3.5">
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-on-surface-subtle">Nama Lengkap</span>
            <input
              type="text"
              required
              value={staffName}
              onChange={(e) => setStaffName(e.target.value)}
              className="rounded border border-border-subtle px-3 py-2 text-[14px]"
            />
          </label>
          {!editingStaff && (
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Email Login</span>
              <input
                type="email"
                required
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              />
            </label>
          )}
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-on-surface-subtle">Peran (Role RBAC)</span>
            <select
              value={staffRole}
              onChange={(e) => setStaffRole(e.target.value as Role)}
              className="rounded border border-border-subtle px-3 py-2 text-[14px]"
            >
              <option value="OWNER">OWNER (Akses Penuh)</option>
              <option value="ADMIN">ADMIN (Operasional &amp; Supervisor)</option>
              <option value="KASIR">KASIR (POS &amp; Pelanggan)</option>
              <option value="GUDANG">GUDANG (Produk, Stok &amp; PO)</option>
              <option value="KEUANGAN">KEUANGAN (Buku Besar &amp; Laporan)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-on-surface-subtle">
              {editingStaff ? 'Password Baru (Kosongkan jika tidak ubah)' : 'Password Awal (min. 6 karakter)'}
            </span>
            <input
              type="password"
              minLength={6}
              required={!editingStaff}
              value={staffPassword}
              onChange={(e) => setStaffPassword(e.target.value)}
              className="rounded border border-border-subtle px-3 py-2 text-[14px]"
            />
          </label>
          {(staffRole === 'OWNER' || staffRole === 'ADMIN') && (
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">
                PIN Supervisor (4–8 digit angka, opsional)
              </span>
              <input
                type="password"
                inputMode="numeric"
                pattern="\d{4,8}"
                value={staffPin}
                onChange={(e) => setStaffPin(e.target.value.replace(/[^\d]/g, ''))}
                placeholder="Contoh: 123456"
                className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums"
              />
            </label>
          )}
          {editingStaff && (
            <label className="inline-flex items-center gap-2 text-[13px] text-on-surface-subtle cursor-pointer">
              <input
                type="checkbox"
                checked={staffActive}
                onChange={(e) => setStaffActive(e.target.checked)}
                className="rounded border-border-subtle text-primary"
              />
              <span>Akun aktif (dapat login ke sistem)</span>
            </label>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setStaffModalOpen(false)}
              className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={savingStaff}
              className="px-5 py-2 rounded bg-primary text-on-primary text-[13px] font-semibold"
            >
              {savingStaff ? 'Menyimpan...' : 'Simpan Akun'}
            </button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
