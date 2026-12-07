export interface DateOption {
  value: string;
  label: string;
}

export const MONTH_OPTIONS: DateOption[] = [
  { value: '0', label: 'January' },
  { value: '1', label: 'February' },
  { value: '2', label: 'March' },
  { value: '3', label: 'April' },
  { value: '4', label: 'May' },
  { value: '5', label: 'June' },
  { value: '6', label: 'July' },
  { value: '7', label: 'August' },
  { value: '8', label: 'September' },
  { value: '9', label: 'October' },
  { value: '10', label: 'November' },
  { value: '11', label: 'December' },
];

export function parseIsoDate(iso: string | null | undefined): Date | undefined {
  if (!iso) {
    return undefined;
  }

  const trimmed = iso.trim().slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);

  if (!match) {
    return undefined;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day, 12, 0, 0, 0);

  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return undefined;
  }

  return parsed;
}

export function toIsoDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

export function buildYearOptions(focusYear: number): DateOption[] {
  const minYear = Math.min(focusYear - 10, 2000);
  const maxYear = Math.max(focusYear + 10, 2040);
  const out: DateOption[] = [];

  for (let yr = maxYear; yr >= minYear; yr -= 1) {
    const label = String(yr);

    out.push({ value: label, label });
  }

  return out;
}
