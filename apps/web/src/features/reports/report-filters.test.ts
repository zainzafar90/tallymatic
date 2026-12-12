import { describe, expect, it } from 'vitest';
import { ANALYTICAL_PRESETS, exportReportSchema, reportFilters, runReportSchema, sortReportRows } from '@tezaccount/shared';

describe('Report filters and sorting', () => {
  it('keeps combined pending amounts with the group once when sorting', () => {
    const rows = [{ groupTotal: 3, ref: 'B', pdcIn: 2, pdcOut: 1 }, { groupTotal: null, ref: 'A', pdcIn: null, pdcOut: null }];

    expect(sortReportRows(rows, { key: 'ref', direction: 'asc' })).toEqual([
      { groupTotal: 3, ref: 'A', pdcIn: 2, pdcOut: 1 }, { groupTotal: null, ref: 'B', pdcIn: null, pdcOut: null },
    ]);
  });

  it('only accepts zero exclusion for Customer, Supplier and Combined Account balances', () => {
    const engineId = 'party_statements';

    for (const presetName of ['customer_summary', 'supplier_summary', 'combined_summary']) {
      expect(runReportSchema.parse({ engineId, presetName, excludeZero: true }).excludeZero).toBe(true);
      expect(runReportSchema.parse({ engineId, presetName }).excludeZero).toBeUndefined();
    }

    expect(runReportSchema.safeParse({ engineId, presetName: 'customer_statement', excludeZero: true }).success).toBe(false);
    expect(runReportSchema.safeParse({ engineId: 'receivables_aging', excludeZero: true }).success).toBe(false);
  });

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

  it('only offers states compatible with each document report', () => {
    const valid = (presetName: string, status: string) => {
      const engineId = /^(grn|gdn)_/.test(presetName) ? 'fulfillment_notes' : 'order_pipeline';

      return runReportSchema.safeParse({ engineId, presetName, status }).success;
    };

    expect(valid('grn_products', 'voided')).toBe(false);
    expect(valid('grn_detail', 'voided')).toBe(true);
    expect(valid('grn_pending_detail', 'voided')).toBe(false);
    expect(valid('gdn_party_products', 'cancelled')).toBe(false);
    expect(valid('gdn_pending', 'invoiced')).toBe(false);
    expect(valid('sq_rejected_detail', 'ordered')).toBe(false);
    expect(valid('sq_pending', 'rejected')).toBe(false);
    expect(valid('po_pending', 'fulfilled')).toBe(false);
    expect(valid('po_closed', 'partially_fulfilled')).toBe(true);
    expect(valid('po_products', 'voided')).toBe(false);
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

  it('limits document selections to supported analytical sources for both preset labels and keys', () => {
    const engineId = 'analytical_crosstab';
    const invoices = ['SI', 'SC'];
    const bills = ['VI', 'VC'];

    for (const { source, label, variant } of ANALYTICAL_PRESETS) {
      const sales = source === 'sales';
      const purchases = source === 'purchases' || source === 'billNominals';

      for (const presetName of [variant, label]) {
        const input = { engineId, presetName, dataset: sales ? 'purchases' : 'sales' };

        expect(reportFilters(engineId, presetName).docType).toBe(sales || purchases);
        expect(runReportSchema.safeParse({ ...input, docTypes: invoices }).success).toBe(sales);
        expect(exportReportSchema.safeParse({ ...input, docTypes: bills }).success).toBe(purchases);
      }
    }

    expect(runReportSchema.parse({ engineId, dataset: 'purchases', docTypes: bills }).docTypes).toEqual(bills);
    expect(runReportSchema.safeParse({ engineId, dataset: 'bank', docTypes: bills }).success).toBe(false);
    expect(exportReportSchema.safeParse({ engineId, docTypes: ['SC', 'VI'] }).success).toBe(false);
  });

  it('keeps the existing scalar filter on seller reports that also show Claim allowances', () => {
    const seller = { engineId: 'workforce_commissions', presetName: 'seller_detail' };

    expect(runReportSchema.parse({ ...seller, docType: 'SC' }).docType).toBe('SC');
    expect(runReportSchema.safeParse({ ...seller, docTypes: ['SC', 'SI'] }).success).toBe(false);
  });

  it('limits tax filters to fields recorded by each source', () => {
    const gst = { engineId: 'tax_compliance', presetName: 'gst_sales_lines' };
    const wht = { engineId: 'wht_compliance', presetName: 'wht_deductions_rate' };
    const id = crypto.randomUUID();

    expect(reportFilters('tax_compliance', 'adt_rates')).toMatchObject({ dates: false, rateCode: true, regionCode: true });
    expect(reportFilters('tax_compliance', 'iris_h1')).toMatchObject({ product: true, inventory: true });
    expect(runReportSchema.safeParse({ ...gst, customerIds: [id], docType: 'SC', categoryId: id, productId: id }).success).toBe(true);
    expect(runReportSchema.safeParse({ ...gst, regionCode: 'PK' }).success).toBe(false);
    expect(runReportSchema.safeParse({ ...gst, businessUnitId: id }).success).toBe(false);
    expect(runReportSchema.safeParse({ ...gst, presetName: 'iris_j', supplierIds: [id] }).success).toBe(false);
    expect(runReportSchema.safeParse({ ...wht, presetName: 'wht_monthly', rateCode: 'FA' }).success).toBe(false);
    expect(runReportSchema.safeParse({ ...wht, partyId: id, rateCode: 'W1' }).success).toBe(true);
    expect(runReportSchema.safeParse({ ...wht, presetName: 'wht_advance_daily', rateCode: 'W1' }).success).toBe(false);
  });

  it('sorts signed amounts and document numbers naturally without changing the original order', () => {
    const rows = [{ number: 'SI10', total: -1 }, { number: 'SI2', total: 102 }, { number: 'SI4', total: 102 }];

    expect(sortReportRows(rows, { key: 'number', direction: 'asc' })).toEqual([rows[1], rows[2], rows[0]]);
    expect(sortReportRows(rows, { key: 'total', direction: 'desc' })).toEqual([rows[1], rows[2], rows[0]]);
    expect(rows[0]?.number).toBe('SI10');
  });
});
