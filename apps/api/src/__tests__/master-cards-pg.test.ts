import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { renderMasterCard } from '../modules/masters/master-card.renderer.js';
import { extractPdfText } from './pdf-text.helper.js';
import { db, shop } from './workflow-shop.fixture.js';

async function card(response: Response, thermal = false) {
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('application/pdf');
  expect(response.headers.get('cache-control')).toContain('no-store');
  const bytes = Buffer.from(await response.arrayBuffer());
  const pdf = bytes.toString('latin1');

  expect(pdf.match(/\/Type \/Page\b/g)).toHaveLength(1);
  expect(pdf).toContain(thermal ? '/MediaBox [0 0 226.77 ' : '/MediaBox [0 0 595.28 ');

  return extractPdfText(bytes);
}

it('keeps long Product identifiers and the Organization name on a single sheet', async () => {
  const name = 'A'.repeat(255);
  const code = 'B'.repeat(64);
  const sku = 'C'.repeat(80);
  const organization = 'D'.repeat(200);

  for (const template of ['a4', 'mini80mm'] as const) {
    const bytes = await renderMasterCard({ kind: 'Product', name, code, sku, productType: 'assembly', organization, status: 'active' }, template);
    const text = extractPdfText(bytes).replaceAll(' ', '');

    expect(bytes.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);

    for (const field of [name, code, sku, organization]) {
      expect(text).toContain(field);
    }
  }
});

describe.skipIf(!process.env.RUN_PG_TESTS)('Single-record cards', () => {
  it('prints each selected record without contacts, tax IDs, portal access, custom fields or money', async () => {
    const { request, customerId, supplierId, line: { productId } } = await shop();
    const privateFields = {
      contactName: 'Private', phone: '5551234', mobile: '5556789', billingAddress: 'Private street',
      email: 'private@example.test', ntn: 'Private tax', stn: 'Private sales tax',
    };
    const records = [
      { entity: 'customers', id: customerId, fields: { ...privateFields, cnic: 'Private ID', creditLimitMajor: '7255' },
        visible: ['Customer card', 'CUS1', 'Customer One', 'ACTIVE'] },
      { entity: 'suppliers', id: supplierId, fields: { ...privateFields, status: 'inactive' },
        visible: ['Supplier card', 'SUP1', 'Supplier One', 'INACTIVE'] },
      { entity: 'products', id: productId, fields: { sku: 'Screen-P', barcode: 'Private barcode' },
        visible: ['Product card', 'SKU1', 'Display', 'Screen-P', 'Stock'] },
    ];

    for (const { entity, id, fields, visible } of records) {
      const path = 'masters/' + entity + '/' + id;
      const update = { ...fields, customFields: ['Private custom', '', '', ''] };

      expect((await request(path, update, crypto.randomUUID(), 'PATCH')).status).toBe(200);

      for (const suffix of ['', '?template=mini80mm']) {
        const text = await card(await request(path + '/card.pdf' + suffix), Boolean(suffix));

        for (const word of visible) {
          expect(text).toContain(word);
        }

        expect(text).not.toContain(id);
        expect(text).not.toMatch(/private|5551234|5556789|kh_|7,?255\.00|PKR|200\.00|1,000|balance|cost|price/i);
      }
    }
  });

  it('requires each directory view grant, rejects malformed requests and keeps records within their Organization', async () => {
    const { orgId, customerId, supplierId, line: { productId } } = await shop();
    const other = await shop();
    const read = (permissions: Record<string, string[]>, path: string) => createApp({
      db, adminDb: db, resolveSession: async () => ({
        organizationId: orgId, actorId: crypto.randomUUID(), actorRole: 'clerk', canOverrideWarranty: false, permissions,
      }),
    }).request('/api/' + path);

    for (const [entity, id] of Object.entries({ customers: customerId, suppliers: supplierId, products: productId })) {
      const path = 'masters/' + entity + '/' + id + '/card.pdf';
      const permitted = { [entity]: ['view'] };

      expect((await read(permitted, path)).status).toBe(200);
      expect((await read({ sales_invoices: ['view', 'print'], [entity]: ['add'] }, path)).status).toBe(403);
      expect((await read(permitted, path + '?template=urdu')).status).toBe(400);
      expect((await read(permitted, path.replace(id, 'invalid'))).status).toBe(400);
      expect((await other.request(path)).status).toBe(404);
    }
  });
});
