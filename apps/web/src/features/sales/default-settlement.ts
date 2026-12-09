import type { Settlement } from './settlement-plan';

export interface DefaultSettlementInput {
  customerId: string;
  customerName?: string;
}

export function isWalkInCustomerName(name: string): boolean {
  return name.toLowerCase().includes('walk-in');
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
