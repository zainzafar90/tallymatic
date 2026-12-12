import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accounts, createDb, customers, salesInvoices, salesReceipts, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { loadApiConfig } from '../config/env.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { listSalesInvoicesRegister } from '../modules/sales/sales-register.service.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Sales registers', () => {
  const config = loadApiConfig();
  const adminDb = createDb(config.databaseAdminUrl);
  const db = createDb(config.databaseUrl);

  it('filters and sorts before paging and totals active documents in the entire filtered set', async () => {
    const slug = 'register-' + crypto.randomUUID().slice(0, 10);
    const { org } = await bootstrapTenantOrg(adminDb, { name: 'Sales registers', slug });
    const actorId = await ensureOrgOwnerUser(adminDb, org.id, slug + '@example.test');
    const organizationId = org.id;
    const app = createApp({
      adminDb, db, resolveSession: async () => ({
        organizationId, actorId, actorRole: 'owner', isOrgAdmin: true, canOverrideWarranty: true,
      }),
    });
    const date = '2025-03-04';
    const first = crypto.randomUUID();
    const last = crypto.randomUUID();
    const bankAccountId = await withTenantTx(db, organizationId, async (tx) => {
      await tx.insert(customers).values([
        { organizationId, id: first, accountNumber: 'A1', businessName: 'Alpha', mobile: '202-001' },
        { organizationId, id: last, accountNumber: 'Z2', businessName: 'Zulu' },
      ]);

      const [bank] = await tx.select({ id: accounts.id }).from(accounts).where(
        and(eq(accounts.organizationId, organizationId), eq(accounts.isBankOrCash, true))
      ).limit(1);

      if (!bank) {
        throw new Error('Missing Cash Account');
      }

      const invoice = {
        organizationId, customerId: first, invoiceDate: date, dueDate: date, subtotalMinor: 1001n,
        totalMinor: 1001n, balanceDueMinor: 1001n, reference: 'Doc%_A',
      };

      await tx.insert(salesInvoices).values([
        { ...invoice, invoiceNumber: 'SI-01', balanceDueMinor: 1n, paidMinor: 1000n, status: 'partially_paid' },
        { ...invoice, invoiceNumber: 'SI-02', customerId: last },
        { ...invoice, invoiceNumber: 'SI-03', status: 'voided' },
        { ...invoice, invoiceNumber: 'SI-04', reference: 'Doc12A' },
        { ...invoice, invoiceNumber: 'SC-05', docType: 'SC', balanceDueMinor: 0n, status: 'paid' },
      ]);

      const receipt = {
        organizationId, customerId: first, receiptDate: date, bankAccountId: bank.id, cashAmountMinor: 1001n,
        totalSettledMinor: 1002n, whtAmountMinor: 1n, unallocatedMinor: 1n, reference: 'Doc%_A',
      };

      await tx.insert(salesReceipts).values([
        { ...receipt, voucherNo: 'SR-01' },
        { ...receipt, voucherNo: 'SR-02', customerId: last },
        { ...receipt, voucherNo: 'SR-03', status: 'voided' },
        { ...receipt, voucherNo: 'SR-04', paymentMode: 'bank_transfer', unallocatedMinor: 0n },
      ]);

      return bank.id;
    });

    async function get(type: 'invoices' | 'receipts', query: string) {
      const res = await app.request('/api/sales/' + type + '?slim=1&' + query);

      expect(res.status, await res.clone().text()).toBe(200);

      return await res.json() as Record<string, unknown>;
    }

    const shared = 'limit=1&offset=1&docNo=doc%25_A&minAmount=10.01&maxAmount=10.01&minBalance=0.01'
      + '&dateFrom=' + date + '&dateTo=' + date + '&customerIds=' + first + ',' + last;
    const invoices = await get('invoices', shared + '&sortBy=customer&sortDir=asc&documentStatus=overdue');

    expect(invoices).toMatchObject({ totalInvoices: 2, totalOpen: 10.02, invoices: [{ invoiceNumber: 'SI-02' }] });
    expect(await get('invoices', 'numberFrom=si-01&numberTo=si-01&maxBalance=0.01&documentStatus=partially_paid'))
      .toMatchObject({ totalInvoices: 1, totalOpen: 0.01, invoices: [{ invoiceNumber: 'SI-01' }] });
    expect(await get('invoices', 'q=202-001&docType=SC&maxBalance=0'))
      .toMatchObject({ totalInvoices: 1, totalOpen: 0, invoices: [{ invoiceNumber: 'SC-05' }] });
    expect(await get('invoices', 'documentStatus=voided')).toMatchObject({ totalInvoices: 1, totalOpen: 0 });
    expect(await get('invoices', 'maxAmount=10.00')).toMatchObject({ totalInvoices: 0, totalOpen: 0 });
    expect(await get('invoices', 'dateTo=2025-03-03')).toMatchObject({ totalInvoices: 0 });

    const returns = await listSalesInvoicesRegister(db, organizationId, { slim: true }, {
      isOrgAdmin: false, permissions: { sales_credits: ['view'] },
    });

    expect(returns).toMatchObject({ totalInvoices: 1, totalOpen: 0, invoices: [{ invoiceNumber: 'SC-05' }] });

    const receipts = await get('receipts', shared + '&sortBy=accountNumber&sortDir=desc&paymentMode=cash'
      + '&bankAccountId=' + bankAccountId + '&documentStatus=unallocated');

    expect(receipts).toMatchObject({
      totalReceipts: 2, totalCollected: 20.02, totalWht: 0.02, receipts: [{ voucherNo: 'SR-01' }],
      bankAccounts: [{ id: bankAccountId }],
    });
    expect(await get('receipts', 'q=202-001&numberFrom=SR-02&numberTo=sr-04&documentStatus=posted'))
      .toMatchObject({ totalReceipts: 1, totalCollected: 10.01, receipts: [{ voucherNo: 'SR-04' }] });
    expect(await get('receipts', 'maxBalance=0&customerIds=' + last)).toMatchObject({ totalReceipts: 0 });
    expect(await get('receipts', 'bankAccountId=' + crypto.randomUUID())).toMatchObject({ totalReceipts: 0 });
    expect(await get('receipts', 'documentStatus=voided')).toMatchObject({ totalReceipts: 1, totalCollected: 0, totalWht: 0 });
    expect(await get('receipts', 'maxAmount=10.00')).toMatchObject({ totalReceipts: 0, totalCollected: 0 });
    expect((await app.request('/api/sales/invoices?minAmount=0.001')).status).toBe(400);
    expect((await app.request('/api/sales/receipts?minBalance=1&maxBalance=0')).status).toBe(400);
  });
});
