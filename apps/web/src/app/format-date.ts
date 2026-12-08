import type { SmartPreferencesDto } from '../features/settings/smart-settings.api';

export type DisplayDateFormat = SmartPreferencesDto['dateFormat'];

export function todayPktIsoDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function formatDisplayDate(
  iso: string | null | undefined,
  format: DisplayDateFormat = 'dd/mm/yyyy'
): string {
  if (!iso || iso.trim().length < 10) {
    return '—';
  }

  const normalized = iso.slice(0, 10);

  if (format === 'yyyy-mm-dd') {
    return normalized;
  }

  const [year, month, day] = normalized.split('-');

  if (!year || !month || !day) {
    return normalized;
  }

  return `${day}/${month}/${year}`;
}

export function monthDateRange(ym: string): { from: string; to: string } {
  const [y, m] = ym.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y || 2026, m || 1, 0)).getUTCDate();

  return {
    from: `${ym}-01`,
    to: `${ym}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function isoYearMonth(offsetMonths = 0): string {
  const now = new Date();
  const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offsetMonths, 1));

  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}
