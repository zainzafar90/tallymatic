import { minorToDecimalString, toMinor } from '@tezaccount/shared';

const DEBIT_HEADERS = ['debit', 'closingdebit', 'openingdebit'];
const CREDIT_HEADERS = ['credit', 'closingcredit', 'openingcredit'];

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;

  for (const ch of line) {
    if (ch === '"') {
      quoted = !quoted;
    } else if (ch === ',' && !quoted) {
      cells.push(current);
      current = '';
    } else {
      current += ch;
    }
  }

  cells.push(current);

  return cells.map((cell) => cell.trim());
}

function sumColumn(rows: string[][], index: number): bigint {
  return rows.reduce((total, row) => {
    const raw = (row[index] ?? '').replace(/,/g, '');

    return raw === '' ? total : total + toMinor(raw);
  }, 0n);
}

function groupedMoney(minor: bigint): string {
  const [whole = '0', frac = '00'] = minorToDecimalString(minor).split('.');

  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac}`;
}

function summariseTrialBalance(header: string[], rows: string[][]): string | null {
  const dr = header.findIndex((h) => DEBIT_HEADERS.includes(h));
  const cr = header.findIndex((h) => CREDIT_HEADERS.includes(h));

  if (dr < 0 || cr < 0) {
    return null;
  }

  return `Dr ${groupedMoney(sumColumn(rows, dr))} / Cr ${groupedMoney(sumColumn(rows, cr))}`;
}

export function summariseImportTotals(entityType: string, csvText: string): string | null {
  const [headerLine, ...lines] = csvText.trim().split(/\r?\n/);
  const header = splitCsvLine(headerLine ?? '').map((h) => h.toLowerCase());
  const rows = lines.filter((l) => l.trim() !== '').map(splitCsvLine);

  try {
    if (entityType === 'opening_balances') {
      return summariseTrialBalance(header, rows);
    }

    if (entityType === 'customer_opening_balances' || entityType === 'supplier_opening_balances') {
      const amt = header.indexOf('amount');

      return amt < 0 ? null : `Total ${groupedMoney(sumColumn(rows, amt))}`;
    }
  } catch {
    return null;
  }

  return null;
}
