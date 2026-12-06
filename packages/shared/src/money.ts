export type MinorUnits = bigint;

export function toMinor(value: string | number | bigint, scale = 2): MinorUnits {
  if (typeof value === 'bigint') return value;
  const factor = 10 ** scale;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Invalid monetary number: ${value}`);
    return BigInt(Math.round(value * factor));
  }
  const cleaned = value.trim().replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
    throw new Error(`Invalid monetary string: "${value}"`);
  }
  const neg = cleaned.startsWith('-');
  const unsigned = neg ? cleaned.slice(1) : cleaned;
  const [whole = '0', frac = ''] = unsigned.split('.');
  const padded = (frac + '0'.repeat(scale + 1)).slice(0, scale + 1);
  let minor = BigInt(whole) * BigInt(factor) + BigInt(padded.slice(0, scale));
  /* Half-up rounding on scale+1 digit */
  if (Number(padded[scale]) >= 5) {
    minor += 1n;
  }
  return neg ? -minor : minor;
}

export function minorToDecimalString(minor: MinorUnits, scale = 2): string {
  const neg = minor < 0n;
  const abs = neg ? -minor : minor;
  const factor = BigInt(10 ** scale);
  const whole = abs / factor;
  const frac = (abs % factor).toString().padStart(scale, '0');
  return `${neg ? '-' : ''}${whole.toString()}.${frac}`;
}

export function formatMinor(minor: MinorUnits, currency = 'PKR', scale = 2): string {
  const neg = minor < 0n;
  const abs = neg ? -minor : minor;
  const factor = BigInt(10 ** scale);
  const whole = abs / factor;
  const frac = (abs % factor).toString().padStart(scale, '0');
  const formattedWhole = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${currency} ${neg ? '-' : ''}${formattedWhole}.${frac}`;
}

export function mulBps(amountMinor: MinorUnits, bps: number): MinorUnits {
  if (!Number.isInteger(bps)) {
    throw new Error(`Basis points must be an integer, received ${bps}`);
  }
  const neg = (amountMinor < 0n) !== (bps < 0);
  const absAmount = amountMinor < 0n ? -amountMinor : amountMinor;
  const absBps = BigInt(Math.abs(bps));
  const quotient = (absAmount * absBps + 5000n) / 10000n;
  return neg ? -quotient : quotient;
}

export function pctToBps(pct: number): number {
  if (!Number.isFinite(pct)) throw new Error(`Invalid percentage: ${pct}`);
  return Math.round(pct * 100);
}

export function minorToNumber(minor: MinorUnits): number {
  return Number(minor) / 100;
}
