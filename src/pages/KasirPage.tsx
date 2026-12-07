import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { Modal } from '../components/ui/Modal';
import { SafeImage } from '../components/ui/SafeImage';
import { useAuth } from '../context/AuthContext';
import { apiFetch, ApiError } from '../lib/api';
import { formatRupiah, parseRupiahInput } from '../shared/money';
import { priceCart, type ProductScope } from '../shared/pricing';

interface PosProduct {
  id: number;
  sku: string;
  barcode: string | null;
  name: string;
  categoryCode: string;
  categoryName: string;
  scope: ProductScope;
  buyPrice: number;
  sellPrice: number;
  minStock: number;
  onHand: number;
  status: 'AMAN' | 'MENIPIS' | 'HABIS';
  imageUrl: string | null;
}

interface PosCategory {
  code: string;
  name: string;
}

interface PosCustomer {
  id: number;
  name: string;
  phone: string;
  category_code: string;
  category_name: string;
  base_discount_bps: number;
  credit_term_days: number;
  credit_limit: number;
  credit_limit_override: number | null;
  open_receivable: number;
}

interface ActiveShift {
  id: number;
  cashier_name: string;
  opening_cash: number;
  opened_at: string;
}

interface HeldCart {
  id: number;
  ref_code: string;
  cashier_name: string;
  customer_id: number | null;
  customer_name: string;
  manual_discount: number;
  items: { productId: number; qty: number }[];
  created_at: string;
}

type PayMethod = 'TUNAI' | 'QRIS' | 'TRANSFER' | 'KARTU';

interface CartItem {
  product: PosProduct;
  qty: number;
}

export function KasirPage() {
  const { user, store, pricingRules, refreshSession } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);

  const [products, setProducts] = useState<PosProduct[]>([]);
  const [categories, setCategories] = useState<PosCategory[]>([]);
  const [customers, setCustomers] = useState<PosCustomer[]>([]);
  const [shift, setShift] = useState<ActiveShift | null>(null);
  const [heldCarts, setHeldCarts] = useState<HeldCart[]>([]);
  const [loading, setLoading] = useState(true);

  const [activeCategory, setActiveCategory] = useState('SEMUA');
  const [searchQuery, setSearchQuery] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);
  const [manualDiscountText, setManualDiscountText] = useState('0');
  const [activeHeldId, setActiveHeldId] = useState<number | undefined>(undefined);

  const [paymentMethod, setPaymentMethod] = useState<PayMethod>('TUNAI');
  const [cashTenderedText, setCashTenderedText] = useState('');
  const [splitMode, setSplitMode] = useState(false);
  const [splitSecondMethod, setSplitSecondMethod] = useState<PayMethod>('QRIS');
  const [splitFirstAmountText, setSplitFirstAmountText] = useState('');
  const [allowCredit, setAllowCredit] = useState(false);

  const [shiftModalMode, setShiftModalMode] = useState<'OPEN' | 'CLOSE' | null>(null);
  const [shiftCashText, setShiftCashText] = useState('500000');
  const [shiftCloseResult, setShiftCloseResult] = useState<{
    expectedCash: number;
    closingCash: number;
    variance: number;
  } | null>(null);

  const [showHeldModal, setShowHeldModal] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [supervisorPin, setSupervisorPin] = useState('');
  const [pendingSubmitPinReason, setPendingSubmitPinReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const loadPosData = useCallback(async () => {
    setLoading(true);
    try {
      const [prodRes, custRes, shiftRes, heldRes] = await Promise.all([
        apiFetch<{ products: PosProduct[]; categories: PosCategory[] }>('/api/products'),
        apiFetch<{ customers: PosCustomer[] }>('/api/customers'),
        apiFetch<{ shift: ActiveShift | null }>('/api/pos/shift'),
        apiFetch<{ heldCarts: HeldCart[] }>('/api/pos/held'),
      ]);
      setProducts(prodRes.products);
      setCategories(prodRes.categories);
      setCustomers(custRes.customers);
      setShift(shiftRes.shift);
      setHeldCarts(heldRes.heldCarts);

      if (!selectedCustomerId) {
        const umum = custRes.customers.find((c) => c.category_code === 'UMUM') ?? custRes.customers[0];
        if (umum) setSelectedCustomerId(umum.id);
      }

      const resumeId = Number(searchParams.get('heldId') || 0);
      if (resumeId > 0) {
        const target = heldRes.heldCarts.find((h) => h.id === resumeId);
        if (target) {
          const resumed: CartItem[] = [];
          for (const line of target.items) {
            const p = prodRes.products.find((pr) => pr.id === line.productId);
            if (p) resumed.push({ product: p, qty: line.qty });
          }
          setCart(resumed);
          if (target.customer_id) setSelectedCustomerId(target.customer_id);
          setManualDiscountText(String(target.manual_discount || 0));
          setActiveHeldId(target.id);
          setSearchParams({}, { replace: true });
        }
      }
    } catch {
      setFeedback({ type: 'error', text: 'Gagal memuat data POS.' });
    } finally {
      setLoading(false);
    }
  }, [searchParams, selectedCustomerId, setSearchParams]);

  useEffect(() => {
    loadPosData();
  }, [loadPosData]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) ?? null,
    [customers, selectedCustomerId],
  );

  const manualDiscountVal = parseRupiahInput(manualDiscountText);

  const priced = useMemo(() => {
    return priceCart(
      {
        lines: cart.map((c) => ({
          productId: c.product.id,
          sku: c.product.sku,
          name: c.product.name,
          productCategory: c.product.scope,
          unitPrice: c.product.sellPrice,
          buyPrice: c.product.buyPrice,
          qty: c.qty,
        })),
        customerCategoryCode: selectedCustomer?.category_code ?? 'UMUM',
        manualDiscount: manualDiscountVal,
        ppnBps: store?.ppnBps ?? 1100,
      },
      pricingRules ?? undefined,
    );
  }, [cart, selectedCustomer, manualDiscountVal, store, pricingRules]);

  const filteredProducts = useMemo(() => {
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

  const addProductToCart = (product: PosProduct) => {
    setFeedback(null);
    if (product.onHand <= 0) {
      setFeedback({ type: 'error', text: `Stok ${product.name} sedang habis.` });
      return;
    }
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        if (existing.qty >= product.onHand) {
          setFeedback({ type: 'error', text: `Stok maksimum ${product.name} hanya ${product.onHand}.` });
          return prev;
        }
        return prev.map((i) => (i.product.id === product.id ? { ...i, qty: i.qty + 1 } : i));
      }
      return [...prev, { product, qty: 1 }];
    });
  };

  const adjustQty = (productId: number, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.product.id !== productId) return item;
          const nextQty = item.qty + delta;
          if (nextQty <= 0) return null;
          if (nextQty > item.product.onHand) {
            setFeedback({ type: 'error', text: `Stok ${item.product.name} tersisa ${item.product.onHand}.` });
            return item;
          }
          return { ...item, qty: nextQty };
        })
        .filter((x): x is CartItem => x !== null),
    );
  };

  const handleBarcodeKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const term = searchQuery.trim().toLowerCase();
    if (!term) return;
    const exact = products.find(
      (p) =>
        p.sku.toLowerCase() === term ||
        (p.barcode && p.barcode.toLowerCase() === term),
    );
    if (exact) {
      addProductToCart(exact);
      setSearchQuery('');
    } else if (filteredProducts.length === 1) {
      addProductToCart(filteredProducts[0]);
      setSearchQuery('');
    }
  };

  const canUseCredit = Boolean(selectedCustomer && selectedCustomer.credit_term_days > 0);
  const creditLimitEffective = selectedCustomer
    ? selectedCustomer.credit_limit_override ?? selectedCustomer.credit_limit
    : 0;

  const cashTendered = cashTenderedText ? parseRupiahInput(cashTenderedText) : priced.total;
  const computedChange = paymentMethod === 'TUNAI' && !splitMode && !allowCredit
    ? Math.max(0, cashTendered - priced.total)
    : 0;

  const submitSale = async (pinOverride?: string) => {
    if (cart.length === 0) return;
    if (!shift) {
      setShiftModalMode('OPEN');
      return;
    }

    setFeedback(null);
    setSubmitting(true);

    let payments: { method: PayMethod; amount: number }[] = [];
    if (allowCredit) {
      const dp = cashTenderedText ? parseRupiahInput(cashTenderedText) : 0;
      if (dp > 0) payments = [{ method: paymentMethod, amount: Math.min(dp, priced.total) }];
    } else if (splitMode) {
      const firstAmt = parseRupiahInput(splitFirstAmountText);
      const secondAmt = Math.max(0, priced.total - firstAmt);
      payments = [
        { method: paymentMethod, amount: firstAmt },
        { method: splitSecondMethod, amount: secondAmt },
      ].filter((p) => p.amount > 0);
    } else {
      const amt = paymentMethod === 'TUNAI' ? cashTendered : priced.total;
      payments = [{ method: paymentMethod, amount: amt }];
    }

    try {
      const res = await apiFetch<{ saleId: number; invoiceNo: string; changeDue: number }>('/api/pos/sales', {
        method: 'POST',
        body: JSON.stringify({
          idempotencyKey,
          customerId: selectedCustomerId,
          lines: cart.map((c) => ({ productId: c.product.id, qty: c.qty })),
          manualDiscount: manualDiscountVal,
          payments,
          allowCredit,
          supervisorPin: pinOverride || undefined,
          heldId: activeHeldId,
        }),
      });
      setPinModalOpen(false);
      setSupervisorPin('');
      setIdempotencyKey(crypto.randomUUID());
      await refreshSession();
      navigate(`/struk/${res.saleId}`);
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'BELOW_COST' || err.code === 'MANUAL_OVER_LIMIT')) {
        setPendingSubmitPinReason(err.message);
        setPinModalOpen(true);
      } else {
        setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal menyimpan transaksi.' });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleHoldCart = async () => {
    if (cart.length === 0) return;
    try {
      await apiFetch('/api/pos/held', {
        method: 'POST',
        body: JSON.stringify({
          customerId: selectedCustomerId,
          customerName: selectedCustomer?.name ?? 'Umum (Walk-in)',
          manualDiscount: manualDiscountVal,
          items: cart.map((c) => ({ productId: c.product.id, qty: c.qty })),
        }),
      });
      setCart([]);
      setManualDiscountText('0');
      setActiveHeldId(undefined);
      setFeedback({ type: 'success', text: 'Keranjang berhasil ditahan (Hold).' });
      await loadPosData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal menahan keranjang.' });
    }
  };

  const handleResumeHeld = (h: HeldCart) => {
    const resumed: CartItem[] = [];
    for (const line of h.items) {
      const p = products.find((pr) => pr.id === line.productId);
      if (p) resumed.push({ product: p, qty: line.qty });
    }
    setCart(resumed);
    if (h.customer_id) setSelectedCustomerId(h.customer_id);
    setManualDiscountText(String(h.manual_discount || 0));
    setActiveHeldId(h.id);
    setShowHeldModal(false);
  };

  const handleDeleteHeld = async (id: number) => {
    await apiFetch(`/api/pos/held/${id}`, { method: 'DELETE' });
    await loadPosData();
  };

  const handleShiftSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cash = parseRupiahInput(shiftCashText);
    try {
      if (shiftModalMode === 'OPEN') {
        const res = await apiFetch<{ shift: ActiveShift }>('/api/pos/shift/open', {
          method: 'POST',
          body: JSON.stringify({ openingCash: cash }),
        });
        setShift(res.shift);
        setShiftModalMode(null);
      } else if (shiftModalMode === 'CLOSE' && shift) {
        const res = await apiFetch<{ expectedCash: number; closingCash: number; variance: number }>(
          '/api/pos/shift/close',
          {
            method: 'POST',
            body: JSON.stringify({ shiftId: shift.id, closingCash: cash }),
          },
        );
        setShiftCloseResult(res);
        setShift(null);
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof ApiError ? err.message : 'Gagal memproses shift.' });
    }
  };

  return (
    <AppShell bodyBg="bg-warm-canvas">
      <main className="flex-1 grid grid-cols-1 xl:grid-cols-[1fr_390px] min-w-0 pb-24 lg:pb-0">
        {/* Left: Search, Barcode, Categories, Product Grid */}
        <section className="p-6 flex flex-col gap-5 min-w-0">
          {/* Header & Search / Barcode */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="font-headline text-[22px] font-bold text-on-surface">Kasir (POS)</h1>
              <div className="flex flex-wrap items-center gap-2 text-[13px] text-text-muted mt-0.5">
                <span>
                  {shift
                    ? `Shift Aktif (Modal ${formatRupiah(shift.opening_cash)})`
                    : 'Shift Belum Dibuka'}
                </span>
                <span>•</span>
                <span>Kasir: {user?.name}</span>
                {shift ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShiftCloseResult(null);
                      setShiftCashText(String(shift.opening_cash));
                      setShiftModalMode('CLOSE');
                    }}
                    className="ml-1 text-primary font-semibold hover:underline"
                  >
                    Tutup Shift
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setShiftCloseResult(null);
                      setShiftCashText('500000');
                      setShiftModalMode('OPEN');
                    }}
                    className="ml-1 text-highlight font-semibold hover:underline"
                  >
                    Buka Shift
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-72">
                <span
                  className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted text-[16px] pointer-events-none"
                  aria-hidden="true"
                >
                  search
                </span>
                <input
                  ref={barcodeInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleBarcodeKeyDown}
                  placeholder="Cari nama sepeda, SKU, atau scan barcode + Enter..."
                  className="w-full rounded-full border border-border-subtle bg-surface pl-10 pr-4 py-2 text-[14px] text-on-surface placeholder:text-text-muted focus:border-primary focus:ring-1 focus:ring-primary"
                />
              </div>
              <button
                type="button"
                onClick={() => barcodeInputRef.current?.focus()}
                className="inline-flex items-center gap-2 bg-surface border border-border-subtle rounded-full px-4 py-2 text-[12px] font-semibold text-on-surface hover:border-primary transition-colors"
              >
                <span className="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">
                  qr_code_scanner
                </span>
                <span>Scan Barcode</span>
              </button>
              <button
                type="button"
                onClick={() => setShowHeldModal(true)}
                className="inline-flex items-center gap-1.5 bg-surface border border-border-subtle rounded-full px-3.5 py-2 text-[12px] font-semibold text-on-surface hover:border-primary transition-colors"
              >
                <span className="material-symbols-outlined text-[16px] text-warning-text">pause_circle</span>
                <span>Hold ({heldCarts.length})</span>
              </button>
            </div>
          </div>

          {feedback && (
            <div
              role="status"
              className={`rounded-lg px-4 py-2.5 text-[13px] flex items-center justify-between ${
                feedback.type === 'error'
                  ? 'bg-danger-soft text-danger-text border border-danger/30'
                  : 'bg-success-soft text-success-text border border-success/30'
              }`}
            >
              <span>{feedback.text}</span>
              <button type="button" onClick={() => setFeedback(null)} className="text-[12px] underline">
                Tutup
              </button>
            </div>
          )}

          {/* Category Tabs */}
          <div role="tablist" aria-label="Kategori Produk" className="flex items-center gap-2 overflow-x-auto pb-1">
            <button
              role="tab"
              aria-selected={activeCategory === 'SEMUA'}
              type="button"
              onClick={() => setActiveCategory('SEMUA')}
              className={`px-4 py-2 rounded-full text-[12px] font-semibold whitespace-nowrap transition-colors ${
                activeCategory === 'SEMUA'
                  ? 'bg-primary text-on-primary'
                  : 'bg-surface border border-border-subtle text-on-surface-subtle hover:border-primary'
              }`}
            >
              Semua Produk
            </button>
            {categories.map((cat) => (
              <button
                key={cat.code}
                role="tab"
                aria-selected={activeCategory === cat.code}
                type="button"
                onClick={() => setActiveCategory(cat.code)}
                className={`px-4 py-2 rounded-full text-[12px] font-semibold whitespace-nowrap transition-colors ${
                  activeCategory === cat.code
                    ? 'bg-primary text-on-primary'
                    : 'bg-surface border border-border-subtle text-on-surface-subtle hover:border-primary'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>

          {/* Product Grid */}
          {loading ? (
            <div className="py-12 text-center text-[14px] text-text-muted">Memuat katalog produk...</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-stretch">
              {filteredProducts.map((prod) => (
                <button
                  key={prod.id}
                  type="button"
                  onClick={() => addProductToCart(prod)}
                  disabled={prod.onHand <= 0}
                  className="text-left bg-surface rounded-lg p-4 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.04)] hover:border-primary disabled:opacity-60 transition-colors duration-150 flex flex-col justify-between gap-3 cursor-pointer h-full"
                >
                  <div className="flex flex-col gap-3 w-full">
                    <div className="relative rounded-md overflow-hidden bg-surface-subtle h-36 w-full">
                      <SafeImage
                        src={prod.imageUrl}
                        alt={prod.name}
                        className="w-full h-full object-cover"
                      />
                      <span
                        className={`absolute top-2 right-2 px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums ${
                          prod.status === 'AMAN'
                            ? 'bg-success-soft text-success-text'
                            : prod.status === 'MENIPIS'
                              ? 'bg-warning-soft text-warning-text'
                              : 'bg-danger-soft text-danger-text'
                        }`}
                      >
                        Stok: {prod.onHand}
                      </span>
                    </div>
                    <div>
                      <h2 className="text-[16px] font-semibold text-on-surface line-clamp-1">{prod.name}</h2>
                      <p className="text-[13px] text-text-muted tabular-nums">{prod.sku}</p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-1 w-full">
                    <span className="text-[14px] font-semibold text-primary tabular-nums">
                      {formatRupiah(prod.sellPrice)}
                    </span>
                    <span className="w-8 h-8 rounded bg-primary-soft text-primary inline-flex items-center justify-center">
                      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        add
                      </span>
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Right: Cart Panel */}
        <aside
          aria-label="Keranjang Belanja"
          className="bg-surface border-t xl:border-t-0 xl:border-l border-border-subtle p-6 flex flex-col justify-between gap-5"
        >
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between pb-3 border-b border-border-subtle">
              <div>
                <h2 className="text-[16px] font-semibold text-on-surface">Keranjang Belanja</h2>
                <p className="text-[12px] text-text-muted">
                  {cart.reduce((s, c) => s + c.qty, 0)} item dipilih
                </p>
              </div>
              <div className="flex items-center gap-3">
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={handleHoldCart}
                    className="text-[12px] font-semibold text-primary hover:underline"
                  >
                    Tahan
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setCart([]);
                    setManualDiscountText('0');
                    setActiveHeldId(undefined);
                  }}
                  className="text-[12px] font-semibold text-danger-text hover:underline"
                >
                  Kosongkan
                </button>
              </div>
            </div>

            {/* Customer Selector */}
            <div className="flex flex-col gap-1">
              <label htmlFor="pos-customer" className="text-[12px] font-medium text-on-surface-subtle">
                Pelanggan &amp; Kategori Harga
              </label>
              <select
                id="pos-customer"
                value={selectedCustomerId ?? ''}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  setSelectedCustomerId(id);
                  setAllowCredit(false);
                }}
                className="w-full rounded border border-border-subtle bg-surface px-3 py-2 text-[13px] text-on-surface focus:border-primary focus:ring-1 focus:ring-primary"
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} — {c.category_name}
                    {c.base_discount_bps > 0 ? ` (${(c.base_discount_bps / 100).toFixed(0)}%)` : ''}
                  </option>
                ))}
              </select>
              {canUseCredit && selectedCustomer && (
                <p className="text-[11px] text-text-muted tabular-nums">
                  Termin B2B {selectedCustomer.credit_term_days} hari · Sisa Plafon:{' '}
                  {formatRupiah(Math.max(0, creditLimitEffective - selectedCustomer.open_receivable))}
                </p>
              )}
            </div>

            {/* Cart Items */}
            <div className="flex flex-col gap-2.5 max-h-64 overflow-y-auto pr-1">
              {cart.length === 0 ? (
                <div className="py-8 text-center text-[13px] text-text-muted bg-warm-canvas rounded-md border border-dashed border-border-subtle">
                  Klik produk di sebelah kiri atau scan barcode untuk memulai transaksi.
                </div>
              ) : (
                priced.lines.map((line) => (
                  <div
                    key={line.sku}
                    className="flex items-center justify-between gap-3 p-3 rounded-md bg-warm-canvas"
                  >
                    <div className="min-w-0">
                      <p className="text-[14px] font-semibold text-on-surface truncate">{line.name}</p>
                      <p className="text-[12px] text-text-muted tabular-nums">
                        {formatRupiah(line.unitPrice)}
                        {line.discountSource && (
                          <span className="ml-1.5 text-success-text font-medium">
                            (-{(line.discountBps / 100).toFixed(0)}% {line.discountSource})
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => adjustQty(line.productId!, -1)}
                        aria-label="Kurangi jumlah"
                        className="w-7 h-7 rounded bg-surface border border-border-subtle inline-flex items-center justify-center text-on-surface hover:border-primary"
                      >
                        <span className="material-symbols-outlined text-[15px]">remove</span>
                      </button>
                      <span className="text-[14px] font-semibold tabular-nums w-5 text-center">{line.qty}</span>
                      <button
                        type="button"
                        onClick={() => adjustQty(line.productId!, 1)}
                        aria-label="Tambah jumlah"
                        className="w-7 h-7 rounded bg-surface border border-border-subtle inline-flex items-center justify-center text-on-surface hover:border-primary"
                      >
                        <span className="material-symbols-outlined text-[15px]">add</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Manual Discount */}
            <div className="flex items-center justify-between gap-3 pt-1">
              <label htmlFor="diskon-manual" className="text-[13px] text-on-surface-subtle">
                Diskon Manual (Rp)
              </label>
              <input
                id="diskon-manual"
                type="text"
                inputMode="numeric"
                value={manualDiscountText}
                onChange={(e) => setManualDiscountText(e.target.value.replace(/[^\d]/g, ''))}
                className="w-36 text-right rounded border border-border-subtle bg-surface px-3 py-1.5 text-[13px] tabular-nums focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </div>

            {priced.warnings.length > 0 && (
              <div className="rounded bg-warning-soft px-3 py-2 text-[12px] text-warning-text">
                {priced.warnings.includes('MANUAL_OVER_LIMIT')
                  ? 'Diskon manual melebihi batas kasir; membutuhkan PIN Supervisor saat bayar.'
                  : 'Terdapat harga di bawah modal; membutuhkan PIN Supervisor.'}
              </div>
            )}
          </div>

          {/* Totals & Payment Methods */}
          <div className="flex flex-col gap-4 border-t border-border-subtle pt-4">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-text-muted">Subtotal</span>
                <span className="text-on-surface tabular-nums">{formatRupiah(priced.subtotal)}</span>
              </div>
              {priced.autoDiscountTotal > 0 && (
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-text-muted">Diskon Kategori / Grosir</span>
                  <span className="text-success-text tabular-nums">- {formatRupiah(priced.autoDiscountTotal)}</span>
                </div>
              )}
              {priced.manualDiscountApplied > 0 && (
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-text-muted">Diskon Manual</span>
                  <span className="text-danger-text tabular-nums">- {formatRupiah(priced.manualDiscountApplied)}</span>
                </div>
              )}
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-text-muted">PPN ({((store?.ppnBps ?? 1100) / 100).toFixed(0)}%)</span>
                <span className="text-on-surface tabular-nums">{formatRupiah(priced.ppn)}</span>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-border-subtle">
                <span className="text-[16px] font-semibold text-on-surface">Total</span>
                <span className="text-[22px] font-bold text-primary tabular-nums">
                  {formatRupiah(priced.total)}
                </span>
              </div>
            </div>

            {/* Payment Method Buttons */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-on-surface-subtle">Metode Pembayaran</span>
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-on-surface-subtle cursor-pointer">
                    <input
                      type="checkbox"
                      checked={splitMode}
                      onChange={(e) => {
                        setSplitMode(e.target.checked);
                        if (e.target.checked) setAllowCredit(false);
                      }}
                      className="rounded border-border-subtle text-primary focus:ring-primary"
                    />
                    Bayar Campuran
                  </label>
                  {canUseCredit && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-primary font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowCredit}
                        onChange={(e) => {
                          setAllowCredit(e.target.checked);
                          if (e.target.checked) setSplitMode(false);
                        }}
                        className="rounded border-border-subtle text-primary focus:ring-primary"
                      />
                      Piutang / Termin
                    </label>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(['TUNAI', 'QRIS', 'TRANSFER', 'KARTU'] as PayMethod[]).map((method) => {
                  const icon =
                    method === 'TUNAI'
                      ? 'payments'
                      : method === 'QRIS'
                        ? 'qr_code_2'
                        : method === 'TRANSFER'
                          ? 'account_balance'
                          : 'credit_card';
                  const label =
                    method === 'TUNAI'
                      ? 'Tunai'
                      : method === 'QRIS'
                        ? 'QRIS'
                        : method === 'TRANSFER'
                          ? 'Transfer'
                          : 'Kartu';
                  const active = paymentMethod === method;
                  return (
                    <button
                      key={method}
                      type="button"
                      onClick={() => setPaymentMethod(method)}
                      className={`flex items-center justify-center gap-2 py-2 px-3 rounded border text-[12px] font-semibold transition-colors ${
                        active
                          ? 'border-primary bg-primary-soft text-on-primary-soft'
                          : 'border-border-subtle bg-surface text-on-surface-subtle hover:border-primary'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                        {icon}
                      </span>
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              {paymentMethod === 'TUNAI' && !splitMode && !allowCredit && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <label htmlFor="cash-tendered" className="text-[12px] text-text-muted">
                    Uang Diterima (Rp)
                  </label>
                  <input
                    id="cash-tendered"
                    type="text"
                    inputMode="numeric"
                    value={cashTenderedText}
                    onChange={(e) => setCashTenderedText(e.target.value.replace(/[^\d]/g, ''))}
                    placeholder={String(priced.total)}
                    className="w-36 text-right rounded border border-border-subtle px-3 py-1.5 text-[13px] tabular-nums"
                  />
                </div>
              )}

              {computedChange > 0 && (
                <div className="flex justify-between text-[13px] font-semibold text-success-text tabular-nums">
                  <span>Kembalian</span>
                  <span>{formatRupiah(computedChange)}</span>
                </div>
              )}

              {splitMode && (
                <div className="rounded bg-warm-canvas p-2.5 flex flex-col gap-2 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span>Nominal {paymentMethod}</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={splitFirstAmountText}
                      onChange={(e) => setSplitFirstAmountText(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="0"
                      className="w-32 text-right rounded border border-border-subtle bg-surface px-2.5 py-1 tabular-nums"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Sisa via</span>
                    <select
                      value={splitSecondMethod}
                      onChange={(e) => setSplitSecondMethod(e.target.value as PayMethod)}
                      className="rounded border border-border-subtle bg-surface px-2 py-1 text-[12px]"
                    >
                      {(['TUNAI', 'QRIS', 'TRANSFER', 'KARTU'] as PayMethod[]).map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {allowCredit && (
                <div className="rounded bg-primary-soft/60 p-2.5 flex items-center justify-between gap-2 text-[12px]">
                  <span>Uang Muka / DP (opsional)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={cashTenderedText}
                    onChange={(e) => setCashTenderedText(e.target.value.replace(/[^\d]/g, ''))}
                    placeholder="0"
                    className="w-32 text-right rounded border border-border-subtle bg-surface px-2.5 py-1 tabular-nums"
                  />
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={cart.length === 0 || submitting}
              onClick={() => submitSale()}
              className="w-full inline-flex items-center justify-center gap-2 bg-highlight text-on-highlight rounded py-3.5 px-6 text-[16px] font-semibold hover:bg-on-highlight-soft disabled:opacity-50 transition-colors duration-150"
            >
              <span>{submitting ? 'Memproses...' : 'Bayar'}</span>
            </button>
          </div>
        </aside>
      </main>

      {/* Open / Close Shift Modal */}
      <Modal
        open={Boolean(shiftModalMode)}
        onClose={() => setShiftModalMode(null)}
        title={shiftModalMode === 'OPEN' ? 'Buka Shift Kasir' : 'Tutup Shift & Rekonsiliasi Kas'}
        subtitle={shiftModalMode === 'OPEN' ? 'Masukkan kas awal laci sebelum memproses pembayaran.' : 'Hitung total uang tunai fisik di laci kasir.'}
      >
        {shiftCloseResult ? (
          <div className="flex flex-col gap-3 text-[14px] tabular-nums">
            <div className="flex justify-between">
              <span className="text-text-muted">Kas Seharusnya (Sistem)</span>
              <span className="font-semibold">{formatRupiah(shiftCloseResult.expectedCash)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-text-muted">Kas Fisik Dilaporkan</span>
              <span className="font-semibold">{formatRupiah(shiftCloseResult.closingCash)}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-border-subtle font-bold">
              <span>Selisih</span>
              <span className={shiftCloseResult.variance === 0 ? 'text-success-text' : 'text-danger-text'}>
                {formatRupiah(shiftCloseResult.variance)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShiftModalMode(null)}
              className="mt-2 bg-primary text-on-primary rounded py-2.5 font-semibold"
            >
              Selesai
            </button>
          </div>
        ) : (
          <form onSubmit={handleShiftSubmit} className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-on-surface-subtle">
                {shiftModalMode === 'OPEN' ? 'Saldo Kas Awal Laci (Rp)' : 'Total Kas Fisik Akhir (Rp)'}
              </span>
              <input
                type="text"
                inputMode="numeric"
                value={shiftCashText}
                onChange={(e) => setShiftCashText(e.target.value.replace(/[^\d]/g, ''))}
                required
                className="w-full rounded border border-border-subtle px-3.5 py-2.5 text-[15px] tabular-nums focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShiftModalMode(null)}
                className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded bg-primary text-on-primary text-[13px] font-semibold hover:bg-on-primary-soft"
              >
                {shiftModalMode === 'OPEN' ? 'Buka Shift' : 'Simpan & Tutup Shift'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Held Carts Modal */}
      <Modal
        open={showHeldModal}
        onClose={() => setShowHeldModal(false)}
        title="Keranjang Ditahan (Hold)"
        subtitle="Pilih keranjang untuk dilanjutkan di kasir."
      >
        <div className="flex flex-col gap-3 max-h-80 overflow-y-auto">
          {heldCarts.length === 0 ? (
            <p className="text-[13px] text-text-muted text-center py-6">Tidak ada keranjang ditahan.</p>
          ) : (
            heldCarts.map((h) => (
              <div
                key={h.id}
                className="p-3 rounded-lg border border-border-subtle bg-warm-canvas flex items-center justify-between gap-3"
              >
                <div>
                  <p className="text-[14px] font-semibold text-on-surface">{h.ref_code}</p>
                  <p className="text-[12px] text-text-muted">
                    {h.customer_name} · {h.items.reduce((s, i) => s + i.qty, 0)} item · Kasir: {h.cashier_name}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDeleteHeld(h.id)}
                    className="px-2.5 py-1.5 rounded border border-border-subtle text-[12px] text-danger-text hover:bg-danger-soft"
                  >
                    Hapus
                  </button>
                  <button
                    type="button"
                    onClick={() => handleResumeHeld(h)}
                    className="px-3 py-1.5 rounded bg-primary text-on-primary text-[12px] font-semibold hover:bg-on-primary-soft"
                  >
                    Lanjut
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </Modal>

      {/* Supervisor PIN Modal */}
      <Modal
        open={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        title="Otorisasi PIN Supervisor"
        subtitle={pendingSubmitPinReason || 'Diperlukan persetujuan Owner / Admin.'}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitSale(supervisorPin);
          }}
          className="flex flex-col gap-4"
        >
          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-on-surface-subtle">PIN Supervisor</span>
            <input
              type="password"
              inputMode="numeric"
              value={supervisorPin}
              onChange={(e) => setSupervisorPin(e.target.value)}
              placeholder="Masukkan PIN 4-8 digit"
              required
              autoFocus
              className="w-full rounded border border-border-subtle px-3.5 py-2.5 text-[15px] tabular-nums focus:border-primary focus:ring-1 focus:ring-primary"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPinModalOpen(false)}
              className="px-4 py-2 rounded border border-border-subtle text-[13px] font-semibold"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded bg-highlight text-on-highlight text-[13px] font-semibold"
            >
              Otorisasi &amp; Bayar
            </button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
