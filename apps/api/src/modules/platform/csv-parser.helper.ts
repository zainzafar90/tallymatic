import { toMinor } from '@tezaccount/shared';

export function parseCsvIsoDate(raw: string | undefined): string | null {
  const trimmed = (raw ?? '').trim();

  if (!trimmed) {
    return null;
  }

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  const dmyMatch = !isoMatch ? /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(trimmed) : null;

  if (!isoMatch && !dmyMatch) {
    return null;
  }

  const year = Number(isoMatch ? isoMatch[1] : dmyMatch?.[3]);
  const month = Number(isoMatch ? isoMatch[2] : dmyMatch?.[2]);
  const day = Number(isoMatch ? isoMatch[3] : dmyMatch?.[1]);
  const dt = new Date(Date.UTC(year, month - 1, day));

  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function sanitizeMoneyCsv(raw: string | undefined): bigint | null {
  if (!raw || raw.trim() === '') {
    return 0n;
  }

  const cleaned = raw.trim().replace(/^(?:pkr|rs\.?)\s*/i, '').replace(/,/g, '').trim();

  if (cleaned === '') {
    return 0n;
  }

  try {
    const val = toMinor(cleaned);

    return val >= 0n ? val : null;
  } catch {
    return null;
  }
}

export function sanitizePercentCsv(raw: string | undefined): number {
  if (!raw || raw.trim() === '') {
    return 0;
  }

  const cleaned = raw.trim().replace(/%$/g, '').replace(/,/g, '').trim();

  return Number(cleaned);
}

export function normalizePkPhone(raw: string | undefined): string | null {
  if (!raw) {
    return null;
  }

  const trimmed = raw.trim();

  if (!trimmed) {
    return null;
  }

  const digits = trimmed.replace(/[^\d+]/g, '');

  if (/^03\d{9}$/.test(digits)) {
    return `+92${digits.slice(1)}`;
  }

  if (/^923\d{9}$/.test(digits)) {
    return `+${digits}`;
  }

  if (/^\+923\d{9}$/.test(digits)) {
    return digits;
  }

  return trimmed;
}

export function parseCsvTable(csvText: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const text = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"' && field.trim().length === 0) {
      /* Only open quoted field at field start; preserve inch marks like 6.1" */
      field = '';
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 1;
      }

      row.push(field.trim());

      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }

      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());

    if (row.some((c) => c.length > 0)) {
      rows.push(row);
    }
  }

  if (rows.length < 2) {
    return [];
  }

  const headers = (rows[0] ?? []).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));

  return rows.slice(1).map((cols) => {
    const rec: Record<string, string> = {};

    headers.forEach((key, idx) => {
      rec[key] = cols[idx] ?? '';
    });

    if (cols.length > headers.length) {
      rec.__overflowcols = String(cols.length - headers.length);
    }

    return rec;
  });
}
