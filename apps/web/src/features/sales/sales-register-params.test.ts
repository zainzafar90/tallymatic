import { describe, expect, it } from 'vitest';
import type { SalesReceiptsQueryParams } from './sales-activity.api';
import type { SalesRegisterParams } from './sales-register.api';
import { salesListQuery } from './sales-register-params';

describe('Sales register query strings', () => {
  it('serializes exact bounds, document references, customer selection and the sort direction', () => {
    const query: SalesRegisterParams = {
      slim: true, q: '  A+B  ', docType: 'SI', customerIds: ['first', 'last'], minAmount: '99000000000000.01',
      maxBalance: '0', docNo: '   %/_ +  ', numberFrom: 'SI-1', numberTo: 'SI-2', documentStatus: 'partially_paid',
      sortBy: 'balanceDue', sortDir: 'asc', limit: 50, offset: 50,
    };

    expect(Object.fromEntries(new URLSearchParams(salesListQuery(query)))).toEqual({
      slim: '1', q: 'A+B', docType: 'SI', customerIds: 'first,last', minAmount: '99000000000000.01',
      maxBalance: '0', docNo: '%/_ +', numberFrom: 'SI-1', numberTo: 'SI-2', documentStatus: 'partially_paid',
      sortBy: 'balanceDue', sortDir: 'asc', limit: '50', offset: '50',
    });
  });

  it('keeps receipt account and mode while omitting empty filters and first-page defaults', () => {
    const query: SalesReceiptsQueryParams = {
      offset: 0, q: ' ', customerIds: [], bankAccountId: 'bank', paymentMode: 'pdc',
      minBalance: '0.01', documentStatus: 'all', sortBy: 'unallocated',
    };

    expect(Object.fromEntries(new URLSearchParams(salesListQuery(query)))).toEqual({
      bankAccountId: 'bank', paymentMode: 'pdc', minBalance: '0.01', sortBy: 'unallocated', sortDir: 'desc',
    });
    expect(salesListQuery()).toBe('');
  });
});
