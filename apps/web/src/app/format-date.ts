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
