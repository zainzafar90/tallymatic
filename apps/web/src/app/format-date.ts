import {
  DEFAULT_DISPLAY_DATE_FORMAT,
  formatDisplayDate,
  type DisplayDateFormat,
} from '@tezaccount/shared';

export { DEFAULT_DISPLAY_DATE_FORMAT, formatDisplayDate, type DisplayDateFormat };

export function todayPktIsoDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function monthDateRange(ym: string): { from: string; to: string } {
  const [y, m] = ym.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y || 2026, m || 1, 0)).getUTCDate();

  return {
    from: `${ym}-01`,
    to: `${ym}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function isoYearMonth(offsetMonths = 0, now: Date = new Date()): string {
  const [y, m] = todayPktIsoDate(now).split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1 + offsetMonths, 1));

  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function currentMonthPeriod(now: Date = new Date()): { month: string; from: string; to: string } {
  const month = isoYearMonth(0, now);
  const range = monthDateRange(month);

  return { month, from: range.from, to: range.to };
}

const karachiTimestamp = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Karachi', dateStyle: 'short', timeStyle: 'medium',
});

export function formatKarachiTimestamp(timestamp: string): string {
  return karachiTimestamp.format(new Date(timestamp));
}
