import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppShell } from '../components/layout/AppShell';
import { Modal } from '../components/ui/Modal';
import { useAuth } from '../context/AuthContext';
import { apiFetch, ApiError } from '../lib/api';
import { formatRupiah, parseRupiahInput } from '../shared/money';
import { can } from '../shared/rbac';
import { formatWIB } from '../shared/time';

interface SupplierRow {
  id: number;
  name: string;
  category_desc: string;
  pic_name: string;
  phone: string;
  term_days: number;
  active: number;
  open_payable: number;
  open_po_count: number;
  created_at: string;
}

interface PurchaseOrderLine {
  id: number;
  po_id: number;
  product_id: number;
  product_name: string;
  sku: string;
  qty_ordered: number;
  qty_received: number;
  buy_price: number;
}

interface PurchaseOrderRow {
  id: number;
  po_number: string;
  supplier_id: number;
  supplier_name: string;
  term_days: number;
  status: 'ORDERED' | 'PARTIAL' | 'RECEIVED' | 'CANCELLED';
  total_amount: number;
  note: string | null;
  created_at: string;
  lines: PurchaseOrderLine[];
}

interface PayableRow {
  id: number;
  supplier_id: number;
  supplier_name: string;
  po_id: number;
  po_number: string;
  total_amount: number;
  paid_amount: number;
  due_date: string;
  status: 'BELUM_LUNAS' | 'LUNAS' | 'TERLAMBAT';
}

interface ProductOption {
  id: number;
  sku: string;
  name: string;
  buyPrice: number;
}

export function SupplierPage() {
  const { user } = useAuth();
  const canWriteSupplier = can(user?.role, 'supplier:write');
  const canManagePo = can(user?.role, 'po:manage');
  const canWriteFinance = can(user?.role, 'finance:write');

  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderRow[]>([]);
  const [payables, setPayables] = useState<PayableRow[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'SEMUA' | 'OPEN_PO' | 'ADA_HUTANG'>('SEMUA');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  // Add/Edit Supplier Modal
  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<SupplierRow | null>(null);
  const [supName, setSupName] = useState('');
  const [supCategoryDesc, setSupCategoryDesc] = useState('');
  const [supPicName, setSupPicName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supTermDays, setSupTermDays] = useState('14');
  const [submitting, setSubmitting] = useState(false);

  // Create PO Modal
  const [poModalOpen, setPoModalOpen] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poNote, setPoNote] = useState('');
  const [poLines, setPoLines] = useState<{ productId: string; qtyOrdered: string; buyPrice: string }[]>([]);

  // Receive PO Modal
  const [receivePo, setReceivePo] = useState<PurchaseOrderRow | null>(null);
  const [receiveLines, setReceiveLines] = useState<Record<number, { qtyReceived: string; buyPrice: string }>>({});
  const [updateBuyPrice, setUpdateBuyPrice] = useState(true);

  // Pay Payable Modal
  const [payTarget, setPayTarget] = useState<PayableRow | null>(null);
  const [payAmountText, setPayAmountText] = useState('');
  const [payAccount, setPayAccount] = useState<'KAS' | 'BANK' | 'QRIS'>('BANK');
  const [payNote, setPayNote] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [supRes, poRes, prodRes] = await Promise.all([
        apiFetch<{ suppliers: SupplierRow[] }>('/api/suppliers'),
        apiFetch<{ purchaseOrders: PurchaseOrderRow[]; payables: PayableRow[] }>('/api/purchase-orders'),
        apiFetch<{ products: ProductOption[] }>('/api/products'),
      ]);
      setSuppliers(supRes.suppliers);
      setPurchaseOrders(poRes.purchaseOrders);
      setPayables(poRes.payables);
      setProducts(prodRes.products);
    } catch {
      setFeedback({ type: 'error', text: 'Gagal memuat data supplier dan purchase order.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredSuppliers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return suppliers
      .filter((s) => {
        if (statusFilter === 'OPEN_PO') return s.open_po_count > 0;
        if (statusFilter === 'ADA_HUTANG') return s.open_payable > 0;
        return true;
      })
      .filter((s) => {
        if (!q) return true;
        return (
          s.name.toLowerCase().includes(q) ||
          s.pic_name.toLowerCase().includes(q) ||
          s.category_desc.toLowerCase().includes(q) ||
          s.phone.toLowerCase().includes(q)
        );
      });
  }, [suppliers, searchQuery, statusFilter]);

  const summary = useMemo(() => {
    const totalSuppliers = suppliers.filter((s) => s.active === 1).length;
    const totalOpenPo = purchaseOrders.filter((p) => p.status === 'ORDERED' || p.status === 'PARTIAL').length;
    const totalPayable = payables
      .filter((p) => p.status !== 'LUNAS')
      .reduce((acc, p) => acc + Math.max(0, p.total_amount - p.paid_amount), 0);
    return { totalSuppliers, totalOpenPo, totalPayable };
  }, [suppliers, purchaseOrders, payables]);

  const openCreateSupplier = () => {
    setEditingSupplier(null);
    setSupName('');
    setSupCategoryDesc('');
    setSupPicName('');
    setSupPhone('');
    setSupTermDays('14');
    setSupplierModalOpen(true);
  };

  const openEditSupplier = (s: SupplierRow) => {
    setEditingSupplier(s);
    setSupName(s.name);
    setSupCategoryDesc(s.category_desc);
    setSupPicName(s.pic_name);
    setSupPhone(s.phone);
    setSupTermDays(String(s.term_days));
    setSupplierModalOpen(true);
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const payload = {
        name: supName,
        categoryDesc: supCategoryDesc,
        picName: supPicName,
        phone: supPhone,
        termDays: Number.parseInt(supTermDays || '0', 10),
      };
      if (editingSupplier) {
        await apiFetch(`/api/suppliers/${editingSupplier.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setFeedback({ type: 'success', text: `Data supplier ${supName} berhasil diperbarui.` });
      } else {
        await apiFetch('/api/suppliers', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setFeedback({ type: 'success', text: `Supplier ${supName} berhasil ditambahkan.` });
      }
      setSupplierModalOpen(false);
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal menyimpan supplier.' });
    } finally {
      setSubmitting(false);
    }
  };

  const openCreatePo = () => {
    const firstSup = suppliers.find((s) => s.active === 1);
    const firstProd = products[0];
    setPoSupplierId(firstSup ? String(firstSup.id) : '');
    setPoNote('');
    setPoLines(
      firstProd
        ? [{ productId: String(firstProd.id), qtyOrdered: '2', buyPrice: String(firstProd.buyPrice) }]
        : [],
    );
    setPoModalOpen(true);
  };

  const handlePoProductChange = (idx: number, prodIdStr: string) => {
    const prod = products.find((p) => String(p.id) === prodIdStr);
    setPoLines((prev) =>
      prev.map((l, i) =>
        i === idx ? { ...l, productId: prodIdStr, buyPrice: prod ? String(prod.buyPrice) : l.buyPrice } : l,
      ),
    );
  };

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!poSupplierId || poLines.length === 0) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ id: number; poNumber: string }>('/api/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: Number.parseInt(poSupplierId, 10),
          note: poNote || undefined,
          lines: poLines.map((l) => ({
            productId: Number.parseInt(l.productId, 10),
            qtyOrdered: Math.max(1, Number.parseInt(l.qtyOrdered || '1', 10)),
            buyPrice: parseRupiahInput(l.buyPrice),
          })),
        }),
      });
      setPoModalOpen(false);
      setFeedback({ type: 'success', text: `Purchase Order ${res.poNumber} berhasil diterbitkan.` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal membuat PO.' });
    } finally {
      setSubmitting(false);
    }
  };

  const openReceiveModal = (po: PurchaseOrderRow) => {
    setReceivePo(po);
    const map: Record<number, { qtyReceived: string; buyPrice: string }> = {};
    for (const line of po.lines) {
      const remaining = Math.max(0, line.qty_ordered - line.qty_received);
      map[line.id] = { qtyReceived: String(remaining), buyPrice: String(line.buy_price) };
    }
    setReceiveLines(map);
    setUpdateBuyPrice(true);
  };

  const handleReceivePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receivePo) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/purchase-orders/${receivePo.id}/receive`, {
        method: 'POST',
        body: JSON.stringify({
          updateBuyPrice,
          lines: receivePo.lines.map((l) => ({
            lineId: l.id,
            qtyReceived: Math.max(0, Number.parseInt(receiveLines[l.id]?.qtyReceived || '0', 10)),
            buyPrice: parseRupiahInput(receiveLines[l.id]?.buyPrice ?? String(l.buy_price)),
          })),
        }),
      });
      setReceivePo(null);
      setFeedback({
        type: 'success',
        text: `Penerimaan barang PO ${receivePo.po_number} berhasil dicatat dan stok diperbarui.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal memproses penerimaan PO.' });
    } finally {
      setSubmitting(false);
    }
  };

  const openPayModal = (pay: PayableRow) => {
    setPayTarget(pay);
    const remaining = Math.max(0, pay.total_amount - pay.paid_amount);
    setPayAmountText(String(remaining));
    setPayAccount('BANK');
    setPayNote(`Pembayaran ${pay.po_number} - ${pay.supplier_name}`);
  };

  const handleSettlePayable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiFetch('/api/finance/settlements', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'HUTANG',
          id: payTarget.id,
          amount: parseRupiahInput(payAmountText),
          account: payAccount,
          note: payNote || undefined,
        }),
      });
      setPayTarget(null);
      setFeedback({
        type: 'success',
        text: `Pembayaran hutang ${payTarget.po_number} berhasil dibukukan ke kas/bank.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal membayar hutang.' });
    } finally {
      setSubmitting(false);
    }
  };

  const poTotalPreview = poLines.reduce(
    (sum, l) => sum + Math.max(0, Number.parseInt(l.qtyOrdered || '0', 10)) * parseRupiahInput(l.buyPrice),
    0,
  );

  return (
    <AppShell bodyBg="bg-warm-canvas">
      <main className="flex-1 p-6 lg:p-8 pb-24 lg:pb-8 flex flex-col gap-6 min-w-0">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-headline text-[22px] font-bold text-on-surface">Manajemen Supplier &amp; Pembelian</h1>
            <p className="text-[13px] text-text-muted">
              Kelola data pemasok, termin hutang, Purchase Order (PO), penerimaan barang, dan pelunasan hutang dagang
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {canManagePo && (
              <button
                type="button"
                onClick={openCreatePo}
                className="inline-flex items-center gap-2 bg-surface text-on-surface border border-border-subtle rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-surface-subtle transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  receipt_long
                </span>
                <span>Buat PO Baru</span>
              </button>
            )}
            {canWriteSupplier && (
              <button
                type="button"
                onClick={openCreateSupplier}
                className="inline-flex items-center gap-2 bg-primary text-on-primary rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-on-primary-soft transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  add
                </span>
                <span>Tambah Supplier</span>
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

        {/* 3 Summary Cards */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Total Supplier Aktif</span>
            <span className="text-[28px] font-bold text-on-surface tabular-nums">{summary.totalSuppliers}</span>
            <span className="text-[12px] text-success-text">Distributor sepeda &amp; sparepart</span>
          </article>
          <article className="bg-surface rounded-lg p-5 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">PO Berjalan</span>
            <span className="text-[28px] font-bold text-on-surface tabular-nums">{summary.totalOpenPo}</span>
            <span className="text-[12px] text-text-muted">Menunggu penerimaan gudang</span>
          </article>
          <article className="bg-surface rounded-lg p-5 border border-highlight shadow-[0_4px_20px_-2px_rgba(217,3,104,0.08)] flex flex-col gap-1">
            <span className="text-[13px] text-text-muted">Hutang Belum Lunas</span>
            <span className="text-[28px] font-bold text-highlight tabular-nums">
              {formatRupiah(summary.totalPayable)}
            </span>
            <span className="text-[12px] text-text-muted">Total kewajiban jatuh tempo ke supplier</span>
          </article>
        </section>

        {/* Suppliers Directory Card */}
        <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { key: 'SEMUA', label: `Semua (${suppliers.length})` },
                  { key: 'OPEN_PO', label: 'Punya PO Aktif' },
                  { key: 'ADA_HUTANG', label: 'Ada Hutang' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  className={`px-3.5 py-2 rounded-full text-[12px] font-semibold transition-colors ${
                    statusFilter === tab.key
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface-subtle text-on-surface-subtle hover:bg-border-subtle'
                  }`}
                >
                  {tab.label}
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
                placeholder="Cari nama supplier, PIC, atau telepon..."
                className="w-full rounded-full border border-border-subtle bg-surface pl-10 pr-4 py-2 text-[14px] text-on-surface placeholder:text-text-muted focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </div>
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-text-muted text-[12px] font-medium">
                  <th scope="col" className="pb-3 pr-4">Supplier</th>
                  <th scope="col" className="pb-3 pr-4">PIC / Kontak</th>
                  <th scope="col" className="pb-3 pr-4">Termin</th>
                  <th scope="col" className="pb-3 pr-4">PO Aktif</th>
                  <th scope="col" className="pb-3 pr-4">Hutang Terbuka</th>
                  <th scope="col" className="pb-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[13px] text-text-muted">
                      Memuat daftar supplier...
                    </td>
                  </tr>
                ) : filteredSuppliers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[13px] text-text-muted">
                      Tidak ada data supplier sesuai pencarian.
                    </td>
                  </tr>
                ) : (
                  filteredSuppliers.map((sup) => (
                    <tr key={sup.id} className="hover:bg-surface-subtle transition-colors">
                      <td className="py-3.5 pr-4">
                        <p className="text-[14px] font-semibold text-on-surface">{sup.name}</p>
                        <p className="text-[12px] text-text-muted">{sup.category_desc || 'Distributor umum'}</p>
                      </td>
                      <td className="py-3.5 pr-4">
                        <p className="text-[13px] font-medium text-on-surface">{sup.pic_name}</p>
                        <p className="text-[12px] text-text-muted tabular-nums">{sup.phone}</p>
                      </td>
                      <td className="py-3.5 pr-4 text-[13px] text-on-surface-subtle tabular-nums">
                        {sup.term_days === 0 ? 'Tunai (COD)' : `Net ${sup.term_days} Hari`}
                      </td>
                      <td className="py-3.5 pr-4 tabular-nums">
                        <span
                          className={`inline-flex px-2.5 py-0.5 rounded-full text-[12px] font-semibold ${
                            sup.open_po_count > 0
                              ? 'bg-primary-soft text-on-primary-soft'
                              : 'bg-surface-subtle text-text-muted'
                          }`}
                        >
                          {sup.open_po_count} PO
                        </span>
                      </td>
                      <td className="py-3.5 pr-4 tabular-nums text-[14px] font-semibold">
                        <span className={sup.open_payable > 0 ? 'text-highlight' : 'text-on-surface-subtle'}>
                          {formatRupiah(sup.open_payable)}
                        </span>
                      </td>
                      <td className="py-3.5 text-right whitespace-nowrap">
                        {canWriteSupplier && (
                          <button
                            type="button"
                            onClick={() => openEditSupplier(sup)}
                            className="px-3 py-1.5 rounded border border-border-subtle text-[12px] font-semibold text-on-surface hover:bg-surface-subtle"
                          >
                            Ubah
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Bottom Split: Purchase Orders & Payables */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          {/* Purchase Orders */}
          <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-semibold text-on-surface">Daftar Purchase Order (PO)</h2>
              <span className="text-[12px] text-text-muted tabular-nums">{purchaseOrders.length} PO</span>
            </div>
            <div className="w-full overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle text-text-muted text-[12px] font-medium">
                    <th scope="col" className="pb-3 pr-3">No. PO</th>
                    <th scope="col" className="pb-3 pr-3">Supplier</th>
                    <th scope="col" className="pb-3 pr-3">Nilai PO</th>
                    <th scope="col" className="pb-3 pr-3">Status</th>
                    <th scope="col" className="pb-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {purchaseOrders.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-[13px] text-text-muted">
                        Belum ada Purchase Order.
                      </td>
                    </tr>
                  ) : (
                    purchaseOrders.map((po) => (
                      <tr key={po.id} className="hover:bg-surface-subtle transition-colors">
                        <td className="py-3 pr-3">
                          <p className="text-[13px] font-semibold text-on-surface tabular-nums">{po.po_number}</p>
                          <p className="text-[11px] text-text-muted">{formatWIB(po.created_at, 'date')}</p>
                        </td>
                        <td className="py-3 pr-3 text-[13px] text-on-surface-subtle">{po.supplier_name}</td>
                        <td className="py-3 pr-3 text-[13px] font-semibold text-on-surface tabular-nums">
                          {formatRupiah(po.total_amount)}
                        </td>
                        <td className="py-3 pr-3">
                          <span
                            className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                              po.status === 'RECEIVED'
                                ? 'bg-success-soft text-success-text'
                                : po.status === 'PARTIAL'
                                  ? 'bg-warning-soft text-warning-text'
                                  : 'bg-primary-soft text-on-primary-soft'
                            }`}
                          >
                            {po.status === 'RECEIVED'
                              ? 'Diterima'
                              : po.status === 'PARTIAL'
                                ? 'Sebagian'
                                : 'Dipesan'}
                          </span>
                        </td>
                        <td className="py-3 text-right whitespace-nowrap">
                          {canManagePo && (po.status === 'ORDERED' || po.status === 'PARTIAL') ? (
                            <button
                              type="button"
                              onClick={() => openReceiveModal(po)}
                              className="bg-primary text-on-primary rounded px-3 py-1.5 text-[12px] font-semibold hover:bg-on-primary-soft"
                            >
                              Terima PO
                            </button>
                          ) : (
                            <span className="text-[12px] text-text-muted">Selesai</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Payables */}
          <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-semibold text-on-surface">Hutang Dagang Supplier</h2>
              <span className="text-[12px] text-text-muted tabular-nums">
                {payables.filter((p) => p.status !== 'LUNAS').length} belum lunas
              </span>
            </div>
            <div className="w-full overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle text-text-muted text-[12px] font-medium">
                    <th scope="col" className="pb-3 pr-3">PO / Supplier</th>
                    <th scope="col" className="pb-3 pr-3">Jatuh Tempo</th>
                    <th scope="col" className="pb-3 pr-3">Sisa Hutang</th>
                    <th scope="col" className="pb-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {payables.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-[13px] text-text-muted">
                        Tidak ada catatan hutang dagang.
                      </td>
                    </tr>
                  ) : (
                    payables.map((pay) => {
                      const remaining = Math.max(0, pay.total_amount - pay.paid_amount);
                      return (
                        <tr key={pay.id} className="hover:bg-surface-subtle transition-colors">
                          <td className="py-3 pr-3">
                            <p className="text-[13px] font-semibold text-on-surface tabular-nums">{pay.po_number}</p>
                            <p className="text-[12px] text-text-muted">{pay.supplier_name}</p>
                          </td>
                          <td className="py-3 pr-3 text-[12px] text-on-surface-subtle tabular-nums">
                            <p>{formatWIB(pay.due_date, 'date')}</p>
                            <span
                              className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold mt-0.5 ${
                                pay.status === 'LUNAS'
                                  ? 'bg-success-soft text-success-text'
                                  : pay.status === 'TERLAMBAT'
                                    ? 'bg-danger-soft text-danger-text'
                                    : 'bg-warning-soft text-warning-text'
                              }`}
                            >
                              {pay.status === 'LUNAS'
                                ? 'Lunas'
                                : pay.status === 'TERLAMBAT'
                                  ? 'Terlambat'
                                  : 'Belum Lunas'}
                            </span>
                          </td>
                          <td className="py-3 pr-3 tabular-nums">
                            <p className="text-[13px] font-bold text-on-surface">{formatRupiah(remaining)}</p>
                            <p className="text-[11px] text-text-muted">dari {formatRupiah(pay.total_amount)}</p>
                          </td>
                          <td className="py-3 text-right">
                            {canWriteFinance && remaining > 0 ? (
                              <button
                                type="button"
                                onClick={() => openPayModal(pay)}
                                className="bg-primary text-on-primary rounded px-3 py-1.5 text-[12px] font-semibold hover:bg-on-primary-soft"
                              >
                                Bayar
                              </button>
                            ) : (
                              <span className="text-[12px] text-success-text font-semibold">Lunas</span>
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
        </div>
      </main>

      {/* Add / Edit Supplier Modal */}
      <Modal
        open={supplierModalOpen}
        onClose={() => setSupplierModalOpen(false)}
        title={editingSupplier ? `Ubah Supplier: ${editingSupplier.name}` : 'Tambah Supplier Baru'}
      >
        <form onSubmit={handleSaveSupplier} className="flex flex-col gap-3.5">
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-on-surface-subtle">Nama Perusahaan / Distributor</span>
            <input
              type="text"
              required
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              placeholder="Contoh: PT Insera Sena (Polygon)"
              className="rounded border border-border-subtle px-3 py-2 text-[14px]"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-on-surface-subtle">Fokus Barang / Kategori Pasokan</span>
            <input
              type="text"
              value={supCategoryDesc}
              onChange={(e) => setSupCategoryDesc(e.target.value)}
              placeholder="Contoh: Sepeda MTB, Road Bike & Sparepart"
              className="rounded border border-border-subtle px-3 py-2 text-[14px]"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Nama PIC / Sales</span>
              <input
                type="text"
                required
                value={supPicName}
                onChange={(e) => setSupPicName(e.target.value)}
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">No. Telepon / WhatsApp</span>
              <input
                type="text"
                required
                value={supPhone}
                onChange={(e) => setSupPhone(e.target.value)}
                className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums"
              />
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-on-surface-subtle">Termin Pembayaran (Hari)</span>
            <input
              type="number"
              min={0}
              max={180}
              required
              value={supTermDays}
              onChange={(e) => setSupTermDays(e.target.value)}
              className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSupplierModalOpen(false)}
              className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded bg-primary text-on-primary text-[13px] font-semibold hover:bg-on-primary-soft"
            >
              {submitting ? 'Menyimpan...' : 'Simpan Supplier'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Create PO Modal */}
      <Modal
        open={poModalOpen}
        onClose={() => setPoModalOpen(false)}
        title="Buat Purchase Order (PO) Baru"
        subtitle="Stok bertambah otomatis saat barang PO diterima di gudang"
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleCreatePo} className="flex flex-col gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Pilih Supplier</span>
              <select
                value={poSupplierId}
                onChange={(e) => setPoSupplierId(e.target.value)}
                required
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} (Net {s.term_days}h)
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Catatan PO (Opsional)</span>
              <input
                type="text"
                value={poNote}
                onChange={(e) => setPoNote(e.target.value)}
                placeholder="Misal: Kirim ke gudang utama"
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              />
            </label>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-on-surface-subtle">Daftar Item Pesanan</span>
              <button
                type="button"
                onClick={() => {
                  const p = products[0];
                  if (!p) return;
                  setPoLines((prev) => [
                    ...prev,
                    { productId: String(p.id), qtyOrdered: '1', buyPrice: String(p.buyPrice) },
                  ]);
                }}
                className="text-[12px] font-semibold text-primary hover:underline"
              >
                + Tambah Baris
              </button>
            </div>

            {poLines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-[1fr_90px_140px_auto] gap-2 items-center">
                <select
                  value={line.productId}
                  onChange={(e) => handlePoProductChange(idx, e.target.value)}
                  className="rounded border border-border-subtle px-2.5 py-2 text-[13px]"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.sku})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  value={line.qtyOrdered}
                  onChange={(e) =>
                    setPoLines((prev) => prev.map((l, i) => (i === idx ? { ...l, qtyOrdered: e.target.value } : l)))
                  }
                  aria-label="Jumlah pesan"
                  className="rounded border border-border-subtle px-2.5 py-2 text-[13px] tabular-nums"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  value={line.buyPrice}
                  onChange={(e) =>
                    setPoLines((prev) =>
                      prev.map((l, i) => (i === idx ? { ...l, buyPrice: e.target.value.replace(/[^\d]/g, '') } : l)),
                    )
                  }
                  aria-label="Harga beli satuan"
                  className="rounded border border-border-subtle px-2.5 py-2 text-[13px] tabular-nums"
                />
                {poLines.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setPoLines((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 text-danger-text hover:bg-danger-soft rounded"
                    aria-label="Hapus baris"
                  >
                    <span className="material-symbols-outlined text-[16px]">delete</span>
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-border-subtle">
            <span className="text-[13px] font-semibold text-on-surface">
              Estimasi Total PO: <span className="text-primary tabular-nums">{formatRupiah(poTotalPreview)}</span>
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPoModalOpen(false)}
                className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded bg-primary text-on-primary text-[13px] font-semibold"
              >
                {submitting ? 'Memproses...' : 'Terbitkan PO'}
              </button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Receive PO Modal */}
      <Modal
        open={Boolean(receivePo)}
        onClose={() => setReceivePo(null)}
        title={receivePo ? `Penerimaan Barang: ${receivePo.po_number}` : ''}
        subtitle={receivePo ? `Supplier: ${receivePo.supplier_name}` : ''}
        maxWidth="max-w-2xl"
      >
        {receivePo && (
          <form onSubmit={handleReceivePo} className="flex flex-col gap-4">
            <div className="divide-y divide-border-subtle border-y border-border-subtle">
              {receivePo.lines.map((line) => {
                const remaining = Math.max(0, line.qty_ordered - line.qty_received);
                const state = receiveLines[line.id] ?? { qtyReceived: String(remaining), buyPrice: String(line.buy_price) };
                return (
                  <div key={line.id} className="py-3 grid grid-cols-1 sm:grid-cols-[1fr_110px_140px] gap-3 items-center">
                    <div>
                      <p className="text-[13px] font-semibold text-on-surface">{line.product_name}</p>
                      <p className="text-[12px] text-text-muted tabular-nums">
                        Dipesan: {line.qty_ordered} · Sudah diterima: {line.qty_received} · Sisa: {remaining}
                      </p>
                    </div>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-text-muted">Qty Terima</span>
                      <input
                        type="number"
                        min={0}
                        max={remaining}
                        value={state.qtyReceived}
                        onChange={(e) =>
                          setReceiveLines((prev) => ({
                            ...prev,
                            [line.id]: { ...state, qtyReceived: e.target.value },
                          }))
                        }
                        className="rounded border border-border-subtle px-2.5 py-1.5 text-[13px] tabular-nums"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-text-muted">Harga Beli (Rp)</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={state.buyPrice}
                        onChange={(e) =>
                          setReceiveLines((prev) => ({
                            ...prev,
                            [line.id]: { ...state, buyPrice: e.target.value.replace(/[^\d]/g, '') },
                          }))
                        }
                        className="rounded border border-border-subtle px-2.5 py-1.5 text-[13px] tabular-nums"
                      />
                    </label>
                  </div>
                );
              })}
            </div>

            <label className="inline-flex items-center gap-2 text-[13px] text-on-surface-subtle cursor-pointer">
              <input
                type="checkbox"
                checked={updateBuyPrice}
                onChange={(e) => setUpdateBuyPrice(e.target.checked)}
                className="rounded border-border-subtle text-primary focus:ring-primary"
              />
              <span>Perbarui harga modal (HPP) produk jika harga beli berubah</span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReceivePo(null)}
                className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded bg-primary text-on-primary text-[13px] font-semibold"
              >
                {submitting ? 'Memproses...' : 'Konfirmasi Terima & Tambah Stok'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Settle Payable Modal */}
      <Modal
        open={Boolean(payTarget)}
        onClose={() => setPayTarget(null)}
        title={payTarget ? `Bayar Hutang: ${payTarget.po_number}` : ''}
        subtitle={
          payTarget
            ? `${payTarget.supplier_name} · Sisa tagihan: ${formatRupiah(
                Math.max(0, payTarget.total_amount - payTarget.paid_amount),
              )}`
            : ''
        }
      >
        {payTarget && (
          <form onSubmit={handleSettlePayable} className="flex flex-col gap-3.5">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Nominal Pembayaran (Rp)</span>
              <input
                type="text"
                inputMode="numeric"
                required
                value={payAmountText}
                onChange={(e) => setPayAmountText(e.target.value.replace(/[^\d]/g, ''))}
                className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Sumber Akun Kas / Bank</span>
              <select
                value={payAccount}
                onChange={(e) => setPayAccount(e.target.value as 'KAS' | 'BANK' | 'QRIS')}
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              >
                <option value="BANK">Transfer Bank (BCA Toko)</option>
                <option value="KAS">Kas Tunai Laci</option>
                <option value="QRIS">Dompet QRIS</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Catatan Pembayaran</span>
              <input
                type="text"
                value={payNote}
                onChange={(e) => setPayNote(e.target.value)}
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded bg-primary text-on-primary text-[13px] font-semibold"
              >
                {submitting ? 'Membukukan...' : 'Bayar & Catat Pengeluaran'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </AppShell>
  );
}
