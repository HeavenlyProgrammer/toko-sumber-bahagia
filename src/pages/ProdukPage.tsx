import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppShell } from '../components/layout/AppShell';
import { Modal } from '../components/ui/Modal';
import { SafeImage } from '../components/ui/SafeImage';
import { useAuth } from '../context/AuthContext';
import { apiFetch, ApiError } from '../lib/api';
import { formatRupiah, parseRupiahInput } from '../shared/money';
import { can } from '../shared/rbac';
import { formatWIB } from '../shared/time';

interface ProductRow {
  id: number;
  sku: string;
  barcode: string | null;
  name: string;
  categoryCode: string;
  categoryName: string;
  scope: string;
  buyPrice: number;
  sellPrice: number;
  minStock: number;
  onHand: number;
  status: 'AMAN' | 'MENIPIS' | 'HABIS';
  imageUrl: string | null;
  active: boolean;
}

interface ProductCategory {
  code: string;
  name: string;
  scope: string;
}

interface PriceHistoryRow {
  id: number;
  old_buy_price: number;
  new_buy_price: number;
  old_sell_price: number;
  new_sell_price: number;
  changed_by_name: string;
  created_at: string;
}

export function ProdukPage() {
  const { user } = useAuth();
  const canWrite = can(user?.role, 'product:write');
  const canUpdatePrice = can(user?.role, 'product:price:update');

  const [products, setProducts] = useState<ProductRow[]>([]);
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [activeCategory, setActiveCategory] = useState('SEMUA');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [name, setName] = useState('');
  const [categoryCode, setCategoryCode] = useState('MTB');
  const [buyPriceText, setBuyPriceText] = useState('0');
  const [sellPriceText, setSellPriceText] = useState('0');
  const [minStockText, setMinStockText] = useState('3');
  const [initialStockText, setInitialStockText] = useState('0');
  const [imageUrl, setImageUrl] = useState('');
  const [imageError, setImageError] = useState<string | null>(null);
  const [processingImage, setProcessingImage] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [csvOpen, setCsvOpen] = useState(false);
  const [csvText, setCsvText] = useState(
    'sku,nama,kategori,harga_beli,harga_jual,min_stok,stok_awal,barcode\nMTB-PLG-010,Polygon Cascade 4,MTB,3200000,3950000,3,4,8997012009911',
  );
  const [csvResult, setCsvResult] = useState<{ created: number; errors: { line: number; message: string }[] } | null>(null);

  const [historyProduct, setHistoryProduct] = useState<ProductRow | null>(null);
  const [priceHistory, setPriceHistory] = useState<PriceHistoryRow[]>([]);
  const [archiveTarget, setArchiveTarget] = useState<ProductRow | null>(null);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ products: ProductRow[]; categories: ProductCategory[] }>(
        '/api/products?includeInactive=true',
      );
      setProducts(res.products);
      setCategories(res.categories);
    } catch {
      setFeedback({ type: 'error', text: 'Gagal memuat katalog produk.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products
      .filter((p) => (activeCategory === 'SEMUA' ? true : p.categoryCode === activeCategory))
      .filter((p) => {
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q))
        );
      });
  }, [products, activeCategory, searchQuery]);

  const openCreateModal = () => {
    setEditing(null);
    setSku('');
    setBarcode('');
    setName('');
    setCategoryCode(categories[0]?.code ?? 'MTB');
    setBuyPriceText('0');
    setSellPriceText('0');
    setMinStockText('3');
    setInitialStockText('0');
    setImageUrl('');
    setImageError(null);
    setFormOpen(true);
  };

  const openEditModal = (p: ProductRow) => {
    setEditing(p);
    setSku(p.sku);
    setBarcode(p.barcode ?? '');
    setName(p.name);
    setCategoryCode(p.categoryCode);
    setBuyPriceText(String(p.buyPrice));
    setSellPriceText(String(p.sellPrice));
    setMinStockText(String(p.minStock));
    setInitialStockText('0');
    setImageUrl(p.imageUrl ?? '');
    setImageError(null);
    setFormOpen(true);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImageError(null);

    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      setImageError('Format file harus JPG, PNG, WebP, atau GIF.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setImageError('Ukuran file maksimal 10 MB.');
      return;
    }

    setProcessingImage(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
        reader.onload = () => {
          const rawUrl = String(reader.result || '');
          const img = new Image();
          img.onerror = () => reject(new Error('File gambar tidak valid atau rusak.'));
          img.onload = () => {
            const maxW = 720;
            const maxH = 540;
            const scale = Math.min(1, maxW / img.width, maxH / img.height);
            const targetW = Math.max(1, Math.round(img.width * scale));
            const targetH = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = targetW;
            canvas.height = targetH;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              resolve(rawUrl);
              return;
            }
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, targetW, targetH);
            ctx.drawImage(img, 0, 0, targetW, targetH);
            resolve(canvas.toDataURL('image/jpeg', 0.82));
          };
          img.src = rawUrl;
        };
        reader.readAsDataURL(file);
      });
      setImageUrl(dataUrl);
    } catch (err) {
      setImageError(err instanceof Error ? err.message : 'Gagal memproses foto produk.');
    } finally {
      setProcessingImage(false);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      if (editing) {
        await apiFetch(`/api/products/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            sku,
            barcode: barcode || null,
            name,
            categoryCode,
            ...(canUpdatePrice
              ? {
                  buyPrice: parseRupiahInput(buyPriceText),
                  sellPrice: parseRupiahInput(sellPriceText),
                }
              : {}),
            minStock: Number.parseInt(minStockText || '0', 10),
            imageUrl: imageUrl || null,
          }),
        });
        setFeedback({ type: 'success', text: `Produk ${name} berhasil diperbarui.` });
      } else {
        await apiFetch('/api/products', {
          method: 'POST',
          body: JSON.stringify({
            sku,
            barcode: barcode || null,
            name,
            categoryCode,
            buyPrice: parseRupiahInput(buyPriceText),
            sellPrice: parseRupiahInput(sellPriceText),
            minStock: Number.parseInt(minStockText || '0', 10),
            initialStock: Number.parseInt(initialStockText || '0', 10),
            imageUrl: imageUrl || null,
          }),
        });
        setFeedback({ type: 'success', text: `Produk ${name} berhasil ditambahkan.` });
      }
      setFormOpen(false);
      await loadProducts();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal menyimpan produk.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiFetch<{ created: number; errors: { line: number; message: string }[] }>(
        '/api/products/import-csv',
        {
          method: 'POST',
          body: JSON.stringify({ csvText }),
        },
      );
      setCsvResult(res);
      await loadProducts();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal mengimpor CSV.' });
    } finally {
      setSubmitting(false);
    }
  };

  const openPriceHistory = async (p: ProductRow) => {
    setHistoryProduct(p);
    try {
      const res = await apiFetch<{ history: PriceHistoryRow[] }>(`/api/products/${p.id}/price-history`);
      setPriceHistory(res.history);
    } catch {
      setPriceHistory([]);
    }
  };

  const handleArchiveProduct = async () => {
    if (!archiveTarget) return;
    try {
      await apiFetch(`/api/products/${archiveTarget.id}`, { method: 'DELETE' });
      setArchiveTarget(null);
      setFeedback({ type: 'success', text: 'Produk berhasil diarsipkan.' });
      await loadProducts();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal mengarsipkan produk.' });
    }
  };

  return (
    <AppShell bodyBg="bg-warm-canvas">
      <main className="flex-1 p-6 lg:p-8 pb-24 lg:pb-8 flex flex-col gap-6 min-w-0">
        {/* Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-headline text-[22px] font-bold text-on-surface">Katalog Produk</h1>
            <p className="text-[13px] text-text-muted">
              Kelola master data sepeda, sparepart, aksesoris, SKU, barcode, dan harga beli/jual
            </p>
          </div>
          {canWrite && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setCsvResult(null);
                  setCsvOpen(true);
                }}
                className="inline-flex items-center gap-2 bg-surface text-on-surface border border-border-subtle rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-surface-subtle transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  upload_file
                </span>
                <span>Impor CSV</span>
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-2 bg-primary text-on-primary rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-on-primary-soft transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  add
                </span>
                <span>Tambah Produk</span>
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

        <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Kategori Produk">
              <button
                type="button"
                role="tab"
                aria-selected={activeCategory === 'SEMUA'}
                onClick={() => setActiveCategory('SEMUA')}
                className={`px-3.5 py-2 rounded-full text-[12px] font-semibold transition-colors ${
                  activeCategory === 'SEMUA'
                    ? 'bg-primary text-on-primary'
                    : 'bg-surface-subtle text-on-surface-subtle hover:bg-border-subtle'
                }`}
              >
                Semua ({products.length})
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.code}
                  type="button"
                  role="tab"
                  aria-selected={activeCategory === cat.code}
                  onClick={() => setActiveCategory(cat.code)}
                  className={`px-3.5 py-2 rounded-full text-[12px] font-semibold transition-colors ${
                    activeCategory === cat.code
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface-subtle text-on-surface-subtle hover:bg-border-subtle'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-80">
              <span
                className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted text-[16px] pointer-events-none"
                aria-hidden="true"
              >
                qr_code_scanner
              </span>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama, SKU, atau barcode..."
                className="w-full rounded-full border border-border-subtle bg-surface pl-10 pr-4 py-2 text-[14px] text-on-surface placeholder:text-text-muted focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </div>
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-text-muted text-[12px] font-medium">
                  <th scope="col" className="pb-3 pr-4">Produk</th>
                  <th scope="col" className="pb-3 pr-4">SKU &amp; Barcode</th>
                  <th scope="col" className="pb-3 pr-4">Kategori</th>
                  <th scope="col" className="pb-3 pr-4">Harga Beli</th>
                  <th scope="col" className="pb-3 pr-4">Harga Jual</th>
                  <th scope="col" className="pb-3 pr-4">Status</th>
                  <th scope="col" className="pb-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-[13px] text-text-muted">
                      Memuat daftar produk...
                    </td>
                  </tr>
                ) : (
                  filtered.map((p) => (
                    <tr key={p.id} className="hover:bg-surface-subtle transition-colors">
                      <td className="py-3.5 pr-4">
                        <div className="flex items-center gap-3">
                          <SafeImage
                            src={p.imageUrl}
                            alt={p.name}
                            className="w-12 h-9 rounded object-cover border border-border-subtle shrink-0"
                          />
                          <div>
                            <p className="text-[14px] font-semibold text-on-surface">{p.name}</p>
                            <p
                              className={`text-[11px] tabular-nums ${
                                p.onHand <= 0 ? 'text-highlight font-semibold' : 'text-text-muted'
                              }`}
                            >
                              Stok: {p.onHand} (Min. {p.minStock})
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 pr-4 tabular-nums">
                        <p className="text-[13px] font-semibold text-on-surface">{p.sku}</p>
                        <p className="text-[11px] text-text-muted">{p.barcode || '-'}</p>
                      </td>
                      <td className="py-3.5 pr-4 text-[13px] text-on-surface-subtle">{p.categoryName}</td>
                      <td className="py-3.5 pr-4 tabular-nums text-[13px] text-text-muted">
                        {formatRupiah(p.buyPrice)}
                      </td>
                      <td className="py-3.5 pr-4 tabular-nums text-[14px] font-semibold text-on-surface">
                        {formatRupiah(p.sellPrice)}
                      </td>
                      <td className="py-3.5 pr-4">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-semibold ${
                            p.active ? 'bg-success-soft text-success-text' : 'bg-surface-subtle text-text-muted'
                          }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${p.active ? 'bg-success' : 'bg-text-muted'}`} />
                          {p.active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openPriceHistory(p)}
                            className="px-2.5 py-1.5 rounded border border-border-subtle text-[12px] text-text-muted hover:text-on-surface hover:bg-surface-subtle"
                          >
                            Riwayat Harga
                          </button>
                          {canWrite && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(p)}
                                className="px-3 py-1.5 rounded border border-border-subtle text-on-surface hover:bg-surface-subtle text-[12px] font-semibold"
                              >
                                Ubah
                              </button>
                              <button
                                type="button"
                                onClick={() => setArchiveTarget(p)}
                                className="px-2.5 py-1.5 rounded border border-border-subtle text-danger-text hover:bg-danger-soft text-[12px] font-semibold"
                              >
                                Arsip
                              </button>
                            </>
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

      {/* Add/Edit Product Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `Ubah Produk: ${editing.name}` : 'Tambah Produk Baru'}
      >
        <form onSubmit={handleSaveProduct} className="flex flex-col gap-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">SKU</span>
              <input
                type="text"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                required
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Barcode (Opsional)</span>
              <input
                type="text"
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              />
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-on-surface-subtle">Nama Produk</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="rounded border border-border-subtle px-3 py-2 text-[14px]"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Kategori</span>
              <select
                value={categoryCode}
                onChange={(e) => setCategoryCode(e.target.value)}
                className="rounded border border-border-subtle px-3 py-2 text-[14px]"
              >
                {categories.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Stok Minimum</span>
              <input
                type="number"
                min={0}
                value={minStockText}
                onChange={(e) => setMinStockText(e.target.value)}
                required
                className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Harga Beli (Rp)</span>
              <input
                type="text"
                inputMode="numeric"
                value={buyPriceText}
                disabled={Boolean(editing && !canUpdatePrice)}
                onChange={(e) => setBuyPriceText(e.target.value.replace(/[^\d]/g, ''))}
                required
                className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums disabled:bg-surface-subtle"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Harga Jual (Rp)</span>
              <input
                type="text"
                inputMode="numeric"
                value={sellPriceText}
                disabled={Boolean(editing && !canUpdatePrice)}
                onChange={(e) => setSellPriceText(e.target.value.replace(/[^\d]/g, ''))}
                required
                className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums disabled:bg-surface-subtle"
              />
            </label>
          </div>
          {!editing && (
            <label className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-on-surface-subtle">Stok Awal</span>
              <input
                type="number"
                min={0}
                value={initialStockText}
                onChange={(e) => setInitialStockText(e.target.value)}
                className="rounded border border-border-subtle px-3 py-2 text-[14px] tabular-nums"
              />
            </label>
          )}
          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-on-surface-subtle">Foto Produk (Opsional)</span>
            <div className="flex items-center gap-3 rounded-lg border border-dashed border-border-subtle bg-warm-canvas/60 p-3">
              <SafeImage
                src={imageUrl || null}
                alt={name || 'Pratinjau Foto Produk'}
                className="w-20 h-16 rounded object-cover border border-border-subtle shrink-0 bg-surface"
              />
              <div className="flex flex-col gap-1.5 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-surface border border-border-subtle text-[12px] font-semibold text-on-surface hover:bg-surface-subtle cursor-pointer">
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                      upload
                    </span>
                    <span>{processingImage ? 'Memproses...' : imageUrl ? 'Ganti Foto' : 'Upload Foto'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={handleImageUpload}
                      disabled={processingImage}
                      className="sr-only"
                    />
                  </label>
                  {imageUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setImageUrl('');
                        setImageError(null);
                      }}
                      className="px-2.5 py-1.5 rounded border border-border-subtle text-[12px] font-medium text-danger-text hover:bg-danger-soft"
                    >
                      Hapus Foto
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-text-muted">
                  Format JPG, PNG, atau WebP. Foto otomatis dioptimalkan saat diunggah.
                </p>
                {imageError && <p className="text-[11px] text-danger-text font-medium">{imageError}</p>}
              </div>
            </div>
          </div>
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
              disabled={submitting || processingImage}
              className="px-5 py-2 rounded bg-primary text-on-primary text-[13px] font-semibold hover:bg-on-primary-soft"
            >
              {submitting ? 'Menyimpan...' : 'Simpan Produk'}
            </button>
          </div>
        </form>
      </Modal>

      {/* CSV Import Modal */}
      <Modal
        open={csvOpen}
        onClose={() => setCsvOpen(false)}
        title="Impor Produk via CSV"
        subtitle="Format kolom: sku,nama,kategori(MTB/LIPAT/ROAD/SPAREPART/AKSESORIS),harga_beli,harga_jual,min_stok,stok_awal,barcode"
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleImportCsv} className="flex flex-col gap-4">
          <textarea
            rows={7}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="w-full rounded border border-border-subtle p-3 font-mono text-[12px]"
          />
          {csvResult && (
            <div className="rounded-md bg-warm-canvas border border-border-subtle p-3 text-[13px]">
              <p className="font-semibold text-success-text">Berhasil mengimpor {csvResult.created} produk.</p>
              {csvResult.errors.length > 0 && (
                <ul className="mt-2 list-disc list-inside text-danger-text text-[12px]">
                  {csvResult.errors.map((err, i) => (
                    <li key={i}>
                      Baris {err.line}: {err.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCsvOpen(false)}
              className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
            >
              Tutup
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded bg-primary text-on-primary text-[13px] font-semibold"
            >
              Jalankan Impor
            </button>
          </div>
        </form>
      </Modal>

      {/* Price History Modal */}
      <Modal
        open={Boolean(historyProduct)}
        onClose={() => setHistoryProduct(null)}
        title={historyProduct ? `Riwayat Harga: ${historyProduct.name}` : ''}
      >
        <div className="flex flex-col gap-2 max-h-72 overflow-y-auto">
          {priceHistory.length === 0 ? (
            <p className="text-[13px] text-text-muted py-4 text-center">Belum ada perubahan harga tercatat.</p>
          ) : (
            priceHistory.map((h) => (
              <div key={h.id} className="p-3 rounded bg-warm-canvas text-[12px] flex flex-col gap-1">
                <div className="flex justify-between font-semibold">
                  <span>{h.changed_by_name}</span>
                  <span className="text-text-muted">{formatWIB(h.created_at)}</span>
                </div>
                <p className="tabular-nums">
                  Harga Beli: {formatRupiah(h.old_buy_price)} → {formatRupiah(h.new_buy_price)}
                </p>
                <p className="tabular-nums">
                  Harga Jual: {formatRupiah(h.old_sell_price)} → {formatRupiah(h.new_sell_price)}
                </p>
              </div>
            ))
          )}
        </div>
      </Modal>

      {/* Soft Delete Confirmation Modal */}
      <Modal
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        title="Arsipkan Produk?"
        subtitle={archiveTarget ? `Produk "${archiveTarget.name}" akan disembunyikan dari POS tanpa menghapus riwayat transaksi.` : ''}
      >
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setArchiveTarget(null)}
            className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleArchiveProduct}
            className="px-4 py-2 rounded bg-danger text-white text-[13px] font-semibold"
          >
            Ya, Arsipkan
          </button>
        </div>
      </Modal>
    </AppShell>
  );
}
