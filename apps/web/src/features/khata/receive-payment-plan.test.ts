import { describe, expect, it } from 'vitest';
import { toMinor } from '@tezaccount/shared';
import type { InvoiceView } from './khata.types';
import {
  buildReceivePlan, describeFullBalance, invalidInvoicePicks, resolveReceiptRoute, resolveSplitMode, selectableBankAccounts, sumOpenMinor,
} from './receive-payment-plan';

describe('selectableBankAccounts', () => {
  it('drops cash nominals', () => {
    const accounts = [{ code: '230901', name: 'Cash on hand' }, { code: '230101', name: 'HBL' }];

    expect(selectableBankAccounts(accounts)).toEqual([{ code: '230101', name: 'HBL' }]);
  });
});

describe('resolveSplitMode', () => {
  it('uses the organization mode until the user picks one', () => {
    expect(resolveSplitMode('priority_waterfall', undefined)).toBe('priority_waterfall');
    expect(resolveSplitMode('pro_rata', 'priority_waterfall')).toBe('priority_waterfall');
    expect(resolveSplitMode(undefined, undefined)).toBeUndefined();
  });
});

describe('describeFullBalance', () => {
  it('uses the net ledger balance and reports unapplied credit', () => {
    expect(describeFullBalance(10000n, 8000n)).toEqual({ amountMinor: 8000n, creditMinor: 2000n });
    expect(describeFullBalance(10000n, 10000n)).toEqual({ amountMinor: 10000n, creditMinor: 0n });
    expect(describeFullBalance(5000n, -300n)).toEqual({ amountMinor: 0n, creditMinor: 0n });
  });
});

function bill(id: string, date: string, panels: number, batteries: number): InvoiceView {
  return {
    id,
    invoiceNumber: id.toUpperCase(),
    invoiceDate: date,
    dueDate: date,
    total: panels + batteries,
    paid: 0,
    credited: 0,
    balanceDue: panels + batteries,
    status: 'approved',
    fiscalStatus: 'disabled',
    lines: [],
    unitSlices: [
      { businessUnitId: 'u-p', businessUnitName: 'Panels', priorityRank: 1, original: panels, credited: 0, paid: 0, remaining: panels },
      { businessUnitId: 'u-b', businessUnitName: 'Batteries', priorityRank: 2, original: batteries, credited: 0, paid: 0, remaining: batteries },
    ],
  };
}

const newest = bill('inv-new', '2026-12-08', 1000, 1000);
const oldest = bill('inv-old', '2026-10-06', 3000, 2280);
const open = [newest, oldest];

describe('buildReceivePlan', () => {
  it('requires fresh invoice picks after changed balances or malformed amounts', () => {
    expect(invalidInvoicePicks(open, { 'inv-new': '2000.00' })).toBe(false);
    expect(invalidInvoicePicks(open, { 'inv-new': '2000.01' })).toBe(true);
    expect(invalidInvoicePicks([oldest], { 'inv-new': '1.00' })).toBe(true);
    expect(invalidInvoicePicks(open, { 'inv-old': '1.000' })).toBe(true);
  });

  it('settles the oldest bill first by default', () => {
    const plan = buildReceivePlan(open, toMinor('5280'), 'pro_rata');

    expect(plan.allocations).toEqual([{ invoiceId: 'inv-old', amountMajor: '5280.00' }]);
    expect(plan.surplusMinor).toBe(0n);
  });

  it('shows the division split of the oldest bill', () => {
    const plan = buildReceivePlan(open, toMinor('5280'), 'pro_rata');

    expect(plan.divisions).toEqual([
      { name: 'Panels', minor: toMinor('3000') },
      { name: 'Batteries', minor: toMinor('2280') },
    ]);
  });

  it('spills into the next bill with no surplus when covered', () => {
    const plan = buildReceivePlan(open, toMinor('6000'), 'pro_rata');

    expect(plan.allocations.map((a) => a.invoiceId)).toEqual(['inv-old', 'inv-new']);
    expect(plan.surplusMinor).toBe(0n);
  });

  it('reports surplus when the amount exceeds open bills', () => {
    const plan = buildReceivePlan(open, toMinor('8000'), 'pro_rata');

    expect(plan.surplusMinor).toBe(toMinor('720'));
  });

  it('treats a party with no open bills as all advance', () => {
    const plan = buildReceivePlan([], toMinor('500'), 'pro_rata');

    expect(plan.allocations).toEqual([]);
    expect(plan.surplusMinor).toBe(toMinor('500'));
  });

  it('honours picked bills and flags over-allocation', () => {
    const ok = buildReceivePlan(open, toMinor('1000'), 'pro_rata', { 'inv-new': '1000' });
    const over = buildReceivePlan(open, toMinor('500'), 'pro_rata', { 'inv-new': '1000' });

    expect(ok.allocations).toEqual([{ invoiceId: 'inv-new', amountMajor: '1000.00' }]);
    expect(over.picksExceedAmount).toBe(true);
  });
});

describe('sumOpenMinor', () => {
  it('is the Full balance across open bills', () => {
    expect(sumOpenMinor(open)).toBe(toMinor('7280'));
  });
});

describe('resolveReceiptRoute', () => {
  it('sends a future-dated cheque to PDC', () => {
    expect(resolveReceiptRoute('cheque', '2026-12-20', '2026-12-09')).toBe('pdc');
  });

  it('posts a cheque dated today as a bank receipt', () => {
    expect(resolveReceiptRoute('cheque', '2026-12-09', '2026-12-09')).toBe('tranche');
  });

  it('never routes cash or bank to PDC', () => {
    expect(resolveReceiptRoute('cash', '2027-01-01', '2026-12-09')).toBe('tranche');
  });
});
