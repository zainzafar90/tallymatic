import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  businessUnits, createDb, invoiceUnitSlices, journalEntries, salesInvoices, supplierBills, withTenantTx,
} from '@tezaccount/db';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { postJournalInTx } from '../modules/ledger/journal-writer.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const day = '2026-07-01';
const config = loadApiConfig();
const adminDb = createDb(config.databaseAdminUrl);
const db = createDb(config.databaseUrl);

async function setup() {
  const slug = 'origin-' + crypto.randomUUID().slice(0, 12);
  const { org, branch } = await bootstrapTenantOrg(adminDb, { slug, name: slug });
  const organizationId = org.id;
  const actorId = await ensureOrgOwnerUser(adminDb, organizationId, slug + '@example.test');
  const app = createApp({
    adminDb, db, nodeEnv: 'test',
    resolveSession: async () => ({ organizationId, actorId, actorRole: 'owner', isOrgAdmin: true, canOverrideWarranty: true }),
  });

  async function post<T>(path: string, body: unknown, status = 201): Promise<T> {
    const response = await app.request('/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(body),
    });

    expect(response.status, await response.clone().text()).toBe(status);

    return await response.json() as T;
  }

  const unit = async (code: string, priorityRank: number, isDefault = false) => {
    const result = await post<{ businessUnit: { id: string } }>('masters/business-units', {
      code, name: code + ' Shop', priorityRank, isDefault, colorHex: '#109812',
    });

    return result.businessUnit.id;
  };
  const first = await unit('FIRST', 1);
  const main = await unit('MAIN', 10, true);
  const { customer } = await post<{ customer: { id: string } }>('masters/customers', { businessName: 'Buyer', accountNumber: 'CUS' });
  const { supplier } = await post<{ supplier: { id: string } }>('masters/suppliers', { businessName: 'Vendor', accountNumber: 'SUP' });
  const setInactive = (id: string) => withTenantTx(db, organizationId, tx =>
    tx.update(businessUnits).set({ status: 'inactive' }).where(eq(businessUnits.id, id))
  );

  return { app, organizationId, branchId: branch.id, customer, supplier, post, unit, first, main, setInactive };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Opening balance provenance and Business Unit assignment', () => {
  it.each(['customer', 'supplier'] as const)('validates %s openings before posting the entire batch', async side => {
    const { organizationId, post, unit, first, main, setInactive } = await setup();
    const expired = await unit('OLD', 2);
    const party = side === 'customer' ? 'CUS' : 'SUP';
    const submit = (codes: string[], dryRun: boolean, status = 201) =>
      post<{ import: { errors: Array<{ row: number; reason: string }> } }>('platform/import', {
        entityType: side + '_opening_balances', entryDate: day, dryRun,
        csvText: ['accountNumber,amount,docNo,divisionCode', ...codes.map((code, i) => [party, '925', 'DOC-' + i, code].join(','))].join('\n'),
      }, status);

    expect((await submit(['OLD'], true)).import.errors).toEqual([]);
    await setInactive(expired);

    const preview = await submit(['', 'OOPS', 'OLD'], true);

    expect(preview.import.errors).toEqual([
      { row: 3, reason: expect.stringContaining('OOPS') },
      { row: 4, reason: expect.stringContaining('OLD') },
    ]);

    for (const code of ['OLD', 'OOPS']) {
      await submit(['FIRST', code], false, 400);
    }

    await withTenantTx(db, organizationId, async tx => {
      expect(await tx.select().from(journalEntries)).toEqual([]);
      expect(await tx.select().from(invoiceUnitSlices)).toEqual([]);
      expect(await tx.select().from(salesInvoices)).toEqual([]);
      expect(await tx.select().from(supplierBills)).toEqual([]);
    });
    await submit(['', 'first'], false);

    const slices = await withTenantTx(db, organizationId, tx => tx.select().from(invoiceUnitSlices));

    expect(slices.map(row => row.businessUnitId).sort()).toEqual([first, main].sort());
    expect(slices.every(row => row.originalAmountMinor === 92500n)).toBe(true);
    await setInactive(main);
    expect((await submit(['', 'FIRST'], true)).import.errors[0]?.reason).toMatch(/default/i);
  });

  it('keeps real activity and verified legacy openings distinct across two backfills', async () => {
    const { app, organizationId, branchId, customer, supplier, post, main } = await setup();
    const { product } = await post<{ product: { id: string } }>('masters/products', {
      code: 'PROD', name: 'Opening Balance B/F', productType: 'stock', defaultBusinessUnitId: main,
      salePriceMajor: '1080', purchaseCostMajor: '300',
    });
    const reference = 'OPENING-BALANCE';

    await adminDb.execute(sql`
      INSERT INTO org_subscriptions (organization_id, plan_id, status, billing_cycle)
      SELECT ${organizationId}, id, 'active', 'monthly' FROM plans WHERE code = 'enterprise_all_unlocked'
      ON CONFLICT (organization_id) DO UPDATE SET plan_id = EXCLUDED.plan_id
    `);
    await post('purchases/bills', {
      supplierId: supplier.id, billDate: day, reference,
      lines: [{ productId: product.id, qty: 3, unitCostMajor: '300', taxRatePct: 0 }],
    });
    await post('sales/invoices', {
      customerId: customer.id, invoiceDate: day, reference,
      lines: [{ productId: product.id, qty: 1, unitPriceMajor: '1080', taxRatePct: 0 }],
    });

    const source = readFileSync(new URL('../../../../packages/db/src/sql/rls-and-invariants.sql', import.meta.url), 'utf8');
    const backfill = source.match(/-- Idempotent backfill of opening_balance[^\n]*\n([\s\S]+?)\nALTER TABLE sales_invoices/)?.[1];

    if (!backfill) {
      throw new Error('Opening balance migration missing');
    }

    await withTenantTx(db, organizationId, async tx => {
      for (const side of ['customer', 'supplier'] as const) {
        const ar = side === 'customer';
        const docNo = ar ? 'SI-LEGACY' : 'VI-LEGACY';
        const amount = 92500n;
        const control = {
          accountCode: ar ? NOMINAL_CODES.DEBTORS : NOMINAL_CODES.TRADE_CREDITORS,
          partyType: side, partyId: ar ? customer.id : supplier.id, businessUnitId: main,
          debitBaseMinor: ar ? amount : 0n, creditBaseMinor: ar ? 0n : amount,
        };
        const offset = {
          accountCode: NOMINAL_CODES.GENERAL_RESERVES, description: 'Opening Balance Equity Offset', businessUnitId: main,
          debitBaseMinor: ar ? 0n : amount, creditBaseMinor: ar ? amount : 0n,
        };
        const journal = await postJournalInTx(tx, {
          organizationId, branchId, voucherType: 'JN', reference: docNo, entryDate: day,
          memo: ar ? 'Customer Opening Balance — Buyer' : 'Supplier Opening Balance — Vendor',
          lines: ar ? [control, offset] : [offset, control],
        });
        const base = {
          organizationId, branchId, journalEntryId: journal.id, dueDate: day,
          subtotalMinor: amount, totalMinor: amount, balanceDueMinor: amount,
        };

        if (ar) {
          await tx.insert(salesInvoices).values({ ...base, customerId: customer.id, invoiceNumber: docNo, invoiceDate: day, reference });
        } else {
          await tx.insert(supplierBills).values({ ...base, supplierId: supplier.id, billNumber: docNo, billDate: day });
        }
      }

      for (let i = 0; i < 2; i++) {
        await tx.execute(sql.raw(backfill));

        for (const table of [salesInvoices, supplierBills]) {
          const docs = await tx.select({ origin: table.origin, total: table.totalMinor }).from(table).orderBy(table.totalMinor);

          expect(docs.find(row => row.total === 92500n)?.origin).toBe('opening_balance');
          expect(docs.find(row => row.total !== 92500n)?.origin).toBe('transaction');
        }
      }
    });

    const report = async (engineId: string, extra = {}) => {
      const result = await post<{ report: { rows: object[] } }>('reports/run', { engineId, fromDate: day, toDate: day, ...extra }, 200);

      return result.report.rows;
    };

    expect(await report('sales_register')).toEqual([expect.objectContaining({ total: 1080 })]);
    expect(await report('analytical_crosstab', { dataset: 'sales', year: 2026 })).toEqual([expect.objectContaining({ annual: 1080 })]);
    expect(await report('tax_compliance', { presetName: 'GST Return Summary' })).toHaveLength(2);

    for (const [path, detail] of [
      [`sales/customers/${customer.id}/statement?detailed=1`, 'Sale Invoice'],
      [`khata/customers/${customer.id}/timeline?limit=50`, 'Sale Invoice'],
      [`purchases/suppliers/${supplier.id}/statement`, 'Supplier Bill'],
    ] as const) {
      const response = await app.request('/api/' + path);
      const { rows } = await response.json() as { rows: Array<{ details: string; items?: unknown[] }> };

      expect(rows).toHaveLength(2);
      expect(rows.some(row => row.details === detail)).toBe(true);
      expect(rows.some(row => row.details.startsWith('Opening Balance'))).toBe(true);

      if (path.startsWith('sales/')) {
        expect(rows.find(row => row.details === detail)?.items).toHaveLength(1);
      }
    }
  });
});
