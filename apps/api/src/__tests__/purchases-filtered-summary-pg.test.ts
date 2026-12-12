import { describe, expect, it } from 'vitest';
import { createDb } from '@tezaccount/db';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { NOMINAL_CODES } from '../modules/ledger/nominal-codes.js';
import { getPurchasesOverview } from '../modules/purchases/purchases.query.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';

const day = '2026-08-15';
const config = loadApiConfig();

describe.skipIf(!process.env.RUN_PG_TESTS)('Purchases register totals', () => {
  const adminDb = createDb(config.databaseAdminUrl);
  const db = createDb(config.databaseUrl);

  it('applies the same filters to matched counts and totals before pagination, preserving Supplier balances', async () => {
    const slug = 'purchase-summary-' + crypto.randomUUID().slice(0, 12);
    const { org } = await bootstrapTenantOrg(adminDb, { name: slug, slug });
    const actorId = await ensureOrgOwnerUser(adminDb, org.id, slug + '@example.test');
    const app = createApp({
      db, adminDb, nodeEnv: 'test',
      resolveSession: async () => ({ organizationId: org.id, actorId, actorRole: 'owner', isOrgAdmin: true, canOverrideWarranty: true }),
    });

    async function post<T>(path: string, body: unknown, expected = 201): Promise<T> {
      const res = await app.request('/api/' + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(body),
      });

      expect(res.status, await res.clone().text()).toBe(expected);

      return await res.json() as T;
    }

    async function list(filters: string) {
      const res = await app.request('/api/purchases/overview?slim=1&limit=1&' + filters);

      expect(res.status, await res.clone().text()).toBe(200);

      return await res.json() as {
        summary: { totalPayables: number; totalPayablesMinor: string; openBills: number; totalPaid: number };
        totalPayments: number; totalBills: number; totalOrders: number;
        bills: Array<{ billNumber: string }>; payments: Array<{ voucherNo: string }>;
        bankAccounts: Array<{ id: string; code: string }>;
        suppliers: Array<{ id: string; balanceDue: number }>;
      };
    }

    await post('masters/business-units', { name: 'Main', code: 'MAIN', isDefault: true, colorHex: '#224488' });
    const { supplier } = await post<{ supplier: { id: string } }>('masters/suppliers', { businessName: 'Acme Goods', mobile: '03123456789' });
    const { product } = await post<{ product: { id: string } }>('masters/products', {
      code: 'SCREEN', name: 'Screen', salePriceMajor: '1250', purchaseCostMajor: '1000',
    });

    await post('accounting/journals', {
      entryDate: day, memo: 'Funding',
      lines: [
        { accountCode: NOMINAL_CODES.CASH_ON_HAND, debitMajor: '2000' },
        { accountCode: NOMINAL_CODES.OWNER_CAPITAL, creditMajor: '2000' },
      ],
    });

    for (const [notes, cost, paid] of [['north', '1000', '250'], ['south', '350', '350']] as const) {
      await post('purchases/bills', {
        supplierId: supplier.id, billDate: day, notes, reference: 'Ref-' + notes,
        lines: [{ productId: product.id, qty: 1, unitCostMajor: cost, taxRatePct: 0 }],
        inlinePayment: { amountMajor: paid, paymentMode: 'cash', bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, notes },
      });
    }

    const allBills = await list('tab=bills&offset=1');

    expect(allBills.bills).toHaveLength(1);
    expect(allBills.totalBills).toBe(2);
    expect(allBills.summary).toMatchObject({ totalPayables: 750, totalPayablesMinor: '75000', openBills: 1 });

    const unmatched = await list('tab=bills&q=absent');

    expect(unmatched.bills).toEqual([]);
    expect(unmatched.totalBills).toBe(0);
    expect(unmatched.summary).toMatchObject({ totalPayables: 0, totalPayablesMinor: '0', openBills: 0 });
    expect(unmatched.suppliers.find(row => row.id === supplier.id)?.balanceDue).toBe(750);
    expect((await list('tab=bills&statusFilter=paid')).summary.totalPayables).toBe(0);
    expect((await list('tab=bills&dateFrom=2026-08-16')).summary.totalPayables).toBe(0);
    expect((await list('tab=bills&statusFilter=open&q=north')).summary.totalPayables).toBe(750);

    const bill = await list('tab=bills&registerOnly=1&docNo=ref-NORTH&minAmount=1000&maxAmount=1000.00&minBalance=750.00');
    const number = encodeURIComponent(bill.bills[0]?.billNumber.toLowerCase() ?? '');

    expect((await list('tab=bills&q=3456789')).totalBills).toBe(2);
    expect((await list('tab=bills&docNo=nor')).totalBills).toBe(1);
    expect(bill.totalBills).toBe(1);
    expect(bill.summary.totalPayablesMinor).toBe('75000');
    expect(bill.suppliers).toMatchObject([{ id: supplier.id, balanceDue: 750 }]);
    expect((await list('tab=bills&numberFrom=' + number + '&numberTo=' + number)).totalBills).toBe(1);
    expect((await list('tab=bills&docNo=%25')).totalBills).toBe(0);
    expect((await list('tab=bills&maxBalance=749.99')).summary.totalPayablesMinor).toBe('0');
    expect((await list('tab=bills&registerOnly=1&minAmount=1000.01')).suppliers).toEqual([]);
    expect((await list('tab=bills&registerOnly=1&minAmount=1000.01&supplierId=' + supplier.id)).suppliers).toHaveLength(1);

    const hidden = await getPurchasesOverview(db, org.id, { actorRole: 'owner', hideCostAndMargin: true }, {
      tab: 'bills', registerOnly: true, slim: true, limit: 1, minAmount: '2000', maxBalance: '0', sortBy: 'total',
    });

    expect(hidden.totalBills).toBe(2);
    expect(hidden.summary.totalPayablesMinor).toBe('0');
    expect(hidden.bills[0]?.totalMinor).toBe('0');

    for (const invalid of ['minAmount=1.001', 'minBalance=1&maxBalance=0', 'numberFrom=Z&numberTo=A', 'minAmount=1e5']) {
      expect((await app.request('/api/purchases/overview?' + invalid)).status).toBe(400);
    }

    const { purchaseOrder } = await post<{ purchaseOrder: { poNumber: string } }>('purchases/orders', {
      supplierId: supplier.id, orderDate: day, lines: [{ productId: product.id, qty: 2, unitCostMajor: '55.25' }],
    });
    const po = encodeURIComponent(purchaseOrder.poNumber);

    expect((await list('tab=orders&minAmount=110.50&numberFrom=' + po + '&numberTo=' + po)).totalOrders).toBe(1);
    expect((await list('tab=orders&maxAmount=110.49')).totalOrders).toBe(0);
    expect((await list('tab=orders&purchaseStatus=approved')).totalOrders).toBe(1);
    expect((await list('tab=orders&purchaseStatus=fulfilled')).totalOrders).toBe(0);
    expect((await app.request('/api/purchases/overview?tab=orders&purchaseStatus=posted')).status).toBe(400);

    const allPayments = await list('tab=payments&paymentMode=cash&offset=1');
    const cash = allPayments.bankAccounts.find(row => row.code === NOMINAL_CODES.CASH_ON_HAND);
    const byBank = await list('tab=payments&registerOnly=1&minAmount=250.01&maxBalance=0&bankAccountId=' + cash?.id);

    expect(byBank.totalPayments).toBe(1);
    expect(byBank.summary.totalPaid).toBe(350);
    expect((await list('tab=payments&bankAccountId=' + crypto.randomUUID())).totalPayments).toBe(0);
    expect((await list('tab=payments&minBalance=0.01')).totalPayments).toBe(0);

    expect(allPayments.payments).toHaveLength(1);
    expect(allPayments.totalPayments).toBe(2);
    expect(allPayments.summary.totalPaid).toBe(600);
    expect((await list('tab=payments&q=north')).summary.totalPaid).toBe(250);
    expect((await list('tab=payments&q=south')).summary.totalPaid).toBe(350);

    for (const filter of ['q=absent', 'paymentMode=cheque', 'dateTo=2026-08-14']) {
      const result = await list('tab=payments&' + filter);

      expect(result.payments).toEqual([]);
      expect(result.totalPayments).toBe(0);
      expect(result.summary.totalPaid).toBe(0);
    }

    const { payment } = await post<{ payment: { id: string } }>('purchases/payments', {
      supplierId: supplier.id, paymentDate: day, notes: 'cancelled', amountMajor: '40',
      bankAccountCode: NOMINAL_CODES.CASH_ON_HAND, paymentMode: 'cash', allocationMode: 'pro_rata',
    });

    await post('purchases/payments/' + payment.id + '/void', { voidDate: day, reason: 'Posting error' }, 200);

    const reversed = await list('tab=payments&q=cancelled');

    expect(reversed.totalPayments).toBe(1);
    expect(reversed.summary.totalPaid).toBe(0);
    expect((await list('tab=payments&purchaseStatus=posted')).totalPayments).toBe(2);
    expect((await list('tab=payments&purchaseStatus=voided')).totalPayments).toBe(1);

    const { credit } = await post<{ credit: { voucherNo: string; totalMinor: string } }>('purchases/credits', {
      supplierId: supplier.id, creditDate: day, productId: product.id, qty: 1, reason: 'Damaged screen',
    });
    const creditOnly = await list('tab=bills&q=' + encodeURIComponent(credit.voucherNo));

    expect((await list('tab=bills&billType=VI')).totalBills).toBe(2);
    expect((await list('tab=bills&billType=VC')).totalBills).toBe(1);
    expect((await list('tab=bills&billType=VC')).summary.totalPayablesMinor).toBe((-BigInt(credit.totalMinor)).toString());
    expect(creditOnly.totalBills).toBe(1);
    expect(creditOnly.summary.openBills).toBe(0);
    expect(creditOnly.summary.totalPayablesMinor).toBe((-BigInt(credit.totalMinor)).toString());
    expect((await list('tab=bills')).summary.totalPayablesMinor).toBe((75000n - BigInt(credit.totalMinor)).toString());
    expect((await list('q=absent')).summary).toMatchObject({ totalPayablesMinor: '0', totalPaid: 0 });
  });
});
