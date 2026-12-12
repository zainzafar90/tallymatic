import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { addDaysIso } from '@tezaccount/accounting-core';
import {
  accounts, createDb, customers, fixedAssets, journalEntries, lettersOfCredit, orgMemberPolicies,
  products, salesOrders, stockLots, suppliers, withTenantTx,
} from '@tezaccount/db';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { todayIsoDate } from '../infra/tenant-context.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { ensureDemoShopSeeded } from '../modules/tenant/seed-demo-shop.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Member lock dates on dated documents', () => {
  const config = loadApiConfig();
  const adminDb = createDb(config.databaseAdminUrl);
  const db = createDb(config.databaseUrl);
  const today = todayIsoDate();
  const locked = addDaysIso(today, -3);
  const open = addDaysIso(today, -2);
  const unlocked = { lockMode: 'none', fixedLockDate: null, rollingUnlockDays: 0 };

  async function shop() {
    const { orgId, ownerUserId } = await ensureDemoShopSeeded(adminDb, db, 'locks-' + crypto.randomUUID());
    const app = createApp({
      db, adminDb,
      resolveSession: async () => ({
        organizationId: orgId, actorId: ownerUserId, actorRole: 'owner', isOrgAdmin: true, canOverrideWarranty: true,
      }),
    });
    const ids = await withTenantTx(db, orgId, async tx => {
      const [customer] = await tx.select().from(customers).limit(1);
      const [product] = await tx.select().from(products).limit(1);
      const [supplier] = await tx.select().from(suppliers).limit(1);

      if (!customer || !product || !supplier) {
        throw new Error('Missing test records');
      }

      return { customerId: customer.id, productId: product.id, supplierId: supplier.id };
    });

    async function policy(patch: { lockMode: string; fixedLockDate: string | null; rollingUnlockDays: number }) {
      const updated = await withTenantTx(db, orgId, tx => tx.update(orgMemberPolicies).set(patch)
        .where(and(eq(orgMemberPolicies.organizationId, orgId), eq(orgMemberPolicies.userId, ownerUserId)))
        .returning({ id: orgMemberPolicies.id }));

      expect(updated).toHaveLength(1);
    }

    function post(path: string, body: unknown, key: string = crypto.randomUUID()) {
      return app.request('/api/' + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(body),
      });
    }

    const snapshot = () => withTenantTx(db, orgId, async tx => ({
      orders: await tx.select().from(salesOrders).orderBy(salesOrders.id),
      assets: await tx.select().from(fixedAssets).orderBy(fixedAssets.id),
      credits: await tx.select().from(lettersOfCredit).orderBy(lettersOfCredit.id),
      journal: await tx.select().from(journalEntries).orderBy(journalEntries.id),
      lots: await tx.select().from(stockLots).orderBy(stockLots.id),
    }));
    const order = { customerId: ids.customerId, docDate: locked, lines: [{ productId: ids.productId, qty: 1, unitPriceMajor: '10' }] };
    const credit = {
      supplierId: ids.supplierId, lcNumber: 'LC-EAST', currencyCode: 'USD',
      exchangeRate: '275.00000000', amountMajor: '15', openDate: locked, maturityDate: today,
    };

    const create = (entryDate: string) => post('accounting/journals', { entryDate, memo: 'Capital entry', lines: [
      { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitMajor: '10' },
      { accountCode: NOMINAL_CODES.GENERAL_RESERVES, creditMajor: '10' },
    ] });

    return { orgId, ownerUserId, post, create, policy, snapshot, order, credit, productId: ids.productId };
  }

  async function expectLocked(response: Response) {
    expect(response.status, await response.clone().text()).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'PERIOD_LOCKED' });
  }

  it('checks the committed rule when a lock update races a posting', async () => {
    const { orgId, ownerUserId, create, snapshot } = await shop();
    const before = await snapshot();
    const { pending } = await withTenantTx(db, orgId, async tx => {
      await tx.update(orgMemberPolicies).set({ lockMode: 'fixed_date', fixedLockDate: locked })
        .where(and(eq(orgMemberPolicies.organizationId, orgId), eq(orgMemberPolicies.userId, ownerUserId)));
      await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.code, NOMINAL_CODES.CASH_ON_HAND)).for('update');

      const pending = create(locked);

      await vi.waitFor(async () => {
        const blocked = await tx.execute(sql`select 1 from pg_locks where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))`);

        expect(blocked.rows.length).toBeGreaterThan(0);
      }, { timeout: 3000 });

      return { pending };
    });

    await expectLocked(await pending);
    expect(await snapshot()).toEqual(before);
  });

  for (const rule of [
    { lockMode: 'fixed_date', fixedLockDate: locked, rollingUnlockDays: 0 },
    { lockMode: 'rolling_days', fixedLockDate: null, rollingUnlockDays: 2 },
  ]) {
    describe(rule.lockMode, () => {
      it('applies the same cutoff through both direct Sales Order endpoints', async () => {
        const { post, policy, snapshot, order } = await shop();

        const before = await snapshot();

        await policy(rule);
        await expectLocked(await post('sales/pipeline', { ...order, docType: 'SO' }));
        await expectLocked(await post('sales/orders', order));
        expect(await snapshot()).toEqual(before);
        expect((await post('sales/orders', { ...order, docDate: open })).status).toBe(201);
      });

      it('checks the date copied into a Sales Order and keeps a rejected Quotation conversion retryable', async () => {
        const { post, policy, snapshot, order } = await shop();
        const quote = await post('sales/pipeline', { ...order, docType: 'SQ' });

        expect(quote.status, await quote.clone().text()).toBe(201);

        const { document } = await quote.json() as { document: { id: string } };
        const request = () => post('sales/quotes/' + document.id + '/convert', {}, 'convert-once');

        const before = await snapshot();

        await policy(rule);
        await expectLocked(await request());
        expect(await snapshot()).toEqual(before);
        await policy(unlocked);
        expect((await request()).status).toBe(201);
        await policy(rule);
        expect(await (await request()).json()).toMatchObject({ replayed: true });
        expect((await snapshot()).orders).toHaveLength(before.orders.length + 1);
      });

      it('checks Fixed Asset acquisition even without capitalization', async () => {
        const { post, policy, snapshot } = await shop();
        const asset = {
          assetCode: 'RACK', name: 'Warehouse rack', acquisitionDate: locked, costMajor: '100',
          usefulLifeMonths: 24, depreciationMethod: 'slm', capitalizeInLedger: false,
        };

        const before = await snapshot();

        await policy(rule);
        await expectLocked(await post('fixed-assets', { ...asset, capitalizeInLedger: true }));
        await expectLocked(await post('fixed-assets', { ...asset, openingAccumulatedDepMajor: '10' }));
        expect(await snapshot()).toEqual(before);
        expect((await post('fixed-assets', { ...asset, acquisitionDate: open })).status).toBe(201);
        expect((await snapshot()).journal).toEqual(before.journal);
      });

      it('checks Letter of Credit opening with no deposit or fee', async () => {
        const { post, policy, snapshot, credit } = await shop();

        const before = await snapshot();

        await policy(rule);
        await expectLocked(await post('manufacturing/lcs', { ...credit, marginDepositMajor: '1' }));
        await expectLocked(await post('manufacturing/lcs', credit));
        expect(await snapshot()).toEqual(before);
        expect((await post('manufacturing/lcs', { ...credit, openDate: open })).status).toBe(201);
        expect((await snapshot()).journal).toEqual(before.journal);
      });

      it('checks the cancellation date even without a margin refund', async () => {
        const { post, policy, snapshot, credit } = await shop();
        const opened = await post('manufacturing/lcs', credit);

        expect(opened.status, await opened.clone().text()).toBe(201);

        const { lc } = await opened.json() as { lc: { id: string } };
        const cancel = (cancelDate: string) => post('manufacturing/lcs/' + lc.id + '/cancel', { cancelDate, reason: 'Duplicate' });

        const before = await snapshot();

        await policy(rule);
        await expectLocked(await post('manufacturing/lcs/' + lc.id + '/fund-margin', { date: locked, marginDepositMajor: '1' }));
        await expectLocked(await cancel(locked));
        expect(await snapshot()).toEqual(before);
        expect((await cancel(open)).status).toBe(200);
        expect((await snapshot()).journal).toEqual(before.journal);
      });

      it('rolls back locked stock, Journal Entries and reversals and accepts the first open day', async () => {
        const { post, policy, create, snapshot, productId } = await shop();
        const posted = await create(locked);

        expect(posted.status, await posted.clone().text()).toBe(201);

        const { journal } = await posted.json() as { journal: { id: string } };
        const reverse = (reversalDate: string) => post('accounting/journals/' + journal.id + '/reverse', { reversalDate, reason: 'Duplicate' });
        const adjust = (date: string) => post('inventory/adjustments', { date, productId, direction: 'in', qty: 1, unitCostMajor: '5' });

        const before = await snapshot();

        await policy(rule);
        await expectLocked(await create(locked));
        await expectLocked(await reverse(locked));
        await expectLocked(await adjust(locked));
        expect(await snapshot()).toEqual(before);
        expect((await create(open)).status).toBe(201);
        expect((await reverse(open)).status).toBe(201);
        expect((await adjust(open)).status).toBe(201);
      });
    });
  }
});
