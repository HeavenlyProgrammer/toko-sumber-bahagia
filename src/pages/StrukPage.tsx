import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiFetch, ApiError } from '../lib/api';
import { formatRupiah } from '../shared/money';
import { formatWIB } from '../shared/time';

interface SaleReceiptPayload {
  sale: {
    id: number;
    invoice_no: string;
    cashier_name: string;
    customer_name: string;
    customer_category_code: string;
    subtotal: number;
    discount_total: number;
    manual_discount: number;
    ppn: number;
    total: number;
    paid_amount: number;
    change_due: number;
    status: string;
    created_at: string;
  };
  lines: {
    id: number;
    sku: string;
    product_name: string;
    qty: number;
    unit_price: number;
    discount_amount: number;
    line_total: number;
  }[];
  payments: {
    id: number;
    method: string;
    amount: number;
  }[];
  store: {
    storeName: string;
    address: string;
    phone: string;
  };
}

export function StrukPage() {
  const { id } = useParams();
  const [data, setData] = useState<SaleReceiptPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    apiFetch<SaleReceiptPayload>(`/api/sales/${id}`)
      .then(setData)
      .catch((err) => {
        setError(err instanceof ApiError ? err.message : 'Gagal memuat data struk.');
      });
  }, [id]);

  return (
    <div className="min-h-screen bg-warm-canvas text-on-surface flex flex-col">
      {/* Task Flow Contextual Header */}
      <header className="bg-surface border-b border-border-subtle px-6 py-4 flex flex-wrap items-center justify-between gap-4 sticky top-0 z-20 no-print">
        <div className="flex items-center gap-3">
          <Link
            to="/kasir"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-border-subtle text-on-surface hover:bg-surface-subtle text-[12px] font-semibold transition-colors"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              arrow_back
            </span>
            <span>Kembali ke Kasir</span>
          </Link>
          <div>
            <h1 className="text-[16px] font-semibold text-on-surface">Pratinjau Struk Thermal (80mm)</h1>
            {data && (
              <p className="text-[11px] text-text-muted tabular-nums">
                {data.sale.invoice_no} · Status: {data.sale.status}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Link
            to="/riwayat-transaksi"
            className="inline-flex items-center gap-2 bg-surface text-on-surface border border-border-subtle rounded px-4 py-2.5 text-[14px] font-semibold hover:bg-surface-subtle transition-colors"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              receipt_long
            </span>
            <span>Riwayat</span>
          </Link>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 bg-highlight text-on-highlight rounded px-5 py-2.5 text-[14px] font-semibold hover:opacity-90 transition-opacity"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              print
            </span>
            <span>Cetak Struk</span>
          </button>
        </div>
      </header>

      {/* Centered 80mm Thermal Receipt Sheet */}
      <main className="flex-1 p-6 lg:p-10 flex items-start justify-center">
        {error ? (
          <div className="bg-surface rounded-lg border border-border-subtle p-6 text-[14px] text-danger-text">
            {error}
          </div>
        ) : !data ? (
          <div className="bg-surface rounded-lg border border-border-subtle p-6 text-[14px] text-text-muted">
            Memuat struk transaksi...
          </div>
        ) : (
          <article className="thermal-sheet w-full max-w-sm bg-surface rounded-lg border border-border-subtle shadow-[0_4px_20px_-2px_rgba(22,22,22,0.08)] p-6 flex flex-col gap-4">
            <div className="text-center flex flex-col items-center gap-1 pb-3 border-b border-dashed border-border-subtle">
              <h2 className="text-[18px] font-bold text-on-surface uppercase">{data.store.storeName}</h2>
              <p className="text-[11px] text-text-muted">{data.store.address}</p>
              <p className="text-[11px] text-text-muted tabular-nums">Telp: {data.store.phone}</p>
            </div>

            <div className="flex flex-col gap-1 text-[13px] pb-3 border-b border-dashed border-border-subtle tabular-nums">
              <div className="flex justify-between">
                <span className="text-text-muted">No. Invoice</span>
                <span className="font-semibold text-on-surface">{data.sale.invoice_no}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">Tanggal</span>
                <span className="text-on-surface">{formatWIB(data.sale.created_at)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">Kasir</span>
                <span className="text-on-surface">{data.sale.cashier_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">Pelanggan</span>
                <span className="text-on-surface">{data.sale.customer_name}</span>
              </div>
            </div>

            {/* Line Items */}
            <div className="flex flex-col gap-2.5 pb-3 border-b border-dashed border-border-subtle">
              {data.lines.map((line) => (
                <div key={line.id} className="flex justify-between gap-2 text-[13px]">
                  <div>
                    <p className="font-semibold text-on-surface">{line.product_name}</p>
                    <p className="text-[11px] text-text-muted tabular-nums">
                      {line.qty} x {formatRupiah(line.unit_price)}
                      {line.discount_amount > 0 ? ` (Diskon ${formatRupiah(line.discount_amount)})` : ''}
                    </p>
                  </div>
                  <span className="font-semibold text-on-surface tabular-nums shrink-0">
                    {formatRupiah(line.line_total)}
                  </span>
                </div>
              ))}
            </div>

            {/* Totals */}
            <div className="flex flex-col gap-1.5 text-[13px] pb-3 border-b border-dashed border-border-subtle tabular-nums">
              <div className="flex justify-between">
                <span className="text-text-muted">Subtotal</span>
                <span className="text-on-surface">{formatRupiah(data.sale.subtotal)}</span>
              </div>
              {data.sale.discount_total > 0 && (
                <div className="flex justify-between">
                  <span className="text-text-muted">Total Diskon</span>
                  <span className="text-danger-text">- {formatRupiah(data.sale.discount_total)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-text-muted">PPN</span>
                <span className="text-on-surface">{formatRupiah(data.sale.ppn)}</span>
              </div>
              <div className="flex justify-between pt-1.5 border-t border-border-subtle">
                <span className="text-[16px] font-semibold text-on-surface">Total Bayar</span>
                <span className="text-[16px] font-bold text-primary">{formatRupiah(data.sale.total)}</span>
              </div>
            </div>

            {/* Payment & Footer */}
            <div className="flex flex-col gap-1 text-[13px] tabular-nums">
              <div className="flex justify-between">
                <span className="text-text-muted">Metode Bayar</span>
                <span className="font-semibold text-on-surface">
                  {data.payments.length > 0 ? data.payments.map((p) => p.method).join(' + ') : 'Termin / Piutang'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">Dibayar</span>
                <span className="text-on-surface">{formatRupiah(data.sale.paid_amount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">Kembalian</span>
                <span className="font-semibold text-success-text">{formatRupiah(data.sale.change_due)}</span>
              </div>
            </div>

            <p className="text-center text-[11px] text-text-muted pt-3 border-t border-dashed border-border-subtle">
              Terima kasih telah berbelanja di {data.store.storeName}. Barang yang sudah dibeli dapat diretur sesuai syarat dan ketentuan.
            </p>
          </article>
        )}
      </main>
    </div>
  );
}
