import type { ParseKeys } from 'i18next';

type SalesKey = ParseKeys<'sales'>;

const PAYMENT_MODE_KEYS: Record<string, SalesKey> = {
  cash: 'paymentModes.cash',
  bank_transfer: 'paymentModes.bank_transfer',
  cheque: 'paymentModes.cheque',
  pdc: 'paymentModes.pdc',
  card: 'paymentModes.card',
  online_wallet: 'paymentModes.online_wallet',
  contra: 'paymentModes.contra',
};

export function paymentModeKey(mode: string): SalesKey | null {
  return PAYMENT_MODE_KEYS[mode] ?? null;
}
