import { describe, expect, it } from 'vitest';
import { extractPdfText } from './pdf-text.helper.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Sales serial readback', () => {
  it.each(['Blue tray', 'S-09085'])('finds the sold serial and prints it once on invoices and credits for lot %s', async lotCode => {
    const { request, orgId, customerId, line } = await shop();
    const serialNumber = 'S-09085';
    const { productId } = line;
    const adjustment = await request('inventory/adjustments', {
      date: today, direction: 'in', productId, qty: 1, lotCode, serialNumber,
    });

    expect(adjustment.status).toBe(201);

    const search = await request('masters/search?type=products&ids=' + productId);
    const { items } = await search.json() as { items: { lots: { id: string; lotCode: string; serialNumber: string | null }[] }[] };
    const lot = items[0]?.lots.find(row => row.lotCode === lotCode);

    expect(lot?.serialNumber).toBe(serialNumber);
    const sale = await request('sales/invoices', { customerId, invoiceDate: today, lines: [{ ...line, lotId: lot?.id }] });

    expect(sale.status).toBe(201);

    const { invoiceId } = await sale.json() as { invoiceId: string };
    const query = 'sales/returnable-lines?q=' + serialNumber.toLowerCase();

    expect(await (await request(query)).json()).toMatchObject({ lines: [{ invoiceId, serialNumber }] });
    const returned = await request('sales/credits', {
      invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ productId, qty: 1 }],
    });

    expect(returned.status).toBe(201);
    expect(await (await request(query)).json()).toEqual({ lines: [] });
    const { credit } = await returned.json() as { credit: { id: string } };

    for (const id of [invoiceId, credit.id]) {
      const path = 'sales/invoices/' + id;

      expect(await (await request(path + '/detail')).json()).toMatchObject({ lines: [{ serialNumber }] });

      for (const template of ['a4', 'mini80mm', 'delivery_note', 'urdu']) {
        const pdf = await request(path + '/pdf?template=' + template);

        expect(pdf.status).toBe(200);
        expect(extractPdfText(Buffer.from(await pdf.arrayBuffer())).split(serialNumber), template).toHaveLength(2);
      }
    }

    await assertTenantInvariants(db, orgId, 'serialized returns');
  });
});
