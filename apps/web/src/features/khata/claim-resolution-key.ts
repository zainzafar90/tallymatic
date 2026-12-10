import type { ParseKeys } from 'i18next';
import type { ClaimResolution } from '@tezaccount/shared';

const RESOLUTION_KEYS: Record<ClaimResolution, ParseKeys<'ledger'>> = {
  direct_swap: 'resolution.direct_swap',
  invoice_credit: 'resolution.invoice_credit',
  partial_allowance: 'resolution.partial_allowance',
  cash_refund: 'resolution.cash_refund',
  supplier_replacement: 'resolution.supplier_replacement',
  supplier_credit: 'resolution.supplier_credit',
  written_off: 'resolution.written_off',
};

export function claimResolutionKey(resolution: string): ParseKeys<'ledger'> {
  return RESOLUTION_KEYS[resolution as ClaimResolution] ?? 'resolution.unknown';
}
