import { describe, expect, it } from 'vitest';
import { createDb, salesInvoiceLines, salesInvoices, withTenantTx } from '@tezaccount/db';
import { loadApiConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { bootstrapTenantOrg, ensureOrgOwnerUser } from '../modules/tenant/bootstrap-tenant.js';
import { extractPdfText } from './pdf-text.helper.js';

interface Statement {
  openByUnit: Array<{ remaining: number }>;
  rows: Array<{ docType: string; items?: unknown[]; credit: number }>;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Customer statement posted amounts and dates', () => {
  const config = loadApiConfig();
  const adminDb = createDb(config.databaseAdminUrl);
  const db = createDb(config.databaseUrl);

  it('preserves sold Product labels and posted amounts through Claims, Credits and reprints without exposing internal details', async () => {
    const slug = 'stmt-' + crypto.randomUUID().slice(0, 12);
    const { org } = await bootstrapTenantOrg(adminDb, { name: 'Test Shop', slug });
    const actorId = await ensureOrgOwnerUser(adminDb, org.id, slug + '@example.test');
    const app = createApp({
      adminDb, db,
      resolveSession: async () => ({ organizationId: org.id, actorId, actorRole: 'owner', isOrgAdmin: true, canOverrideWarranty: true }),
    });

    async function request<T>(path: string, body?: unknown, method = body ? 'POST' : 'GET'): Promise<T> {
      const res = await app.request('/api/' + path, {
        method,
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(body),
      });

      expect(res.ok, await res.clone().text()).toBe(true);

      return await res.json() as T;
    }

    async function pdf(path: string) {
      const res = await app.request('/api/' + path);

      expect(res.status).toBe(200);

      return extractPdfText(Buffer.from(await res.arrayBuffer()));
    }

    const { businessUnit } = await request<{ businessUnit: { id: string } }>('masters/business-units', {
      code: 'GEN', name: 'General', priorityRank: 1,
    });

    const { customer } = await request<{ customer: { id: string; liveKhataToken: string } }>('masters/customers', {
      businessName: 'Buyer', termDays: 30, portalEnabled: true,
    });
    const { supplier } = await request<{ supplier: { id: string } }>('masters/suppliers', { businessName: 'Private Supplier', termDays: 30 });
    const { product } = await request<{ product: { id: string } }>('masters/products', {
      code: 'DSP', name: 'Display', purchaseCostMajor: '217', salePriceMajor: '1000', defaultCustomerWarrantyDays: 30,
    });
    const customerId = customer.id;
    const productId = product.id;
    const invoiceDate = '2026-02-09';
    const { bill } = await request<{ bill: { id: string } }>('purchases/bills', {
      supplierId: supplier.id, billDate: invoiceDate,
      lines: [{ productId, qty: 10, unitCostMajor: '217', supplierWarrantyDays: 90 }],
    });
    const { invoiceId, invoiceNumber } = await request<{ invoiceId: string; invoiceNumber: string }>('sales/invoices', {
      customerId, invoiceDate, notes: 'Collect at counter', lines: [{ productId, qty: 2, unitPriceMajor: '1000', discountPct: 10, taxRatePct: 10 }],
    });
    const detail = await request<{ lines: Array<{ id: string }> }>(`sales/invoices/${invoiceId}/detail`);
    const invoiceLineId = detail.lines[0]?.id;
    const path = `sales/customers/${customerId}/statement`;
    const open = await request<Statement>(path);

    expect(open.openByUnit).toMatchObject([{ remaining: 1980 }]);
    expect(open.rows[0]?.items).toBeUndefined();

    const sold = { productId, productName: 'Display', productCode: 'DSP' };

    await request('masters/products/' + productId, { code: 'OLED', name: 'Panel' }, 'PATCH');

    for (const q of ['display', 'dsp', 'oled', 'panel']) {
      const result = await request('sales/returnable-lines?q=' + q);

      expect.soft(result, q).toMatchObject({ lines: [{ ...sold, lineId: invoiceLineId }] });
    }

    await request('claims', {
      customerId, invoiceId, invoiceLineId, claimDate: '2026-02-10', qty: 1, resolution: 'invoice_credit',
      reason: 'Sensitive defect', notes: 'Manager review', surplusMode: 'unit_customer_credit',
    });

    const dated = await request<Statement>(path + '?detailed=1&toDate=' + invoiceDate);

    expect.soft(dated.openByUnit).toEqual([]);
    expect.soft(dated.rows[0]?.items).toMatchObject([{
      kind: 'invoice', productName: 'Display', productCode: 'DSP', qty: 2, unitPriceMinor: '100000', discountMinor: '20000', taxMinor: '18000', lineTotalMinor: '198000',
    }]);

    const { credit } = await request<{ credit: { id: string } }>('sales/credits', {
      invoiceId, creditDate: '2026-02-11', restockType: 'good_stock', lines: [{ invoiceLineId, productId, qty: 1 }],
    });

    await request('masters/products/' + productId, { code: 'OTHER', name: 'Replacement' }, 'PATCH');

    for (const id of [invoiceId, credit.id]) {
      const document = 'sales/invoices/' + id;

      expect.soft(await request(document + '/detail')).toMatchObject({ lines: [sold] });

      for (const template of ['a4', 'mini', 'delivery_note']) {
        const text = await pdf(document + '/pdf?template=' + template);

        expect.soft(text, template).toContain('Display');
        expect.soft(text, template).not.toMatch(/Replacement|Panel|Manager review|Sensitive defect|Private Supplier/);

        if (id === invoiceId) {
          expect.soft(text.split('Collect at counter'), template).toHaveLength(2);
        }

        if (template === 'delivery_note') {
          expect.soft(text).toContain('DSP');
        }
      }
    }

    expect.soft(await request('sales/invoices?slim=1&docType=SC')).toMatchObject({
      invoices: [{ id: credit.id, returnItems: [{ productName: 'Display', productCode: 'DSP' }] }],
    });

    const statement = await request<Statement>(path + '?detailed=1');
    const claim = statement.rows.find(row => row.docType === 'CLM');

    expect(claim?.credit).toBe(990);
    expect.soft(claim?.items).toMatchObject([{
      kind: 'claim', sourceInvoiceId: invoiceId, sourceInvoiceNumber: invoiceNumber,
      sourceLineNo: 1, productName: 'Display', productCode: 'DSP', qty: 1, lineTotalMinor: '99000',
    }]);
    expect.soft(statement.rows.find(row => row.docType === 'SC')?.items).toMatchObject([{
      kind: 'credit', productName: 'Display', productCode: 'DSP', qty: 1, lineTotalMinor: '99000', taxMinor: '9000',
    }]);
    expect(JSON.stringify(statement)).not.toMatch(/Manager review|Sensitive defect|Private Supplier|carryingCost/);

    await request('sales/tranches', {
      customerId, paymentDate: '2026-02-12', paymentMode: 'cash', amountMajor: '1', notes: 'Receipt desk copy',
    });

    const publicParty = await request('public/khata/' + customer.liveKhataToken);

    expect(publicParty).toMatchObject({
      party: {
        invoices: [{ lines: [{ productName: 'Display' }] }], claims: [{ productName: 'Display' }], receipts: [{ cashAmount: 1 }],
      },
    });
    expect(JSON.stringify(publicParty)).not.toMatch(/Receipt desk copy|Collect at counter|Manager review|Sensitive defect|Private Supplier/);

    const rendered = await pdf(path + '/pdf?detailed=1');
    const publicText = await pdf(`public/khata/${customer.liveKhataToken}/statement.pdf?detailed=1`);

    expect.soft(rendered).toContain('2 × 1,000.00 - 200.00 discount + 180.00 tax = 1,980.00');
    expect.soft(rendered).toContain('900.00 + 90.00 tax = 990.00');
    expect.soft(rendered).toContain(`Invoice credit | ${invoiceNumber} #1`);
    expect.soft(rendered).toContain('Display');
    expect.soft(rendered).not.toMatch(/Replacement|Panel/);
    expect.soft(rendered.split('Collect at counter')).toHaveLength(2);
    expect(publicText).not.toContain('Invoice credit');
    expect.soft(rendered).toContain('Receipt desk copy');
    expect(publicText).not.toMatch(/Receipt desk copy|Collect at counter|Replacement|Panel/);
    expect(publicText).toContain('Display');
    expect(publicText + rendered).not.toMatch(/Manager review|Sensitive defect|Private Supplier|217\.00/);

    for (const [dateFormat, expected] of [['dd-mm-yyyy', '09-02-2026'], ['yyyy-mm-dd', invoiceDate], ['dd/mm/yyyy', '09-02-2026']] as const) {
      await request('settings/smart', { preferences: { dateFormat } }, 'PUT');

      for (const url of [
        `sales/invoices/${invoiceId}/pdf`, `sales/invoices/${invoiceId}/pdf?template=mini`,
        `purchases/bills/${bill.id}/pdf`, `purchases/suppliers/${supplier.id}/statement/pdf`, path + '/pdf',
      ]) {
        expect.soft(await pdf(url), url).toContain(expected);
      }
    }

    const legacyId = crypto.randomUUID();

    await withTenantTx(db, org.id, async tx => {
      await tx.insert(salesInvoices).values({
        organizationId: org.id, id: legacyId, customerId, invoiceDate, dueDate: invoiceDate,
        invoiceNumber: 'SI-LEGACY', status: 'draft', subtotalMinor: 100n, totalMinor: 100n, balanceDueMinor: 100n,
      });
      await tx.insert(salesInvoiceLines).values({
        organizationId: org.id, invoiceId: legacyId, lineNo: 1, productId, businessUnitId: businessUnit.id,
        qtyUom: '1', qtyBase: '1', unitPriceMinor: 100n, lineTotalMinor: 100n,
      });
    });

    expect(await request('sales/invoices/' + legacyId + '/detail')).toMatchObject({
      lines: [{ productId, productName: 'Replacement', productCode: 'OTHER' }],
    });
  });
});
