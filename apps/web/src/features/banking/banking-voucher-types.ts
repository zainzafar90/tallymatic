import type { ParseKeys } from 'i18next';

type BankingKey = ParseKeys<'banking'>;

const VOUCHER_TYPE_KEYS: Record<string, BankingKey> = {
  SR: 'voucherTypes.SR',
  RSR: 'voucherTypes.RSR',
  VP: 'voucherTypes.VP',
  VPW: 'voucherTypes.VP',
  EP: 'voucherTypes.EP',
  ER: 'voucherTypes.ER',
  TRI: 'voucherTypes.TR',
  TRO: 'voucherTypes.TR',
  CN: 'voucherTypes.CN',
  JN: 'voucherTypes.JN',
  CLM: 'voucherTypes.CLM',
};

export function voucherTypeKey(voucherType: string): BankingKey | null {
  return VOUCHER_TYPE_KEYS[voucherType] ?? null;
}

export function bankVoucherLabel(translate: (key: BankingKey) => string, voucherType: string, fallback: string): string {
  const key = voucherTypeKey(voucherType);

  return key ? translate(key) : fallback;
}
