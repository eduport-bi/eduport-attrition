import { format, parse, isValid, startOfMonth, endOfMonth, subMonths } from 'date-fns';

export const ISO = 'yyyy-MM-dd';

export function toISO(d: Date): string {
  return format(d, ISO);
}

export function fromISO(s: string): Date | null {
  const d = parse(s, ISO, new Date());
  return isValid(d) ? d : null;
}

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
};

/**
 * Strict parser for the HRMS export date format `DD-Mon-YYYY` (e.g. 20-Jun-2023).
 * Also accepts real Date objects (xlsx cells typed as dates) and ISO `YYYY-MM-DD`.
 * Returns an ISO string, null when blank, or throws on an unparseable value.
 */
export function parseHrmsDate(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    if (!isValid(value)) throw new Error('Invalid date cell');
    return toISO(value);
  }
  if (typeof value === 'number') {
    // Excel serial date (days since 1899-12-30)
    const d = new Date(Math.round((value - 25569) * 86400 * 1000));
    if (!isValid(d)) throw new Error(`Invalid Excel date serial: ${value}`);
    return d.toISOString().slice(0, 10);
  }
  const s = String(value).trim();
  if (s === '') return null;

  const m = /^(\d{1,2})-([A-Za-z]{3,4})-(\d{4})$/.exec(s);
  if (m) {
    const day = Number(m[1]);
    const mon = MONTHS[m[2].toLowerCase()];
    const year = Number(m[3]);
    if (mon === undefined) throw new Error(`Bad month in date: ${s}`);
    const d = new Date(year, mon, day);
    if (d.getFullYear() !== year || d.getMonth() !== mon || d.getDate() !== day) {
      throw new Error(`Invalid calendar date: ${s}`);
    }
    return toISO(d);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    if (!fromISO(s)) throw new Error(`Invalid ISO date: ${s}`);
    return s;
  }
  throw new Error(`Unrecognised date format "${s}" (expected DD-Mon-YYYY)`);
}

export type DatePreset =
  | 'this_month'
  | 'last_month'
  | 'last_3_months'
  | 'last_6_months'
  | 'this_fy'
  | 'months'
  | 'custom';

export const PRESET_LABELS: Record<DatePreset, string> = {
  this_month: 'This month',
  last_month: 'Last month',
  last_3_months: 'Last 3 months',
  last_6_months: 'Last 6 months',
  this_fy: 'This FY (Apr-Mar)',
  months: 'Pick months',
  custom: 'Custom range',
};

export function presetRange(preset: DatePreset, now = new Date()): { start: string; end: string } {
  switch (preset) {
    case 'this_month':
      return { start: toISO(startOfMonth(now)), end: toISO(endOfMonth(now)) };
    case 'last_month': {
      const lm = subMonths(now, 1);
      return { start: toISO(startOfMonth(lm)), end: toISO(endOfMonth(lm)) };
    }
    case 'last_3_months':
      return { start: toISO(startOfMonth(subMonths(now, 2))), end: toISO(endOfMonth(now)) };
    case 'last_6_months':
      return { start: toISO(startOfMonth(subMonths(now, 5))), end: toISO(endOfMonth(now)) };
    case 'this_fy': {
      const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
      return { start: `${fyStartYear}-04-01`, end: `${fyStartYear + 1}-03-31` };
    }
    default:
      return { start: toISO(startOfMonth(subMonths(now, 1))), end: toISO(endOfMonth(now)) };
  }
}

/** `YYYY-MM` strings from `from` (inclusive) up to the current month. */
export function monthList(from = '2025-05', now = new Date()): string[] {
  const out: string[] = [];
  const [fy, fm] = from.split('-').map(Number);
  let y = fy;
  let m = fm;
  const endY = now.getFullYear();
  const endM = now.getMonth() + 1;
  while (y < endY || (y === endY && m <= endM)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

/** Selected months -> contiguous range from the earliest month start to the latest month end. */
export function monthsToRange(months: string[]): { start: string; end: string } | null {
  if (!months.length) return null;
  const sorted = [...months].sort();
  const first = fromISO(`${sorted[0]}-01`);
  const last = fromISO(`${sorted[sorted.length - 1]}-01`);
  if (!first || !last) return null;
  return { start: toISO(startOfMonth(first)), end: toISO(endOfMonth(last)) };
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = fromISO(iso);
  return d ? format(d, 'dd MMM yyyy') : iso;
}

export function fmtMonth(ym: string): string {
  const d = fromISO(`${ym}-01`);
  return d ? format(d, 'MMM yy') : ym;
}
