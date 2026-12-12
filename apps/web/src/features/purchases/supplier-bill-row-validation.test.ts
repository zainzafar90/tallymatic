import { describe, expect, it } from 'vitest';
import type { PurchasesOverviewDto } from './purchases.types';
import type { BillExpRow, BillProdRow } from './supplier-bill-lines-section';
import { hasPartialBillRows } from './supplier-bill-row-validation';
import { previewForeignBaseAmount, previewForeignMajorBase, resolveSupplierPaymentDefaults } from './supplier-bill-rows';

const blankProd: BillProdRow = { key: 'p', productId: '', qty: '1', unitCost: '', taxRatePct: '0', lotCode: '', warrantyDays: '90' };
const blankExp: BillExpRow = { key: 'e', accountCode: '', description: '', amount: '', taxRatePct: '0' };

describe('hasPartialBillRows', () => {
  it('ignores untouched rows', () => {
    expect(hasPartialBillRows([blankProd], [blankExp])).toBe(false);
  });

  it('flags a product row with a product but no cost', () => {
    expect(hasPartialBillRows([{ ...blankProd, productId: 'x' }], [])).toBe(true);
  });

  it('flags a cost with no product', () => {
    expect(hasPartialBillRows([{ ...blankProd, unitCost: '5' }], [])).toBe(true);
  });

  it('flags an expense row missing its account', () => {
    expect(hasPartialBillRows([], [{ ...blankExp, description: 'rent', amount: '10' }])).toBe(true);
  });

  it('accepts a landed cost clearing line without explicit account code', () => {
    expect(hasPartialBillRows([], [{ ...blankExp, lineRole: 'landed_cost_clearing', description: 'Customs duty', amount: '150000' }])).toBe(false);
  });

  it('requires assetCode on fixed asset bill lines and positive wdvRatePct for WDV', () => {
    expect(hasPartialBillRows([], [{ ...blankExp, lineRole: 'fixed_asset', accountCode: 'FA-ACCT', description: 'Van', amount: '500000' }])).toBe(true);
    expect(hasPartialBillRows([], [{ ...blankExp, lineRole: 'fixed_asset', accountCode: 'FA-ACCT', description: 'Van', amount: '500000', assetCode: 'FA-1', usefulLifeMonths: '60' }])).toBe(false);
    expect(hasPartialBillRows([], [{ ...blankExp, lineRole: 'fixed_asset', accountCode: 'FA-ACCT', description: 'Van', amount: '500000', assetCode: 'FA-1', usefulLifeMonths: '60', depreciationMethod: 'wdv', wdvRatePct: '' }])).toBe(true);
    expect(hasPartialBillRows([], [{ ...blankExp, lineRole: 'fixed_asset', accountCode: 'FA-ACCT', description: 'Van', amount: '500000', assetCode: 'FA-1', usefulLifeMonths: '60', depreciationMethod: 'wdv', wdvRatePct: '20' }])).toBe(false);
  });

  it('accepts exactly one stock unit per serial number', () => {
    const line = { ...blankProd, productId: 'x', serialNumber: 'SN-1', unitCost: '12' };

    expect(hasPartialBillRows([line], [])).toBe(false);
    expect(hasPartialBillRows([{ ...line, qty: '2' }], [])).toBe(true);
  });

  it('accepts complete rows', () => {
    expect(hasPartialBillRows([{ ...blankProd, productId: 'x', unitCost: '5' }], [])).toBe(false);
  });
});

describe('multi-currency purchase helpers', () => {
  it('computes exact bigint PKR preview for foreign bills and payments', () => {
    expect(previewForeignBaseAmount(10000_00n, 'USD', '280.25')).toBe(2802500);
    expect(previewForeignMajorBase('1000.50', 'USD', '280')).toBe(280140);
    expect(previewForeignBaseAmount(10000_00n, 'PKR', '280')).toBeNull();
  });

  it('defaults supplier payment currency to open foreign bills when fx is enabled', () => {
    const overview = {
      suppliers: [{ id: 'sup-1', accountNumber: 'S-1', businessName: 'Shenzhen Co', phone: null, termDays: 30, defaultSupplierWarrantyDays: null, balanceDueMinor: '280000000', balanceDue: 2800000, status: 'active' }],
      bills: [{ id: 'b-1', docType: 'VI', billNumber: 'VI-1', supplierId: 'sup-1', supplierName: 'Shenzhen Co', billDate: '2026-12-01', dueDate: '2026-12-31', currencyCode: 'USD', totalTxn: 10000, balanceDueTxn: 10000, total: 2800000, paid: 0, balanceDue: 2800000, balanceDueMinor: '280000000', status: 'approved', slices: [] }],
    } as unknown as PurchasesOverviewDto;

    expect(resolveSupplierPaymentDefaults(overview, 'sup-1', true)).toEqual({ currencyCode: 'USD', amount: '10000', preferBank: true });
    expect(resolveSupplierPaymentDefaults(overview, 'sup-1', false)).toEqual({ currencyCode: 'PKR', amount: '2800000', preferBank: false });
  });
});
