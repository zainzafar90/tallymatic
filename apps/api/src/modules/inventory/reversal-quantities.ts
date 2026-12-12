import { toMinor } from '@tezaccount/shared';
import { reservedAmounts } from '../ledger/reversal-balances.js';

interface Movement {
  id: string;
  quantity: string;
  posted: string | null;
  reversed: string | null;
}

export function reservedQuantities(asOf: string, rows: Movement[]) {
  return reservedAmounts(asOf, rows.map(({ quantity, ...row }) => ({ ...row, amount: toMinor(quantity, 4) })));
}
