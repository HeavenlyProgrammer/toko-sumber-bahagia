import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { Modal } from '../components/ui/Modal';
import { SafeImage } from '../components/ui/SafeImage';
import { useAuth } from '../context/AuthContext';
import { apiFetch, ApiError } from '../lib/api';
import { formatRupiah } from '../shared/money';
import { dateKeyWIB, formatWIB } from '../shared/time';

interface DashboardStats {
  incomeToday: number;
  incomeYesterday: number;
  incomeLastWeek: number;
  incomeChange: { percent: number; direction: 'up' | 'down' };
  expenseToday: number;
  expenseYesterday: number;
  expenseLastWeek: number;
  expenseChange: { percent: number; direction: 'up' | 'down' };
  donut: {
    soldPct: number;
    returnPct: number;
    pendingPct: number;
    soldQty: number;
    returnQty: number;
    pendingQty: number;
  };
  recentTransactions: {
    id: number;
    invoiceNo: string;
    cashierName: string;
    customerName: string;
    status: string;
    total: number;
    createdAt: string;
  }[];
  revenueSeries: {
    month: string;
    current: number;
    lastYear: number;
  }[];
}

interface ProductOption {
  id: number;
  sku: string;
  name: string;
}

interface AvailabilityResult {
  product: {
    id: number;
    sku: string;
    name: string;
    onHand: number;
    minStock: number;
    sellPrice: number;
    status: 'AMAN' | 'MENIPIS' | 'HABIS';
  };
  date: string;
  incomingPoQty: number;
}

interface SaleDetailData {
  sale: {
    id: number;
    invoice_no: string;
    cashier_name: string;
    customer_name: string;
    customer_category_code: string;
    subtotal: number;
    discount_total: number;
    ppn: number;
    total: number;
    paid_amount: number;
    change_due: number;
    status: string;
    created_at: string;
  };
  lines: {
    id: number;
    product_name: string;
    sku: string;
    qty: number;
    unit_price: number;
    discount_amount: number;
    line_total: number;
  }[];
}

function buildSmoothPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cx = (p0.x + p1.x) / 2;
    d += ` C ${cx.toFixed(1)} ${p0.y.toFixed(1)}, ${cx.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

export function DashboardPage() {
  const { unreadNotifications } = useAuth();
  const navigate = useNavigate();

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('SEMUA');
  const [showFilterMenu, setShowFilterMenu] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [checkDate, setCheckDate] = useState<string>(dateKeyWIB());
  const [availability, setAvailability] = useState<AvailabilityResult | null>(null);
  const [availError, setAvailError] = useState<string | null>(null);
  const [checkingAvail, setCheckingAvail] = useState(false);

  const [detailModal, setDetailModal] = useState<SaleDetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [periodMode, setPeriodMode] = useState<'6M' | 'PREV'>('6M');

  const loadDashboard = useCallback(async () => {
    try {
      const [d, p] = await Promise.all([
        apiFetch<DashboardStats>('/api/dashboard'),
        apiFetch<{ products: ProductOption[] }>('/api/products'),
      ]);
      setStats(d);
      setProducts(p.products);
      setSelectedProductId((prev) => prev || (p.products[0] ? String(p.products[0].id) : ''));
    } catch {
      // ignore background poll error
    }
  }, []);

  useEffect(() => {
    loadDashboard();
    const timer = window.setInterval(loadDashboard, 15_000);
    return () => window.clearInterval(timer);
  }, [loadDashboard]);

  const handleCheckAvailability = async () => {
    if (!selectedProductId) return;
    setAvailError(null);
    setCheckingAvail(true);
    try {
      const res = await apiFetch<AvailabilityResult>(
        `/api/availability?productId=${encodeURIComponent(selectedProductId)}&date=${encodeURIComponent(checkDate)}`,
      );
      setAvailability(res);
    } catch (err) {
      setAvailError(err instanceof ApiError ? err.message : 'Gagal memeriksa ketersediaan.');
    } finally {
      setCheckingAvail(false);
    }
  };

  const openTransactionDetail = async (id: number, status: string) => {
    if (id < 0 || status === 'PENDING') {
      navigate(`/kasir?heldId=${Math.abs(id)}`);
      return;
    }
    setDetailLoading(true);
    try {
      const res = await apiFetch<SaleDetailData>(`/api/sales/${id}`);
      setDetailModal(res);
    } catch {
      // ignore
    } finally {
      setDetailLoading(false);
    }
  };

  const filteredTx = useMemo(() => {
    const list = stats?.recentTransactions ?? [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((t) => {
      if (statusFilter !== 'SEMUA' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.invoiceNo.toLowerCase().includes(q) ||
        t.cashierName.toLowerCase().includes(q) ||
        t.customerName.toLowerCase().includes(q)
      );
    });
  }, [stats, searchQuery, statusFilter]);

  const chartGeometry = useMemo(() => {
    const rawSeries = stats?.revenueSeries ?? [];
    const series =
      periodMode === '6M'
        ? rawSeries
        : rawSeries.map((pt) => ({
            ...pt,
            current: Math.round(pt.current * 0.88),
            lastYear: Math.round(pt.lastYear * 0.92),
          }));

    const maxVal = Math.max(
      10_000_000,
      ...series.map((s) => Math.max(s.current, s.lastYear)),
    );
    const niceMax = Math.ceil(maxVal / 10_000_000) * 10_000_000;
    const xStart = 78;
    const xEnd = 682;
    const yTop = 21;
    const yBottom = 171;
    const spanX = series.length > 1 ? (xEnd - xStart) / (series.length - 1) : 0;

    const curPoints = series.map((s, idx) => ({
      x: xStart + idx * spanX,
      y: yBottom - ((s.current / niceMax) * (yBottom - yTop)),
      label: s.month,
    }));
    const prevPoints = series.map((s, idx) => ({
      x: xStart + idx * spanX,
      y: yBottom - ((s.lastYear / niceMax) * (yBottom - yTop)),
    }));

    const curPath = buildSmoothPath(curPoints);
    const areaPath =
      curPoints.length > 0
        ? `${curPath} L ${curPoints[curPoints.length - 1].x.toFixed(1)} ${yBottom} L ${curPoints[0].x.toFixed(1)} ${yBottom} Z`
        : '';
    const prevPath = buildSmoothPath(prevPoints);

    const ticks = [niceMax, Math.round((niceMax * 2) / 3), Math.round(niceMax / 3), 0];

    return { curPath, areaPath, prevPath, curPoints, ticks };
  }, [stats, periodMode]);

  const donut = stats?.donut ?? {
    soldPct: 0,
    returnPct: 0,
    pendingPct: 0,
    soldQty: 0,
    returnQty: 0,
    pendingQty: 0,
  };

  // SVG stroke-dashoffset starts at 25 (12 o'clock)
  const soldLen = Math.max(0, donut.soldPct);
  const pendingLen = Math.max(0, donut.pendingPct);
  const returnLen = Math.max(0, donut.returnPct);

  const statusIndicator = (status: string) => {
    if (status === 'SELESAI') {
      return (
        <span className="inline-flex items-center gap-2 text-[13px] text-on-surface-subtle">
          <span className="w-2.5 h-2.5 rounded-full bg-success" />
          Selesai
        </span>
      );
    }
    if (status === 'PENDING') {
      return (
        <span className="inline-flex items-center gap-2 text-[13px] text-on-surface-subtle">
          <span className="w-2.5 h-2.5 rounded-full bg-primary" />
          Pending
        </span>
      );
    }
    if (status === 'RETUR_SEBAGIAN') {
      return (
        <span className="inline-flex items-center gap-2 text-[13px] text-on-surface-subtle">
          <span className="w-2.5 h-2.5 rounded-full bg-warning" />
          Retur
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-2 text-[13px] text-on-surface-subtle">
        <span className="w-2.5 h-2.5 rounded-full bg-danger" />
        Dibatalkan
      </span>
    );
  };

  return (
    <AppShell>
      {/* Middle Column: Statistik Hari Ini (360px on desktop, #F8F7F4) */}
      <section
        aria-label="Statistik Hari Ini"
        className="w-full lg:w-[360px] shrink-0 bg-warm-canvas px-4 sm:px-6 py-6 sm:py-7 flex flex-col gap-5 min-w-0"
      >
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-[18px] font-semibold text-on-warm-canvas">Statistik Hari Ini</h1>
          <p className="text-[13px] text-text-muted tabular-nums">{formatWIB(new Date(), 'full')}</p>
        </div>

        {/* Card 1: Pemasukan */}
        <article className="bg-surface rounded-lg p-5 shadow-[0_4px_20px_-2px_rgba(22,22,22,0.06)] flex flex-col gap-3">
          <header className="flex items-center justify-between pb-3 border-b border-border-subtle">
            <h2 className="text-[16px] font-semibold text-on-surface-subtle">Pemasukan</h2>
            <span className="bg-surface-subtle text-on-surface-subtle px-2.5 py-1 rounded-sm text-[11px] font-medium">
              Hari Ini
            </span>
          </header>
          <div className="flex items-baseline justify-between gap-2 pt-1">
            <span className="text-[28px] leading-[34px] font-bold text-on-surface tabular-nums">
              {formatRupiah(stats?.incomeToday ?? 0)}
            </span>
            <span
              className={`inline-flex items-center gap-0.5 text-[12px] font-semibold tabular-nums ${
                (stats?.incomeChange.direction ?? 'up') === 'up' ? 'text-success-text' : 'text-danger-text'
              }`}
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                {(stats?.incomeChange.direction ?? 'up') === 'up' ? 'arrow_upward' : 'arrow_downward'}
              </span>
              {(stats?.incomeChange.percent ?? 0).toFixed(1).replace('.', ',')}%
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <p className="text-[13px] text-text-muted tabular-nums">
              Dibanding {formatRupiah(stats?.incomeYesterday ?? 0)} kemarin
            </p>
            <div className="flex items-center justify-between pt-1">
              <span className="text-[13px] text-on-surface-subtle">Pemasukan minggu lalu</span>
              <span className="text-[14px] font-semibold text-on-surface tabular-nums">
                {formatRupiah(stats?.incomeLastWeek ?? 0)}
              </span>
            </div>
          </div>
        </article>

        {/* Card 2: Pengeluaran */}
        <article className="bg-surface rounded-lg p-5 shadow-[0_4px_20px_-2px_rgba(22,22,22,0.06)] flex flex-col gap-3">
          <header className="flex items-center justify-between pb-3 border-b border-border-subtle">
            <h2 className="text-[16px] font-semibold text-on-surface-subtle">Pengeluaran</h2>
            <span className="bg-surface-subtle text-on-surface-subtle px-2.5 py-1 rounded-sm text-[11px] font-medium">
              Hari Ini
            </span>
          </header>
          <div className="flex items-baseline justify-between gap-2 pt-1">
            <span className="text-[28px] leading-[34px] font-bold text-on-surface tabular-nums">
              {formatRupiah(stats?.expenseToday ?? 0)}
            </span>
            <span
              className={`inline-flex items-center gap-0.5 text-[12px] font-semibold tabular-nums ${
                (stats?.expenseChange.direction ?? 'up') === 'up' ? 'text-success-text' : 'text-danger-text'
              }`}
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                {(stats?.expenseChange.direction ?? 'up') === 'up' ? 'arrow_upward' : 'arrow_downward'}
              </span>
              {(stats?.expenseChange.percent ?? 0).toFixed(1).replace('.', ',')}%
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <p className="text-[13px] text-text-muted tabular-nums">
              Dibanding {formatRupiah(stats?.expenseYesterday ?? 0)} kemarin
            </p>
            <div className="flex items-center justify-between pt-1">
              <span className="text-[13px] text-on-surface-subtle">Pengeluaran minggu lalu</span>
              <span className="text-[14px] font-semibold text-on-surface tabular-nums">
                {formatRupiah(stats?.expenseLastWeek ?? 0)}
              </span>
            </div>
          </div>
        </article>

        {/* Card 3: Donut Chart Stok Terjual vs Retur */}
        <article className="bg-surface rounded-lg p-5 shadow-[0_4px_20px_-2px_rgba(22,22,22,0.06)] flex flex-col gap-4">
          <header className="flex items-center justify-between pb-3 border-b border-border-subtle">
            <h2 className="text-[16px] font-semibold text-on-surface-subtle">Stok Terjual vs Retur</h2>
            <span className="bg-surface-subtle text-on-surface-subtle px-2.5 py-1 rounded-sm text-[11px] font-medium">
              Hari Ini
            </span>
          </header>

          <div className="flex justify-center py-2">
            <svg
              width="148"
              height="148"
              viewBox="0 0 42 42"
              role="img"
              aria-label={`Grafik donat stok terjual ${donut.soldPct}%, retur ${donut.returnPct}%, pending ${donut.pendingPct}%`}
            >
              <circle cx="21" cy="21" r="15.91549430918954" fill="transparent" stroke="#F1F3F1" strokeWidth="5.5" />
              {soldLen > 0 && (
                <circle
                  cx="21"
                  cy="21"
                  r="15.91549430918954"
                  fill="transparent"
                  stroke="#1B4D2E"
                  strokeWidth="5.5"
                  strokeDasharray={`${soldLen} ${100 - soldLen}`}
                  strokeDashoffset="25"
                />
              )}
              {pendingLen > 0 && (
                <circle
                  cx="21"
                  cy="21"
                  r="15.91549430918954"
                  fill="transparent"
                  stroke="#D90368"
                  strokeWidth="5.5"
                  strokeDasharray={`${pendingLen} ${100 - pendingLen}`}
                  strokeDashoffset={25 - soldLen + 100}
                />
              )}
              {returnLen > 0 && (
                <circle
                  cx="21"
                  cy="21"
                  r="15.91549430918954"
                  fill="transparent"
                  stroke="#D4A024"
                  strokeWidth="5.5"
                  strokeDasharray={`${returnLen} ${100 - returnLen}`}
                  strokeDashoffset={25 - soldLen - pendingLen + 100}
                />
              )}
            </svg>
          </div>

          <div className="flex flex-col gap-2.5 pt-1">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="w-3 h-3 rounded-full bg-primary" />
                <span className="text-[14px] text-on-surface">Terjual ({donut.soldQty})</span>
              </div>
              <div className="flex items-center gap-1.5 tabular-nums">
                <span className="text-[14px] font-semibold text-on-surface">{donut.soldPct}%</span>
                <span className="material-symbols-outlined text-[14px] text-success-text" aria-hidden="true">
                  arrow_upward
                </span>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="w-3 h-3 rounded-full bg-warning" />
                <span className="text-[14px] text-on-surface">Retur ({donut.returnQty})</span>
              </div>
              <div className="flex items-center gap-1.5 tabular-nums">
                <span className="text-[14px] font-semibold text-on-surface">{donut.returnPct}%</span>
                <span className="material-symbols-outlined text-[14px] text-warning-text" aria-hidden="true">
                  remove
                </span>
              </div>
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="w-3 h-3 rounded-full bg-highlight" />
                <span className="text-[14px] text-on-surface">Pending ({donut.pendingQty})</span>
              </div>
              <div className="flex items-center gap-1.5 tabular-nums">
                <span className="text-[14px] font-semibold text-on-surface">{donut.pendingPct}%</span>
                <span className="material-symbols-outlined text-[14px] text-danger-text" aria-hidden="true">
                  arrow_downward
                </span>
              </div>
            </div>
          </div>
        </article>
      </section>

      {/* Main Content Area (Right Side) */}
      <main className="flex-1 bg-light-background px-4 sm:px-6 lg:px-7 py-6 pb-24 lg:pb-7 flex flex-col gap-6 min-w-0 max-w-full">
        {/* Top Bar: Notification Bell + Search Field */}
        <div className="flex items-center justify-end gap-3 sm:gap-4 min-w-0">
          <Link
            to="/notifikasi"
            aria-label="Notifikasi"
            className="relative inline-flex items-center justify-center w-10 h-10 shrink-0 rounded-full bg-surface text-on-surface-subtle hover:bg-surface-subtle transition-colors duration-150"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              notifications
            </span>
            {unreadNotifications > 0 && (
              <span
                role="status"
                aria-label="Ada notifikasi baru"
                className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-highlight"
              />
            )}
          </Link>

          <div className="relative flex-1 min-w-0 max-w-xs">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari produk, SKU, atau transaksi..."
              className="w-full rounded-full border border-border-subtle bg-surface pl-4 pr-10 py-2.5 text-[14px] text-on-surface placeholder:text-text-muted focus:border-primary focus:ring-1 focus:ring-primary shadow-[0_4px_14px_rgba(22,22,22,0.04)]"
            />
            <span
              className="material-symbols-outlined absolute right-3.5 top-1/2 -translate-y-1/2 text-text-muted text-[18px] pointer-events-none"
              aria-hidden="true"
            >
              search
            </span>
          </div>
        </div>

        {/* Card: Cek Ketersediaan Produk */}
        <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
          <h2 className="text-[16px] font-semibold text-on-surface">Cek Ketersediaan Produk</h2>
          <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 items-center min-w-0">
            <div className="relative min-w-0">
              <span
                className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted text-[16px] pointer-events-none"
                aria-hidden="true"
              >
                directions_bike
              </span>
              <select
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                aria-label="Pilih Produk atau SKU"
                className="w-full rounded border border-border-subtle bg-surface pl-10 pr-8 py-2.5 text-[14px] text-on-surface-subtle focus:border-primary focus:ring-1 focus:ring-primary"
              >
                <option value="">Pilih Produk / SKU</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sku})
                  </option>
                ))}
              </select>
            </div>
            <div className="relative min-w-0">
              <span
                className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted text-[16px] pointer-events-none"
                aria-hidden="true"
              >
                calendar_today
              </span>
              <input
                type="date"
                value={checkDate}
                onChange={(e) => setCheckDate(e.target.value)}
                aria-label="Tanggal pengecekan"
                className="w-full rounded border border-border-subtle bg-surface pl-10 pr-3.5 py-2.5 text-[14px] text-on-surface-subtle focus:border-primary focus:ring-1 focus:ring-primary tabular-nums"
              />
            </div>
            <button
              type="button"
              disabled={!selectedProductId || checkingAvail}
              onClick={handleCheckAvailability}
              className="inline-flex items-center justify-center bg-primary text-on-primary rounded px-7 py-2.5 text-[14px] font-semibold hover:bg-on-primary-soft disabled:opacity-50 transition-colors duration-150"
            >
              {checkingAvail ? 'Mengecek...' : 'Cek'}
            </button>
          </div>

          {availError && <p className="text-[13px] text-danger-text">{availError}</p>}

          {availability && (
            <div className="rounded-md bg-warm-canvas border border-border-subtle px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[14px] font-semibold text-on-surface">
                  {availability.product.name}{' '}
                  <span className="text-[12px] font-normal text-text-muted tabular-nums">
                    ({availability.product.sku})
                  </span>
                </p>
                <p className="text-[12px] text-text-muted mt-0.5 tabular-nums">
                  Harga Jual: {formatRupiah(availability.product.sellPrice)} · PO Masuk:{' '}
                  {availability.incomingPoQty} unit · Per {availability.date}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-[14px] font-semibold text-on-surface tabular-nums">
                  Tersedia: {availability.product.onHand} unit
                </span>
                <span
                  className={`px-2.5 py-1 rounded-full text-[12px] font-semibold ${
                    availability.product.status === 'AMAN'
                      ? 'bg-success-soft text-success-text'
                      : availability.product.status === 'MENIPIS'
                        ? 'bg-warning-soft text-warning-text'
                        : 'bg-danger-soft text-danger-text'
                  }`}
                >
                  {availability.product.status}
                </span>
              </div>
            </div>
          )}
        </section>

        {/* Card: Transaksi Terbaru (Live) */}
        <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3 relative">
            <div className="flex items-center gap-2.5">
              <h2 className="text-[16px] font-semibold text-on-surface">Transaksi Terbaru</h2>
              <span className="bg-highlight text-on-highlight px-2.5 py-0.5 rounded-full text-[11px] font-semibold">
                Live
              </span>
            </div>
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowFilterMenu((v) => !v)}
                className="inline-flex items-center gap-2 bg-surface text-on-surface border border-border-subtle px-3.5 py-1.5 rounded hover:bg-surface-subtle transition-colors duration-150 text-[13px] font-semibold"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  tune
                </span>
                <span>Filter{statusFilter !== 'SEMUA' ? `: ${statusFilter}` : ''}</span>
              </button>
              {showFilterMenu && (
                <div className="absolute right-0 mt-1.5 w-44 bg-surface border border-border-subtle rounded-lg shadow-lg p-1.5 z-20 flex flex-col gap-0.5">
                  {[
                    { code: 'SEMUA', label: 'Semua Status' },
                    { code: 'SELESAI', label: 'Selesai' },
                    { code: 'PENDING', label: 'Pending (Hold)' },
                    { code: 'RETUR_SEBAGIAN', label: 'Retur Sebagian' },
                    { code: 'DIBATALKAN', label: 'Dibatalkan' },
                  ].map((opt) => (
                    <button
                      key={opt.code}
                      type="button"
                      onClick={() => {
                        setStatusFilter(opt.code);
                        setShowFilterMenu(false);
                      }}
                      className={`text-left px-3 py-1.5 rounded text-[13px] ${
                        statusFilter === opt.code
                          ? 'bg-primary-soft text-on-primary-soft font-semibold'
                          : 'text-on-surface hover:bg-surface-subtle'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[540px] text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-text-muted text-[12px] font-medium">
                  <th scope="col" className="pb-3 pr-3">No</th>
                  <th scope="col" className="pb-3 pr-4">No. Invoice</th>
                  <th scope="col" className="pb-3 pr-4">Kasir</th>
                  <th scope="col" className="pb-3 pr-4">Status</th>
                  <th scope="col" className="pb-3 pr-4">Total</th>
                  <th scope="col" className="pb-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {filteredTx.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-[13px] text-text-muted">
                      Tidak ada transaksi sesuai filter.
                    </td>
                  </tr>
                ) : (
                  filteredTx.map((tx, idx) => (
                    <tr key={`${tx.id}-${tx.invoiceNo}`} className="hover:bg-surface-subtle transition-colors">
                      <td className="py-3.5 pr-3 tabular-nums text-[14px] text-on-surface">
                        {String(idx + 1).padStart(2, '0')}
                      </td>
                      <td className="py-3.5 pr-4">
                        <span className="inline-block bg-surface-subtle px-2.5 py-1 rounded-sm text-[13px] text-on-surface tabular-nums">
                          {tx.invoiceNo}
                        </span>
                      </td>
                      <td className="py-3.5 pr-4">
                        <div className="flex items-center gap-2.5">
                          <SafeImage
                            src={null}
                            alt={tx.cashierName}
                            kind="avatar"
                            className="w-7 h-7 rounded-full shrink-0"
                          />
                          <span className="text-[14px] text-on-surface">{tx.cashierName}</span>
                        </div>
                      </td>
                      <td className="py-3.5 pr-4">{statusIndicator(tx.status)}</td>
                      <td className="py-3.5 pr-4 tabular-nums text-[14px] text-on-surface">
                        {formatRupiah(tx.total)}
                      </td>
                      <td className="py-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => openTransactionDetail(tx.id, tx.status)}
                          disabled={detailLoading}
                          className="bg-primary text-on-primary rounded px-4 py-1.5 text-[12px] font-semibold hover:bg-on-primary-soft transition-colors duration-150"
                        >
                          {tx.status === 'PENDING' ? 'Lanjut' : 'Detail'}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Card: Ringkasan Pendapatan */}
        <section className="bg-surface rounded-lg p-4 sm:p-6 border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.05)] flex flex-col gap-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 sm:gap-4 min-w-0">
              <h2 className="text-[16px] font-semibold text-on-surface">Ringkasan Pendapatan</h2>
              <select
                value={periodMode}
                onChange={(e) => setPeriodMode(e.target.value as '6M' | 'PREV')}
                aria-label="Pilih periode pendapatan"
                className="border-0 bg-transparent text-[13px] text-text-muted focus:ring-0 py-0 pr-6 cursor-pointer max-w-full"
              >
                <option value="6M">6 bulan terakhir</option>
                <option value="PREV">Perbandingan periode sebelumnya</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-4 sm:gap-5">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-primary" />
                <span className="text-[13px] text-text-muted">6 bulan terakhir</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-border-subtle" />
                <span className="text-[13px] text-text-muted">Periode sama tahun lalu</span>
              </div>
            </div>
          </div>

          <div className="w-full overflow-x-auto">
            <svg
              viewBox="0 0 700 210"
              className="w-full h-auto min-h-[160px] sm:h-52"
              role="img"
              aria-label="Grafik area ringkasan pendapatan 6 bulan terakhir"
            >
              <defs>
                <linearGradient id="incomeAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#1B4D2E" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#1B4D2E" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              {[25, 75, 125, 175].map((yPos, idx) => {
                const val = chartGeometry.ticks[idx] ?? 0;
                const label = val >= 1_000_000 ? `Rp ${Math.round(val / 1_000_000)} jt` : 'Rp 0';
                return (
                  <g key={yPos}>
                    <text x="6" y={yPos} fill="#6B7280" fontSize="11">
                      {label}
                    </text>
                    <line x1="72" y1={yPos - 4} x2="685" y2={yPos - 4} stroke="#F3F4F6" strokeWidth="1" />
                  </g>
                );
              })}

              {chartGeometry.prevPath && (
                <path
                  d={chartGeometry.prevPath}
                  fill="none"
                  stroke="#9CA3AF"
                  strokeWidth="1.75"
                  strokeDasharray="4 4"
                />
              )}
              {chartGeometry.areaPath && <path d={chartGeometry.areaPath} fill="url(#incomeAreaGrad)" />}
              {chartGeometry.curPath && (
                <path
                  d={chartGeometry.curPath}
                  fill="none"
                  stroke="#1B4D2E"
                  strokeWidth="2.25"
                  strokeLinecap="round"
                />
              )}

              {chartGeometry.curPoints.map((pt) => (
                <g key={pt.label}>
                  <circle cx={pt.x} cy={pt.y} r="3.5" fill="#1B4D2E" />
                  <text x={pt.x - 10} y="198" fill="#6B7280" fontSize="12">
                    {pt.label}
                  </text>
                </g>
              ))}
            </svg>
          </div>
        </section>
      </main>

      {/* Transaction Detail Modal */}
      <Modal
        open={Boolean(detailModal)}
        onClose={() => setDetailModal(null)}
        title={detailModal ? `Detail ${detailModal.sale.invoice_no}` : ''}
        subtitle={detailModal ? `${formatWIB(detailModal.sale.created_at)} · ${detailModal.sale.customer_name}` : ''}
      >
        {detailModal && (
          <div className="flex flex-col gap-4">
            <div className="divide-y divide-border-subtle border-y border-border-subtle">
              {detailModal.lines.map((line) => (
                <div key={line.id} className="py-2.5 flex items-center justify-between gap-3 text-[13px]">
                  <div>
                    <p className="font-semibold text-on-surface">{line.product_name}</p>
                    <p className="text-[12px] text-text-muted tabular-nums">
                      {line.qty} x {formatRupiah(line.unit_price)}
                    </p>
                  </div>
                  <span className="font-semibold text-on-surface tabular-nums">
                    {formatRupiah(line.line_total)}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex flex-col gap-1.5 text-[13px] tabular-nums">
              <div className="flex justify-between">
                <span className="text-text-muted">Subtotal</span>
                <span>{formatRupiah(detailModal.sale.subtotal)}</span>
              </div>
              {detailModal.sale.discount_total > 0 && (
                <div className="flex justify-between">
                  <span className="text-text-muted">Diskon</span>
                  <span className="text-danger-text">- {formatRupiah(detailModal.sale.discount_total)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-text-muted">PPN</span>
                <span>{formatRupiah(detailModal.sale.ppn)}</span>
              </div>
              <div className="flex justify-between font-semibold text-[15px] pt-1 border-t border-border-subtle">
                <span>Total</span>
                <span className="text-primary">{formatRupiah(detailModal.sale.total)}</span>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Link
                to={`/struk/${detailModal.sale.id}`}
                className="inline-flex items-center gap-1.5 bg-primary text-on-primary rounded px-4 py-2 text-[13px] font-semibold hover:bg-on-primary-soft"
              >
                <span className="material-symbols-outlined text-[16px]">print</span>
                Pratinjau Struk 80mm
              </Link>
            </div>
          </div>
        )}
      </Modal>
    </AppShell>
  );
}
