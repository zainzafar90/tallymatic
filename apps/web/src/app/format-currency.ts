const RTL_SCRIPT = /[\u0590-\u08FF]/;
const LRI = '\u2066';
const PDI = '\u2069';
const BIDI_CONTROLS = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

export function formatSignedNumber(amount: number): string {
  const safeAmount = Number.isFinite(amount) && amount !== 0 ? amount : 0;

  return safeAmount.toLocaleString('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatCurrency(amount: number, prefix = 'PKR'): string {
  const formatted = formatSignedNumber(amount);

  return prefix ? `${prefix} ${formatted}` : formatted;
}

export function formatDisplayCurrency(amount: number, prefix = 'PKR'): string {
  const formatted = formatSignedNumber(amount);

  if (!prefix) {
    return formatted;
  }

  const number = RTL_SCRIPT.test(prefix) ? isolateLtr(formatted) : formatted;

  return `${prefix} ${number}`;
}

export function isolateLtr(value: string | number): string {
  return `${LRI}${value}${PDI}`;
}

export function stripBidiControls(text: string): string {
  return text.replace(BIDI_CONTROLS, '');
}

export function formatPkr(amount: number): string {
  return formatCurrency(amount, 'PKR');
}
