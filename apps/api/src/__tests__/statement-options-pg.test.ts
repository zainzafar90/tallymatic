import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { auditLogs, postDatedCheques, withTenantTx } from '@tezaccount/db';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { executeReportEngine } from '../modules/reports/report-runner.service.js';
import type { ReportExecutionResult } from '../modules/reports/report-types.js';
import { db, shop, today } from './workflow-shop.fixture.js';

const engineId = 'party_statements';

async function fixture() {
  const f = await shop();
  const run = async (presetName: string, values = {}) => {
    const res = await f.request('reports/run', { engineId, presetName, includePdc: true, ...values });

    expect(res.status, await res.clone().text()).toBe(200);

    return (await res.json() as { report: ReportExecutionResult }).report;
  };
  const cheque = async (direction: 'PDCR' | 'PDCP', amountMajor: string) => {
    const res = await f.request('banking/pdcs', {
      partyId: direction === 'PDCR' ? f.customerId : f.supplierId, direction, chequeNumber: crypto.randomUUID(),
      issuingBankName: 'Demo Bank', chequeDate: today, depositDate: today, bankAccountCode: NOMINAL_CODES.CURRENT_BANK, amountMajor,
    });

    expect(res.status, await res.clone().text()).toBe(201);

    return (await res.json() as { pdc: { id: string } }).pdc.id;
  };

  return { ...f, run, cheque };
}

function historicalCheque(orgId: string, id: string, past: string) {
  return withTenantTx(db, orgId, async tx => {
    const stamp = sql`(${past}::date + time '23:59') at time zone 'Asia/Karachi'`;

    const [source] = await tx.select().from(postDatedCheques).where(eq(postDatedCheques.id, id));

    if (!source) {
      throw new Error('Missing test cheque');
    }

    const historicalId = crypto.randomUUID();

    await tx.insert(postDatedCheques).values({ ...source, id: historicalId, chequeNumber: historicalId, chequeDate: past, createdAt: stamp });
    await tx.insert(auditLogs).values({
      organizationId: orgId, entityType: 'post_dated_cheque', entityId: historicalId, eventType: 'create',
      createdAt: stamp, diffJson: { status: 'received' },
    });

    return historicalId;
  });
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Party statement options', () => {
  it('separates unposted PDCs by recorded cutoff from ledger totals and ignores later events', async () => {
    const { orgId, run, cheque, past, request } = await fixture();
    const id = await cheque('PDCR', '13.47');
    const action = 'banking/pdcs/' + id + '/transition';

    expect((await run('customer_statement')).rows).toMatchObject([{ pdcIn: 13.47, balance: 0 }]);
    expect((await run('customer_statement', { toDate: past })).rows).toEqual([]);

    const historical = await historicalCheque(orgId, id, past);
    const step = async (event: string) => {
      const res = await request(action, { event, actionDate: today });

      expect(res.status, await res.clone().text()).toBe(200);
    };

    expect((await request('banking/pdcs/' + historical + '/transition', { event: 'VOID', actionDate: today })).status).toBe(200);
    await step('PRESENT');
    await step('BOUNCE');
    expect((await run('customer_summary')).rows).toMatchObject([{ pdcIn: 0, netBalance: 0 }]);
    await step('PRESENT');
    expect((await run('customer_statement_detail')).rows).toMatchObject([{ pdcIn: 13.47 }]);
    await step('CLEAR');
    expect((await run('customer_statement')).rows).toMatchObject([{ pdcIn: 0, credit: 13.47, balance: -13.47 }]);
    expect((await run('customer_summary', { toDate: past })).rows).toMatchObject([{ pdcIn: 13.47, netBalance: 0 }]);
  });

  it('expands selected linked groups once, filters roles and exports the same amounts', async () => {
    const { run, customerId, supplierId, request, cheque } = await fixture();

    await cheque('PDCR', '14.12');
    await cheque('PDCP', '5.20');
    expect((await request('masters/customers/' + customerId, { linkedSupplierId: supplierId }, crypto.randomUUID(), 'PATCH')).status).toBe(200);
    const presetName = 'combined_statement_detail';
    const selected = { customerIds: [customerId], supplierIds: [supplierId] };

    for (const filter of [selected, { customerIds: [customerId] }, { supplierIds: [supplierId] }]) {
      const report = await run(presetName, filter);

      expect(report.rows).toMatchObject([{ groupTotal: -2400, pdcIn: 14.12, pdcOut: 5.2 }]);
      expect(report.totals.grandTotal).toBe(-2400);
    }

    expect((await run('combined_summary', { customerIds: [crypto.randomUUID()] })).rows).toEqual([]);
    expect((await run('combined_activity', { accountRole: 'customer' })).rows).toMatchObject([{ balance: 0, pdcIn: 14.12 }]);
    expect((await run('combined_activity', { accountRole: 'customer' })).columns.map(c => c.key)).not.toContain('pdcOut');
    expect((await run('combined_summary', { accountRole: 'supplier' })).rows).toMatchObject([{ pdcOut: 5.2, netBalance: -2400 }]);
    const result = await request('reports/export', { engineId, presetName, ...selected, includePdc: true, format: 'csv' });

    expect(result.status).toBe(200);
    expect(await result.text()).toMatch(/Pending PDCs In[\s\S]*14\.12/);
    expect((await request('reports/run', { engineId, presetName, ...selected, accountRole: 'supplier' })).status).toBe(400);
    expect((await request('reports/run', { engineId, presetName: 'customer_directory', includePdc: true })).status).toBe(400);
  });

  it('keeps movement on a zero closing account when requested and omits quiet accounts', async () => {
    const { run, request, customerId, line } = await fixture();
    const presetName = 'customer_activity';

    expect((await run(presetName, { activityRows: 'moving' })).rows).toEqual([]);
    expect((await request('sales/invoices', { customerId, invoiceDate: today, lines: [line] })).status).toBe(201);
    expect((await request('sales/tranches', {
      customerId, paymentDate: today, paymentMode: 'cash', amountMajor: '1000', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND,
      allocationMode: 'pro_rata',
    })).status).toBe(201);
    expect((await run(presetName, { activityRows: 'moving' })).rows).toMatchObject([{ debit: 1000, credit: 1000, balance: 0 }]);
    expect((await run(presetName, { activityRows: 'nonzero' })).rows).toEqual([]);
  });

  it('removes later-recorded clearances when the dated settlement is already in the ledger', async () => {
    const { cheque, orgId, past, run, request } = await fixture();
    const id = await historicalCheque(orgId, await cheque('PDCR', '9.07'), past);
    const action = 'banking/pdcs/' + id + '/transition';

    expect((await request(action, { event: 'PRESENT' })).status).toBe(200);
    expect((await request(action, { event: 'CLEAR', actionDate: past })).status).toBe(200);
    expect((await run('customer_summary', { toDate: past })).rows).toMatchObject([{ pdcIn: 0, netBalance: -9.07 }]);
  });

  it('requires Customer access to show combined balances even with hidden costs', async () => {
    const { orgId } = await fixture();

    for (const permissions of [{}, { suppliers: ['view'] }]) {
      await expect(executeReportEngine(db, {
        engineId, organizationId: orgId, actorRole: 'clerk', basis: 'accrual', dataset: 'sales', hideCostAndMargin: true,
        presetName: 'combined_summary', actorPermissions: { suppliers: permissions.suppliers ?? [] },
      })).rejects.toThrow(/Party report/);
    }
  });

  it('requires PDC access for each requested direction', async () => {
    const { orgId } = await fixture();
    const report = { organizationId: orgId, engineId, basis: 'accrual', dataset: 'sales', includePdc: true,
      actorRole: 'clerk' } as const;

    for (const presetName of ['supplier_statement', 'combined_summary', 'combined_statement']) {
      await expect(executeReportEngine(db, { ...report, presetName, actorPermissions: { suppliers: ['view'],
        sales_invoices: ['view'], pdc_receivable: ['view'] } })).rejects.toThrow(/PDC/);
    }
  });
});
