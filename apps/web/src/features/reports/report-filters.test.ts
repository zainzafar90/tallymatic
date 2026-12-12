import { describe, expect, it } from 'vitest';
import { reportFilters, runReportSchema, sortReportRows } from '@tezaccount/shared';

describe('Report filters and sorting', () => {
  it('uses a closing date on stock positions and both dates on movements', () => {
    for (const preset of ['serial_stock', 'stock_quantity', 'serial_reconciliation']) {
      expect(reportFilters('serial_trace', preset)).toMatchObject({ asOf: true, product: true, warehouse: true });
    }

    expect(reportFilters('serial_trace', 'product_activity')).toMatchObject({ asOf: false, dates: true });
  });

  it('switches party, dates and status controls between statements, balances and directories', () => {
    expect(reportFilters('party_statements', 'supplier_statement_detail'))
      .toMatchObject({ party: 'supplier', dates: true, asOf: false, statuses: [] });
    expect(reportFilters('party_statements', 'customer_summary')).toMatchObject({ party: 'customer', dates: true, asOf: true });
    expect(reportFilters('party_statements', 'customer_directory'))
      .toMatchObject({ party: 'customer', dates: false, statuses: ['active', 'inactive'] });
    expect(reportFilters('purchase_payables', 'bills_products_summary')).toMatchObject({ product: true, bills: true });
    expect(reportFilters('purchase_payables', 'bills_payment_date')).toMatchObject({ product: false, bills: true });
  });

  it('rejects criteria that an engine cannot apply', () => {
    const sales = { engineId: 'sales_register', presetName: 'sales_by_customer' };
    const bills = { engineId: 'purchase_payables', presetName: 'bills_daily' };
    const id = crypto.randomUUID();

    expect(runReportSchema.safeParse({ ...sales, docType: 'SC', customerIds: [id] }).success).toBe(true);
    expect(runReportSchema.safeParse({ ...bills, docType: 'VC', supplierIds: [id] }).success).toBe(true);
    expect(runReportSchema.safeParse({ ...sales, docType: 'VI' }).success).toBe(false);
    expect(runReportSchema.safeParse({ ...bills, businessUnitId: id }).success).toBe(false);
    expect(runReportSchema.safeParse({ ...sales, productId: id }).success).toBe(false);
    expect(runReportSchema.safeParse({ ...bills, customerIds: [id] }).success).toBe(false);
    expect(runReportSchema.safeParse({ ...sales, customerIds: [id], partyId: id }).success).toBe(false);
  });

  it('sorts signed amounts and document numbers naturally without changing the original order', () => {
    const rows = [{ number: 'SI10', total: -1 }, { number: 'SI2', total: 102 }, { number: 'SI4', total: 102 }];

    expect(sortReportRows(rows, { key: 'number', direction: 'asc' })).toEqual([rows[1], rows[2], rows[0]]);
    expect(sortReportRows(rows, { key: 'total', direction: 'desc' })).toEqual([rows[1], rows[2], rows[0]]);
    expect(rows[0]?.number).toBe('SI10');
  });
});
