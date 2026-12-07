export function formatRupiah(n: number): string {
  const safe = Math.round(Number.isFinite(n) ? n : 0);
  const abs = Math.abs(safe);
  const formatted = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return safe < 0 ? `- Rp ${formatted}` : `Rp ${formatted}`;
}

/**
 * Computes round_half_up(amount * bps / 10000) using integer arithmetic.
 * 100 bps = 1%. Default PPN 11% = 1100 bps.
 */
export function percentBps(amount: number, bps: number): number {
  const a = Math.round(amount);
  const b = Math.round(bps);
  if (a <= 0 || b <= 0) return 0;
  return Math.floor((a * b + 5000) / 10000);
}

export function parseRupiahInput(raw: string | number): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
  }
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return 0;
  const parsed = Number.parseInt(digits, 10);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}
