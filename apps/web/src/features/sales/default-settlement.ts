import { isWalkInCustomerName } from '@tallymatic/shared';
import type { Settlement } from './settlement-plan';

export { isWalkInCustomerName };

export interface DefaultSettlementInput {
  customerId: string;
  customerName?: string;
}

export function defaultSettlement({ customerId, customerName }: DefaultSettlementInput): Settlement {
  if (!customerId) {
    return 'now';
  }

  if (customerName && isWalkInCustomerName(customerName)) {
    return 'now';
  }

  return 'later';
}
