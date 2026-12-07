const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const BULAN_PENDEK = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function toWIBClock(d: Date): Date {
  return new Date(d.getTime() + WIB_OFFSET_MS);
}

export function todayRangeWIB(now: Date = new Date()): { start: Date; end: Date } {
  const wib = toWIBClock(now);
  const y = wib.getUTCFullYear();
  const m = wib.getUTCMonth();
  const day = wib.getUTCDate();
  const startUtcMs = Date.UTC(y, m, day, 0, 0, 0, 0) - WIB_OFFSET_MS;
  const endUtcMs = Date.UTC(y, m, day, 23, 59, 59, 999) - WIB_OFFSET_MS;
  return { start: new Date(startUtcMs), end: new Date(endUtcMs) };
}

export function yesterdayRangeWIB(now: Date = new Date()): { start: Date; end: Date } {
  const { start, end } = todayRangeWIB(now);
  return {
    start: new Date(start.getTime() - DAY_MS),
    end: new Date(end.getTime() - DAY_MS),
  };
}

export function lastWeekRangeWIB(now: Date = new Date()): { start: Date; end: Date } {
  const { start, end } = todayRangeWIB(now);
  return {
    start: new Date(start.getTime() - 7 * DAY_MS),
    end: new Date(end.getTime() - DAY_MS),
  };
}

export function monthRangeWIB(now: Date = new Date()): { start: Date; end: Date } {
  const wib = toWIBClock(now);
  const y = wib.getUTCFullYear();
  const m = wib.getUTCMonth();
  const startUtcMs = Date.UTC(y, m, 1, 0, 0, 0, 0) - WIB_OFFSET_MS;
  const nextMonthStartMs = Date.UTC(y, m + 1, 1, 0, 0, 0, 0) - WIB_OFFSET_MS;
  return { start: new Date(startUtcMs), end: new Date(nextMonthStartMs - 1) };
}

export function dateKeyWIB(d: Date = new Date()): string {
  const wib = toWIBClock(d);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const day = String(wib.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatWIB(
  input: Date | string,
  style: 'full' | 'short' | 'date' | 'time' = 'short',
): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return '-';
  const wib = toWIBClock(d);
  const dayName = HARI[wib.getUTCDay()];
  const dayNum = wib.getUTCDate();
  const monthName = BULAN_PENDEK[wib.getUTCMonth()];
  const year = wib.getUTCFullYear();
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  const mm = String(wib.getUTCMinutes()).padStart(2, '0');

  if (style === 'date') return `${dayNum} ${monthName} ${year}`;
  if (style === 'time') return `${hh}.${mm} WIB`;
  if (style === 'full') return `${dayName}, ${dayNum} ${monthName} ${year}, ${hh}.${mm} WIB`;
  return `${dayNum} ${monthName} ${year}, ${hh}.${mm} WIB`;
}
