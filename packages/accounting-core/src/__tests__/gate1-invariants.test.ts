import { describe, expect, it } from 'vitest';
import { toMinor } from '@tallymatic/shared';
import {
  allocateTranche,
  computeProfitAndLoss,
  computeTrialBalance,
  consumeCostLayers,
  transitionInvoiceSettlement,
  validateAndBuildJournalEntry,
  type CostLayer,
  type DivisionSlice,
  type LedgerAccount,
} from '../index.js';

describe('Gate #1 Invariant Regressions (Opus 5.5 + Sol 6.2 XHigh)', () => {
  it('parses float 1.005 identically to decimal string 1.005 with half-up rounding', () => {
    expect(toMinor(1.005)).toBe(101n);
    expect(toMinor('1.005')).toBe(101n);
    expect(toMinor('10000.00')).toBe(1000000n);
  });

  it('preserves exact FIFO carrying value across fractional consumptions (101 paisa never becomes 102)', () => {
    const initial: CostLayer[] = [
      {
        id: 'layer-1',
        productId: 'p1',
        warehouseId: 'wh1',
        layerDate: '2026-12-01',
        qtyIn: 1,
        qtyRemaining: 1,
        unitCostMinor: 101n,
        landedCostPerUnitMinor: 0n,
      },
    ];

    const first = consumeCostLayers(initial, 0.5, 'fifo');
    const second = consumeCostLayers(first.updatedLayers, 0.5, 'fifo');

    expect(first.totalCostMinor + second.totalCostMinor).toBe(101n);
    expect(second.updatedLayers[0]?.qtyRemaining).toBe(0);
    expect(second.updatedLayers[0]?.remainingCostMinor).toBe(0n);
  });

  it('breaks equal Pro-Rata remainders by priorityRank ASC before slice size (MASTER_SPEC.md)', () => {
    const slices: DivisionSlice[] = [
      {
        businessUnitId: 'unit-large-low-priority',
        priorityRank: 20,
        originalAmountMinor: 300n,
        creditedAmountMinor: 0n,
        paidAmountMinor: 0n,
        remainingAmountMinor: 300n,
      },
      {
        businessUnitId: 'unit-small-high-priority',
        priorityRank: 10,
        originalAmountMinor: 100n,
        creditedAmountMinor: 0n,
        paidAmountMinor: 0n,
        remainingAmountMinor: 100n,
      },
    ];

    const result = allocateTranche(slices, 2n, 'pro_rata');
    const highPriority = result.allocations.find((a) => a.businessUnitId === 'unit-small-high-priority');
    const lowPriority = result.allocations.find((a) => a.businessUnitId === 'unit-large-low-priority');

    expect(highPriority?.allocatedMinor).toBe(1n);
    expect(lowPriority?.allocatedMinor).toBe(1n);
  });

  it('allows post-payment credit claims on already-paid invoices without crashing', () => {
    const next = transitionInvoiceSettlement(
      'paid',
      { balanceDueMinor: 0n, paidMinor: 10000n, creditedMinor: 2000n },
      { isClaimCredit: true }
    );

    expect(next).toBe('paid');
  });

  it('recognizes collected revenue and COGS proportionally in Cash-Basis P&L with balanced TB', () => {
    const accounts = new Map<string, LedgerAccount>([
      ['230201', { code: '230201', name: 'Debtors', category: 'asset' }],
      ['230901', { code: '230901', name: 'Cash on hand', category: 'asset' }],
      ['230101', { code: '230101', name: 'Stock', category: 'asset' }],
      ['410101', { code: '410101', name: 'Sales Income', category: 'income' }],
      ['510205', { code: '510205', name: 'COGS', category: 'expense' }],
    ]);

    const saleEntry = validateAndBuildJournalEntry({
      id: 'je-si-1',
      organizationId: 'org-1',
      voucherType: 'SI',
      voucherNo: 'SI-0001',
      entryDate: '2026-12-01',
      lines: [
        { accountCode: '230201', debitBaseMinor: 10000n, creditBaseMinor: 0n },
        { accountCode: '410101', debitBaseMinor: 0n, creditBaseMinor: 10000n },
        { accountCode: '510205', debitBaseMinor: 6000n, creditBaseMinor: 0n },
        { accountCode: '230101', debitBaseMinor: 0n, creditBaseMinor: 6000n },
      ],
    });

    const receiptEntry = validateAndBuildJournalEntry({
      id: 'je-sr-1',
      organizationId: 'org-1',
      voucherType: 'SR',
      voucherNo: 'SR-0001',
      entryDate: '2026-12-02',
      lines: [
        { accountCode: '230901', debitBaseMinor: 10000n, creditBaseMinor: 0n },
        { accountCode: '230201', debitBaseMinor: 0n, creditBaseMinor: 10000n },
      ],
    });

    const fullCashPnl = computeProfitAndLoss([saleEntry, receiptEntry], accounts, {
      basis: 'cash',
      cashSettlements: [{ journalEntryId: 'je-si-1', settledMinor: 10000n, totalMinor: 10000n }],
    });
    const fullCashTb = computeTrialBalance([saleEntry, receiptEntry], accounts, {
      basis: 'cash',
      cashSettlements: [{ journalEntryId: 'je-si-1', settledMinor: 10000n, totalMinor: 10000n }],
    });

    expect(fullCashPnl.revenueMinor).toBe(10000n);
    expect(fullCashPnl.costOfSalesMinor).toBe(6000n);
    expect(fullCashPnl.grossProfitMinor).toBe(4000n);
    expect(fullCashTb.isBalanced).toBe(true);

    const partialCashPnl = computeProfitAndLoss([saleEntry], accounts, {
      basis: 'cash',
      cashSettlements: [{ journalEntryId: 'je-si-1', settledMinor: 3333n, totalMinor: 10000n }],
    });
    const partialCashTb = computeTrialBalance([saleEntry], accounts, {
      basis: 'cash',
      cashSettlements: [{ journalEntryId: 'je-si-1', settledMinor: 3333n, totalMinor: 10000n }],
    });

    expect(partialCashPnl.revenueMinor).toBe(3333n);
    expect(partialCashTb.isBalanced).toBe(true);
  });
});
