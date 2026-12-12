import { chequeFormatSchema, formatMinor, minorStringToBigInt, type ChequeFormat } from '@tezaccount/shared';
import type { PdcDto } from '../banking.types';

export type ChequeField = keyof ChequeFormat['fields'];
export type ChequeDetails = Pick<PdcDto, 'id' | 'partyName' | 'issuingBankName' | 'chequeNumber' | 'chequeDate' | 'bankAccountCode' | 'amountMinor'>;

function field(x: number, y: number, width: number, size = 11, enabled = true) {
  return { x, y, width, size, enabled, bold: false, align: 'start' as const, rotation: 0 };
}

export const defaultFormat: ChequeFormat = {
  name: '', bank: '', width: 180, height: 80, pitch: 5, dateStyle: 'boxed', offsetX: 0, offsetY: 0, stars: true,
  fields: {
    date: field(130, 13, 42), payee: field(19, 26, 150), words: field(19, 37, 100, 10),
    amount: { ...field(126, 41, 46, 12), bold: true, align: 'end' },
    crossing: field(8, 12, 36, 9), number: field(18, 65, 70, 9, false),
  },
};

const units = [
  'Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
];
const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const scales = [
  [1000000000000000n, 'Quadrillion'], [1000000000000n, 'Trillion'], [1000000000n, 'Billion'],
  [1000000n, 'Million'], [1000n, 'Thousand'], [100n, 'Hundred'],
] as const;

function words(value: bigint): string {
  for (const [factor, label] of scales) {
    if (value >= factor) {
      const rest = value % factor;

      return words(value / factor) + ' ' + label + (rest ? ' ' + words(rest) : '');
    }
  }

  if (value < 20n) {
    return units[Number(value)] ?? '';
  }

  return tens[Number(value / 10n)] + (value % 10n ? ' ' + words(value % 10n) : '');
}

export function chequeAmount(raw: string, stars: boolean) {
  const amount = minorStringToBigInt(raw);

  if (amount <= 0n) {
    throw new RangeError('Expected positive PKR cheque amount');
  }

  const rupees = amount / 100n;
  const paisa = amount % 100n;
  const major = words(rupees) + (rupees === 1n ? ' Rupee' : ' Rupees');
  const minor = paisa ? ' and ' + words(paisa) + (paisa === 1n ? ' Paisa' : ' Paise') : '';
  const numeric = formatMinor(amount, '').trim();

  return { amount: stars ? '**' + numeric + '**' : numeric, words: major + minor + ' Only' };
}

export function chequeDate(iso: string, style: ChequeFormat['dateStyle']) {
  const joiner = { boxed: '', slash: '/', dash: '-' };

  return iso.split('-').reverse().join(joiner[style]);
}

export function parseFormatFile(text: string) {
  try {
    const data = chequeFormatSchema.safeParse(JSON.parse(text));

    return data.success && validLayout(data.data) ? data.data : null;
  } catch {
    return null;
  }
}

export function readFormats(key: string) {
  try {
    const raw = localStorage.getItem(key);
    const parsed = chequeFormatSchema.array().safeParse(JSON.parse(raw ?? '[]'));

    return { key, raw, formats: parsed.success ? parsed.data : [], writable: parsed.success };
  } catch {
    return { key, raw: null, formats: [], writable: false };
  }
}

export function validLayout(format: ChequeFormat) {
  if (!chequeFormatSchema.safeParse({ ...format, name: 'preview' }).success) {
    return false;
  }

  if (format.dateStyle === 'boxed' && format.pitch * 8 > format.fields.date.width) {
    return false;
  }

  return Object.values(format.fields).every(f => !f.enabled || (
    f.x + format.offsetX >= 0 && f.x + format.offsetX + f.width <= format.width
    && f.y + format.offsetY >= f.size * 25.4 / 72 && f.y + format.offsetY < format.height
  ));
}
