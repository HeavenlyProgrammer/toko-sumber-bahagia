import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch, ApiError } from '../lib/api';
import { formatWIB } from '../shared/time';

interface OpnameSession {
  id: number;
  code: string;
  status: 'DRAFT' | 'FINAL';
  note: string | null;
  created_by_name: string;
  finalized_at: string | null;
  created_at: string;
}

interface OpnameRow {
  productId: number;
  sku: string;
  name: string;
  categoryCode: string;
  categoryName: string;
  systemQty: number;
  physicalQty: number;
  diffQty: number;
  note: string;
}

export function StokOpnamePage() {
  const [activeOpname, setActiveOpname] = useState<OpnameSession | null>(null);
  const [rows, setRows] = useState<OpnameRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadOpname = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        opnames: OpnameSession[];
        activeOpname: OpnameSession | null;
        rows: OpnameRow[];
      }>('/api/opname');
      setActiveOpname(res.activeOpname);
      setRows(res.rows);
    } catch {
      setFeedback({ type: 'error', text: 'Gagal memuat sesi stok opname.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOpname();
  }, [loadOpname]);

  const updateRow = (productId: number, patch: Partial<OpnameRow>) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.productId !== productId) return r;
        const physicalQty = patch.physicalQty ?? r.physicalQty;
        return {
          ...r,
          ...patch,
          diffQty: physicalQty - r.systemQty,
        };
      }),
    );
  };

  const summary = useMemo(() => {
    const matched = rows.filter((r) => r.diffQty === 0).length;
    const mismatched = rows.filter((r) => r.diffQty !== 0);
    const netDiff = mismatched.reduce((s, r) => s + r.diffQty, 0);
    return { total: rows.length, matched, mismatchedCount: mismatched.length, netDiff };
  }, [rows]);

  const createNewDraft = async () => {
    setSaving(true);
    try {
      await apiFetch('/api/opname', { method: 'POST', body: JSON.stringify({}) });
      setFeedback({ type: 'success', text: 'Sesi draf opname baru berhasil dibuat.' });
      await loadOpname();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal membuat opname baru.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!activeOpname) return;
    setSaving(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/opname/${activeOpname.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          lines: rows.map((r) => ({
            productId: r.productId,
            physicalQty: r.physicalQty,
            note: r.note || undefined,
          })),
        }),
      });
      setFeedback({ type: 'success', text: 'Draf opname berhasil disimpan.' });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal menyimpan draf.' });
    } finally {
      setSaving(false);
    }
  };

  const handleFinalize = async () => {
    if (!activeOpname) return;
    setSaving(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/opname/${activeOpname.id}/finalize`, {
        method: 'POST',
        body: JSON.stringify({
          lines: rows.map((r) => ({
            productId: r.productId,
            physicalQty: r.physicalQty,
            note: r.note || undefined,
          })),
        }),
      });
      setFeedback({ type: 'success', text: 'Stok opname telah difinalisasi ke ledger stok dan audit log.' });
      await loadOpname();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal memfinalisasi opname.' });
    } finally {
      setSaving(false);
    }
  };

  const isDraft = activeOpname?.status === 'DRAFT';

  return (
    <div className="min-h-screen bg-warm-canvas text-on-surface flex flex-col">
      {/* Task Flow Contextual Header */}
      <header className="bg-surface border-b border-border-subtle px-6 py-4 flex flex-wrap items-center justify-between gap-4 sticky top-0 z-20">
        <div className="flex items-center gap-3">
          <Link
            to="/stok"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-border-subtle text-on-surface hover:bg-surface-subtle text-[12px] font-semibold transition-colors"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              arrow_back
            </span>
            <span>Kembali ke Stok</span>
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-[16px] font-semibold text-on-surface">Stok Opname Gudang</h1>
              {activeOpname && (
                <span className="bg-highlight-soft text-on-highlight-soft px-2 py-0.5 rounded-full text-[11px] font-semibold">
                  {activeOpname.status === 'DRAFT' ? `Draf ${activeOpname.code}` : `Final ${activeOpname.code}`}
                </span>
              )}
            </div>
            {activeOpname && (
              <p className="text-[11px] text-text-muted tabular-nums">
                Petugas: {activeOpname.created_by_name} · {formatWIB(activeOpname.created_at)}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3">
          {!isDraft && (
            <button
              type="button"
              disabled={saving}
              onClick={createNewDraft}
              className="inline-flex items-center gap-2 bg-primary text-on-primary rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-on-primary-soft"
            >
              <span>Buat Sesi Opname Baru</span>
            </button>
          )}
          {isDraft && (
            <>
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveDraft}
                className="inline-flex items-center gap-2 bg-surface text-on-surface border border-border-subtle rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-surface-subtle transition-colors"
              >
                <span>Simpan Draf</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleFinalize}
                className="inline-flex items-center gap-2 bg-highlight text-on-highlight rounded px-5 py-2.5 text-[14px] font-semibold hover:opacity-90 transition-opacity"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  fact_check
                </span>
                <span>Finalisasi Opname</span>
              </button>
            </>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto p-6 lg:p-8 flex flex-col gap-6">
        {feedback && (
          <div
            className={`rounded-lg px-4 py-3 text-[13px] ${
              feedback.type === 'error'
                ? 'bg-danger-soft text-danger-text border border-danger/30'
                : 'bg-success-soft text-success-text border border-success/30'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Summary Strip */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1 h-full">
            <p className="text-[13px] text-text-muted">Total SKU Dihitung</p>
            <p className="text-[22px] font-bold text-on-surface tabular-nums">{summary.total} Item</p>
          </article>
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1 h-full">
            <p className="text-[13px] text-text-muted">Sesuai Sistem</p>
            <p className="text-[22px] font-bold text-success-text tabular-nums">{summary.matched} Item</p>
          </article>
          <article className="bg-surface rounded-lg p-5 border border-highlight shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1 h-full">
            <p className="text-[13px] text-text-muted">Ada Selisih (Perlu Penyesuaian)</p>
            <p className="text-[22px] font-bold text-highlight tabular-nums">
              {summary.mismatchedCount} Item ({summary.netDiff > 0 ? `+${summary.netDiff}` : summary.netDiff} pcs)
            </p>
          </article>
        </section>

        {/* Counting Table */}
        <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
          <p className="text-[13px] text-on-surface-subtle">
            Finalisasi akan mencatat pergerakan ledger <span className="font-semibold text-on-surface">OPNAME</span>{' '}
            sebesar selisih (Fisik − Sistem) dan masuk ke AuditLog.
          </p>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-text-muted text-[12px] font-medium">
                  <th scope="col" className="pb-3 pr-4">Produk &amp; SKU</th>
                  <th scope="col" className="pb-3 pr-4">Stok Sistem</th>
                  <th scope="col" className="pb-3 pr-4">Stok Fisik</th>
                  <th scope="col" className="pb-3 pr-4">Selisih</th>
                  <th scope="col" className="pb-3">Catatan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[13px] text-text-muted">
                      Memuat daftar stok opname...
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr key={row.productId} className="hover:bg-surface-subtle transition-colors">
                      <td className="py-3.5 pr-4">
                        <p className="text-[14px] font-semibold text-on-surface">{row.name}</p>
                        <p className="text-[11px] text-text-muted tabular-nums">{row.sku}</p>
                      </td>
                      <td className="py-3.5 pr-4 tabular-nums text-[14px]">{row.systemQty}</td>
                      <td className="py-3.5 pr-4">
                        <input
                          type="number"
                          min={0}
                          disabled={!isDraft}
                          value={row.physicalQty}
                          onChange={(e) =>
                            updateRow(row.productId, {
                              physicalQty: Math.max(0, Number.parseInt(e.target.value || '0', 10)),
                            })
                          }
                          aria-label={`Stok fisik ${row.name}`}
                          className={`w-24 rounded border bg-surface px-3 py-1.5 text-[14px] tabular-nums disabled:bg-surface-subtle ${
                            row.diffQty !== 0
                              ? 'border-highlight focus:border-highlight focus:ring-highlight'
                              : 'border-border-subtle focus:border-primary focus:ring-primary'
                          }`}
                        />
                      </td>
                      <td className="py-3.5 pr-4 tabular-nums">
                        <span
                          className={`px-2.5 py-1 rounded-full text-[12px] font-semibold ${
                            row.diffQty === 0
                              ? 'bg-success-soft text-success-text'
                              : 'bg-highlight-soft text-on-highlight-soft'
                          }`}
                        >
                          {row.diffQty > 0 ? `+${row.diffQty}` : row.diffQty}
                        </span>
                      </td>
                      <td className="py-3.5">
                        <input
                          type="text"
                          disabled={!isDraft}
                          value={row.note}
                          onChange={(e) => updateRow(row.productId, { note: e.target.value })}
                          placeholder="Catatan..."
                          className="w-full rounded border border-border-subtle bg-surface px-3 py-1.5 text-[13px] disabled:bg-surface-subtle focus:border-primary focus:ring-1 focus:ring-primary"
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
