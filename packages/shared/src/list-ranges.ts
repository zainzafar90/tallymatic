import { toMinor } from './money.js';

export interface ListRanges {
  docNo?: string;
  numberFrom?: string;
  numberTo?: string;
  minAmount?: string;
  maxAmount?: string;
  minBalance?: string;
  maxBalance?: string;
}

function validRange(lower?: string, upper?: string) {
  const amount = /^-?\d{1,16}(\.\d{1,2})?$/;

  if ((lower !== undefined && !amount.test(lower)) || (upper !== undefined && !amount.test(upper))) {
    return false;
  }

  return lower === undefined || upper === undefined || toMinor(lower) <= toMinor(upper);
}

export function validListRanges(input: ListRanges) {
  const start = input.numberFrom?.trim().toUpperCase();
  const end = input.numberTo?.trim().toUpperCase();

  if ((start && start.length > 80) || (end && end.length > 80) || (start && end && start > end)) {
    return false;
  }

  return validRange(input.minAmount, input.maxAmount) && validRange(input.minBalance, input.maxBalance);
}
