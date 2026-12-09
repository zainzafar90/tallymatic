import { describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { accounts, createDb } from '@tallymatic/db';
import { createApp } from '../app.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';
const APP_URL = process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';

type TestApp = ReturnType<typeof createApp>;

function post(app: TestApp, path: string, body: unknown, idem: string) {
  return app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idem },
    body: JSON.stringify(body),
  });
}

async function getJson<T>(app: TestApp, path: string): Promise<T> {
  const res = await app.request(path);

  expect(res.status, await res.clone().text()).toBe(200);

  return (await res.json()) as T;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Server paging with filtered totals on every remaining list', () => {
  const adminDb = createDb(ADMIN_URL);
  const appDb = createDb(APP_URL);

  it('pages journals, adjustments, audit, warehouses, transfers, labels, claims, nominals and bank ledger', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const today = todayIsoDate();
    const { org } = await bootstrapTenantOrg(adminDb, { name: `Paged Lists Shop ${suffix}`, slug: `pg-${suffix}` });
    const ownerId = await ensureOrgOwnerUser(adminDb, org.id, `pg-owner-${suffix}@tallymatic.pk`);
    const app = createApp({
      db: appDb,
      adminDb,
      resolveSession: async () => ({
        organizationId: org.id, actorId: ownerId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true,
      }),
    });

    await post(app, '/api/masters/business-units', { code: 'GEN', name: 'General', priorityRank: 1 }, `bu-${suffix}`);
    const prodRes = await post(app, '/api/masters/products', {
      code: `PG-${suffix.slice(-4)}`, name: 'Paged Widget', purchaseCostMajor: '100', salePriceMajor: '300',
    }, `p-${suffix}`);
    const productId = ((await prodRes.json()) as { product: { id: string } }).product.id;

    for (const n of [1, 2, 3, 4, 5]) {
      const adj = await post(app, '/api/inventory/adjustments', {
        direction: 'in', date: today, productId, qty: 10, unitCostMajor: String(n * 100), lotCode: `LOT-PG-${n}`,
      }, `adj-${n}-${suffix}`);

      expect(adj.status, await adj.clone().text()).toBe(201);
    }

    const out = await post(app, '/api/inventory/adjustments', {
      direction: 'out', date: today, productId, qty: 1, reason: 'damage',
    }, `adj-out-${suffix}`);

    expect(out.status, await out.clone().text()).toBe(201);

    /* adjustments: page 2, product name, filtered total in bigint */
    type AdjPage = { totalAdjustments: number; filteredTotalValue: number | null; adjustments: Array<{ productName: string; direction: string }> };
    const adjAll = await getJson<AdjPage>(app, '/api/inventory/adjustments?limit=4&offset=0');
    const adjP2 = await getJson<AdjPage>(app, '/api/inventory/adjustments?limit=4&offset=4');
    const adjIn = await getJson<AdjPage>(app, '/api/inventory/adjustments?direction=in&limit=2');

    expect(adjAll.totalAdjustments).toBe(6);
    expect(adjAll.adjustments).toHaveLength(4);
    expect(adjP2.adjustments).toHaveLength(2);
    expect(adjAll.adjustments[0]?.productName).toContain('Paged Widget');
    expect(adjIn.totalAdjustments).toBe(5);
    expect(adjIn.adjustments).toHaveLength(2);
    expect(adjIn.filteredTotalValue).toBe(10 * (100 + 200 + 300 + 400 + 500));
    expect((await getJson<AdjPage>(app, '/api/inventory/adjustments?q=nomatch-zzz')).totalAdjustments).toBe(0);

    /* labels lot picker: lot paging, no cap, filtered units */
    type LabelPage = { totalLabels: number; totalUnits: number; labels: Array<{ lotCode: string; qtyRemaining: number }> };
    const lab1 = await getJson<LabelPage>(app, '/api/inventory/labels?limit=2&offset=0');
    const lab3 = await getJson<LabelPage>(app, '/api/inventory/labels?limit=2&offset=4');
    const labQ = await getJson<LabelPage>(app, '/api/inventory/labels?q=lot-pg-3');

    expect(lab1.totalLabels).toBe(5);
    expect(lab1.totalUnits).toBe(49);
    expect(lab1.labels).toHaveLength(2);
    expect(lab3.labels).toHaveLength(1);
    expect(labQ.totalLabels).toBe(1);
    expect(labQ.totalUnits).toBe(labQ.labels.reduce((acc, l) => acc + l.qtyRemaining, 0));

    /* warehouses + transfers */
    const whCreate = await post(app, '/api/inventory/warehouses', { code: 'PGW2', name: 'Second Counter', warehouseType: 'pos_counter' }, `wh-${suffix}`);

    expect(whCreate.status, await whCreate.clone().text()).toBe(201);
    const overview = await getJson<{ warehouses: Array<{ id: string; code: string; isDefault: boolean }> }>(app, '/api/inventory/warehouses-overview');
    const from = overview.warehouses.find((w) => w.isDefault)?.id;
    const to = overview.warehouses.find((w) => w.code === 'PGW2')?.id;

    for (const n of [1, 2, 3]) {
      const t = await post(app, '/api/inventory/transfers', {
        transferDate: today, fromWarehouseId: from, toWarehouseId: to, productId, qty: 2, notes: `move ${n}`,
      }, `trf-${n}-${suffix}`);

      expect(t.status, await t.clone().text()).toBe(201);
    }

    type WhPage = { totalWarehouses: number; totalUnitsOnHand: number; warehouses: Array<{ code: string; totalUnitsOnHand: number }> };
    const whP1 = await getJson<WhPage>(app, '/api/inventory/warehouses?limit=1&offset=0');
    const whP2 = await getJson<WhPage>(app, '/api/inventory/warehouses?limit=1&offset=1');
    const whQ = await getJson<WhPage>(app, '/api/inventory/warehouses?q=pgw2');

    expect(whP1.totalWarehouses).toBeGreaterThanOrEqual(2);
    expect(whP2.warehouses).toHaveLength(1);
    expect(whP1.warehouses[0]?.code).not.toBe(whP2.warehouses[0]?.code);
    expect(whQ.totalWarehouses).toBe(1);
    expect(whQ.totalUnitsOnHand).toBe(6);

    type TrfPage = { totalTransfers: number; filteredTotalCost: number | null; transfers: Array<{ transferNumber: string }> };
    const trfP1 = await getJson<TrfPage>(app, '/api/inventory/transfers?limit=2&offset=0');
    const trfP2 = await getJson<TrfPage>(app, '/api/inventory/transfers?limit=2&offset=2');

    expect(trfP1.totalTransfers).toBe(3);
    expect(trfP1.transfers).toHaveLength(2);
    expect(trfP2.transfers).toHaveLength(1);
    expect(trfP1.filteredTotalCost).toBeGreaterThan(0);

    /* journals: filtered by memo, paged, total debit of filtered set */
    const fund = await post(app, '/api/accounting/journals', {
      entryDate: today,
      memo: 'Cash funding',
      lines: [
        { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitMajor: 1000 },
        { accountCode: NOMINAL_CODES.OWNER_CAPITAL, creditMajor: 1000 },
      ],
    }, `fund-${suffix}`);

    expect(fund.status, await fund.clone().text()).toBe(201);

    for (const n of [1, 2, 3, 4, 5]) {
      const jv = await post(app, '/api/accounting/journals', {
        entryDate: today,
        memo: `Paged JV ${n}`,
        lines: [
          { accountCode: NOMINAL_CODES.OFFICE_MAINTENANCE, debitMajor: n * 10 },
          { accountCode: NOMINAL_CODES.CASH_ON_HAND, creditMajor: n * 10 },
        ],
      }, `jv-${n}-${suffix}`);

      expect(jv.status, await jv.clone().text()).toBe(201);
    }

    type JrnPage = { totalEntries: number; filteredTotalDebit: number | null; journals: Array<{ memo: string; id: string }> };
    const jP1 = await getJson<JrnPage>(app, '/api/accounting/journals?q=paged%20jv&limit=2&offset=0');
    const jP3 = await getJson<JrnPage>(app, '/api/accounting/journals?q=paged%20jv&limit=2&offset=4');

    expect(jP1.totalEntries).toBe(5);
    expect(jP1.filteredTotalDebit).toBe(10 + 20 + 30 + 40 + 50);
    expect(jP1.journals).toHaveLength(2);
    expect(jP3.journals).toHaveLength(1);
    expect(new Set([...jP1.journals, ...jP3.journals].map((j) => j.id)).size).toBe(3);

    /* nominal activity: offset pages past the old 60-row cap */
    type StmtPage = { nominalActivityCount: number; nominalRows: Array<{ voucherNo: string }> };
    const stmt1 = await getJson<StmtPage>(app, '/api/accounting/statements?limit=5&offset=0');
    const stmt2 = await getJson<StmtPage>(app, '/api/accounting/statements?limit=5&offset=5');

    expect(stmt1.nominalActivityCount).toBeGreaterThan(10);
    expect(stmt1.nominalRows).toHaveLength(5);
    expect(stmt2.nominalRows).toHaveLength(5);
    expect(stmt2.nominalRows[0]?.voucherNo === stmt1.nominalRows[0]?.voucherNo && stmt2.nominalRows[1]?.voucherNo === stmt1.nominalRows[1]?.voucherNo).toBe(false);

    /* audit log: total of the filtered set, page 2 differs from page 1 */
    type AuditPage = { total: number; rows: Array<{ id: string }> };
    const a1 = await getJson<AuditPage>(app, '/api/governance/audit-logs?limit=3&offset=0');
    const a2 = await getJson<AuditPage>(app, '/api/governance/audit-logs?limit=3&offset=3');
    const aFilter = await getJson<AuditPage>(app, '/api/governance/audit-logs?entityType=stock_adjustment');

    expect(a1.total).toBeGreaterThan(6);
    expect(a1.rows).toHaveLength(3);
    expect(a2.rows.map((r) => r.id).filter((id) => a1.rows.some((r) => r.id === id))).toHaveLength(0);
    expect(aFilter.total).toBeGreaterThan(0);
    expect(aFilter.total).toBeLessThan(a1.total);
    expect(aFilter.rows).toHaveLength(aFilter.total);

    /* claims board */
    type Shelf = { totalClaims: number; filteredApprovedTotal: number; claims: unknown[] };
    const shelf = await getJson<Shelf>(app, '/api/inventory/shelf-warranty?limit=1&offset=0');

    expect(shelf.totalClaims).toBe(0);
    expect(shelf.claims).toHaveLength(0);
    expect(shelf.filteredApprovedTotal).toBe(0);

    /* bank ledger: every page carries opening + in - out = closing */
    const [cash] = await adminDb.select().from(accounts).where(and(eq(accounts.organizationId, org.id), eq(accounts.code, NOMINAL_CODES.CASH_ON_HAND)));
    const cashId = cash?.id;

    if (cashId) {
      type Ledger = { openingBalance: number; closingBalance: number; endingBalance: number; totalRows: number; totalMoneyIn: number; totalMoneyOut: number; rows: Array<{ moneyIn: number; moneyOut: number }> };
      const l0 = await getJson<Ledger>(app, `/api/banking/accounts/${cashId}/ledger?limit=2&offset=0`);
      const l1 = await getJson<Ledger>(app, `/api/banking/accounts/${cashId}/ledger?limit=2&offset=2`);

      for (const page of [l0, l1]) {
        const inMinor = page.rows.reduce((acc, r) => acc + Math.round(r.moneyIn * 100), 0);
        const outMinor = page.rows.reduce((acc, r) => acc + Math.round(r.moneyOut * 100), 0);

        expect(Math.round(page.openingBalance * 100) + inMinor - outMinor).toBe(Math.round(page.closingBalance * 100));
      }

      expect(l0.totalRows).toBe(6);
      expect(Math.round(l0.totalMoneyIn * 100)).toBe(100000);
      expect(l0.closingBalance).toBe(l0.endingBalance);
      expect(l1.closingBalance).not.toBe(l0.closingBalance);
      expect(Math.round(l0.totalMoneyOut * 100)).toBe(Math.round((10 + 20 + 30 + 40 + 50) * 100));
    }
  });
});
