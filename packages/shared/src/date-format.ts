export type DisplayDateFormat = 'dd-mm-yyyy' | 'dd/mm/yyyy' | 'yyyy-mm-dd';

export const DEFAULT_DISPLAY_DATE_FORMAT: DisplayDateFormat = 'dd-mm-yyyy';

export function formatDisplayDate(
  iso: string | null | undefined,
  format: DisplayDateFormat = DEFAULT_DISPLAY_DATE_FORMAT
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

  const sep = format === 'dd/mm/yyyy' ? '/' : '-';

  return `${day}${sep}${month}${sep}${year}`;
}
