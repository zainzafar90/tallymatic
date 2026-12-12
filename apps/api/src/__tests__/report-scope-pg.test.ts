import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { organizations } from '@tezaccount/db';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { admin, reportShop, shift } from './report-cutoff.fixture.js';
import { db, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Read-only report dimensions', () => {
  it('reconstructs earlier stock, filters Claims and counts only displayed lots', async () => {
    const { line, orgId, customerId, read, past } = await reportShop();
    const run = async (presetName: string, toDate?: string) => {
      const { report } = await read<{ report: ReportExecutionResult }>('reports/run', {
        engineId: 'warranty_claims_rma', presetName, toDate,
      });

      return report;
    };
    const { invoiceId } = await read<{ invoiceId: string }>('sales/invoices', { invoiceDate: today, customerId, lines: [line] });
    const { lines } = await read<{ lines: { id: string }[] }>('sales/invoices/' + invoiceId + '/detail');

    await read('claims', {
      customerId, invoiceId, invoiceLineId: lines[0]?.id, claimDate: today, qty: 1, resolution: 'invoice_credit', reason: 'Display fault',
    });

    expect((await run('shelf_warranty', shift(past, -1))).rows).toEqual([]);
    expect((await run('shelf_warranty', past)).rows).toMatchObject([{ qty: 12, openClaims: 0 }]);
    expect((await run('shelf_warranty', today)).rows).toMatchObject([{ qty: 11 }]);
    expect((await run('claims_register', past)).rows).toEqual([]);
    expect((await run('fefo_expiry')).totals).toMatchObject({ claims: 0, lots: 0 });
    expect((await run('claims_register')).rows).toMatchObject([{ amount: 1000, cost: 200 }]);

    await admin.update(organizations).set({ baseCurrency: 'KWD' }).where(eq(organizations.id, orgId));
    expect((await run('claims_register')).rows).toMatchObject([{ amount: 100, cost: 20 }]);
  });

  it('applies literal current master classifications to document GST and WHT without altering the documents', async () => {
    const { request, customerId, read, line, report } = await reportShop();
    const body = { customFields: ['Export', '', '', ''] };

    expect((await request('masters/customers/' + customerId, body, crypto.randomUUID(), 'PATCH')).status).toBe(200);
    await read('sales/invoices', { invoiceDate: today, customerId, lines: [{ ...line, taxRatePct: 5 }] });

    for (const [engineId, presetName] of [['tax_compliance', 'gst_sales_detail'], ['wht_compliance', 'wht_sales_customer']]) {
      const input = { engineId, presetName };

      expect(await report({ ...input, masterFields: [['Export'], [], [], []] })).toMatchObject([{ total: 1050 }]);
      expect(await report({ ...input, masterFields: [['Other'], [], [], []] })).toEqual([]);
    }
  });

  it('checks import grants and validates the report-specific controls', async () => {
    const { request, orgId } = await reportShop();

    for (const presetName of ['landed_cost', 'lc_statement']) {
      const input = { engineId: 'landed_cost_lc', presetName };

      await expect(executeReportEngine(db, {
        ...input, organizationId: orgId, actorRole: 'clerk', actorPermissions: { cost_visibility: ['view'] },
        basis: 'accrual', dataset: 'sales',
      })).rejects.toThrow(/Import reports/);
      expect((await request('reports/run', { ...input, memberName: 'A' })).status).toBe(400);
      expect((await request('reports/run', { ...input, salePriceMode: 'fixed' })).status).toBe(400);
    }
  });
});
