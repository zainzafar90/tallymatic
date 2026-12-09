import type { Settlement } from './settlement-plan';

export interface DefaultSettlementInput {
  customerId: string;
  customerName?: string;
}

const WALK_IN_PATTERN = /walk[\s-]?in|cash\s+(customer|sale|counter)/i;

export function isWalkInCustomerName(name: string): boolean {
  return WALK_IN_PATTERN.test(name);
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
