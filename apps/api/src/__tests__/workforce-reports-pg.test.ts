import { describe, expect, it } from 'vitest';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Salesperson reports', () => {
  it('isolates target windows, includes linked credits and dates commission by posting', async () => {
    const { request, customerId, line, past } = await shop();
    const post = async (path: string, payload: object) => {
      const res = await request(path, payload);

      expect(res.status, await res.clone().text()).toBe(201);

      return res;
    };
    const staff = await post('workforce/employees', {
      code: 'AA', name: 'Alex Seller', commissionEligible: true, commissionRatePct: 5,
    });
    const { employee: { id } } = await staff.json() as { employee: { id: string } };
    const run = async (presetName: string, filters = {}) => {
      const res = await request('reports/run', { engineId: 'workforce_commissions', presetName, salespersonId: id, ...filters });

      expect(res.status, await res.clone().text()).toBe(200);

      return (await res.json() as { report: ReportExecutionResult }).report;
    };

    for (const date of [past, today]) {
      await post('workforce/targets', {
        employeeId: id, periodType: 'monthly', startDate: date, endDate: date, revenueTargetMajor: '4000', countTarget: 4,
      });
    }

    const sale = await post('sales/invoices', {
      customerId, salespersonId: id, invoiceDate: past, lines: [{ ...line, qty: 2 }],
    });
    const { invoiceId } = await sale.json() as { invoiceId: string };

    await post('sales/credits', {
      invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId: line.productId, qty: 1 }],
    });

    expect((await run('targets_actual')).rows).toMatchObject([
      { start: past, achieved: 2000, count: 1, attainmentPct: 50 },
      { start: today, achieved: -1000, count: 0, attainmentPct: -25 },
    ]);
    expect((await run('seller_summary', { fromDate: today })).rows).toMatchObject([{ total: -1000, count: 0 }]);
    expect((await run('seller_detail', { docType: 'SI' })).rows).toMatchObject([{ invoiceTotal: 2000 }]);
    expect((await run('seller_coverage')).rows).toMatchObject([{ start: past, end: today, total: 1000 }]);
    expect((await run('seller_ranking')).totals.total).toBe(1000);
    expect((await run('commission_by_seller')).rows).toMatchObject([{ commission: 100 }]);
    expect((await run('seller_performance')).rows).toMatchObject([{ gross: 2000, average: 2000, credits: 1000 }]);

    const early = await request('workforce/commissions/accrue', {
      employeeId: id, periodStart: past, periodEnd: today, accrualDate: past,
    });

    expect(early.status).toBe(400);

    const accrual = await post('workforce/commissions/accrue', {
      employeeId: id, periodStart: past, periodEnd: past, accrualDate: today,
    });

    expect((await run('commission_accruals')).rows).toMatchObject([{ ratePct: 5, basis: 1000, commission: 50 }]);
    expect((await run('commission_changes')).rows).toHaveLength(0);
    expect((await run('commission_payable', { toDate: past })).rows).toHaveLength(0);
    expect((await run('commission_payable', { fromDate: today })).totals.total).toBe(50);

    const { payout } = await accrual.json() as { payout: { id: string } };

    expect((await request('workforce/commissions/' + payout.id + '/pay', { paidDate: today })).status).toBe(200);
    expect((await run('commission_payable')).totals.total).toBe(0);
    await post('sales/credits', {
      invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId: line.productId, qty: 1 }],
    });
    expect((await run('commission_changes')).rows).toMatchObject([{ posted: 50, revised: 0, variance: -50 }]);
    expect((await run('commission_accruals')).rows).toMatchObject([{ commission: 50, paid: today }]);
  });

  it('does not earn commission on fully paid stock subsequently refunded', async () => {
    const { request, customerId, line, past } = await shop();
    const staff = await request('workforce/employees', {
      code: 'RR', name: 'Sales Agent', commissionEligible: true, commissionRatePct: 5,
    });
    const { employee: { id } } = await staff.json() as { employee: { id: string } };
    const sale = await request('sales/invoices', {
      customerId, salespersonId: id, invoiceDate: past, lines: [{ ...line, qty: 10 }],
    });
    const { invoiceId } = await sale.json() as { invoiceId: string };
    const receipt = await request('sales/tranches', {
      customerId, invoiceId, paymentDate: past, amountMajor: '10000',
      paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
    });

    expect(receipt.status, await receipt.clone().text()).toBe(201);

    const credit = await request('sales/credits', {
      invoiceId, creditDate: past, restockType: 'good_stock', refundMode: 'cash_refund',
      lines: [{ productId: line.productId, qty: 4 }],
    });

    expect(credit.status, await credit.clone().text()).toBe(201);

    const accrual = await request('workforce/commissions/accrue', {
      employeeId: id, periodStart: past, periodEnd: past, accrualDate: past,
    });

    expect(accrual.status, await accrual.clone().text()).toBe(201);
    expect(await accrual.json()).toMatchObject({ payout: { salesBasis: 6000, commission: 300 } });

    const payable = await request('reports/run', { engineId: 'workforce_commissions', presetName: 'commission_payable', fromDate: today });

    expect(await payable.json()).toMatchObject({ report: { totals: { total: 300 } } });
  });
});
