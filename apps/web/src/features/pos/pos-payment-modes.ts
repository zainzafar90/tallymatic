import type { ParseKeys } from 'i18next';

export const PAYMENT_MODE_KEYS: Record<string, ParseKeys<'pos'>> = {
  cash: 'cart.payment.cash',
  card: 'cart.payment.card',
  online_wallet: 'cart.payment.online_wallet',
  credit: 'cart.payment.credit',
};
