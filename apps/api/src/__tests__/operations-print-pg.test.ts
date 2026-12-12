import { describe, expect, it } from 'vitest';
import { inventoryCostLayers, journalEntries, withTenantTx } from '@tezaccount/db';
import { createApp } from '../app.js';
import { extractPdfText } from './pdf-text.helper.js';
import { db, shop, today } from './workflow-shop.fixture.js';

async function fixtures() {
  const { orgId, request, supplierId } = await shop();
  const asset = await request('fixed-assets', {
    assetCode: 'FA-194', name: 'Warehouse cooling', acquisitionDate: today, costMajor: '29300.21',
    usefulLifeMonths: 24, depreciationMethod: 'slm', capitalizeInLedger: false,
  });
  const letter = await request('manufacturing/lcs', {
    supplierId, lcNumber: 'LC-TEST', openDate: today, maturityDate: today, currencyCode: 'KWD',
    amountMajor: '117.023', exchangeRate: '900', shipmentRef: 'SHIP-1', notes: 'private note',
  });

  for (const res of [asset, letter]) {
    expect(res.status, await res.clone().text()).toBe(201);
  }

  const { asset: { id: assetId } } = await asset.json() as { asset: { id: string } };
  const { lc: { id: lcId } } = await letter.json() as { lc: { id: string } };
  const ids = await withTenantTx(db, orgId, tx => tx.select({ id: inventoryCostLayers.id }).from(inventoryCostLayers));
  const charges = await request('manufacturing/landed-costs', {
    date: today, reference: 'Freight', lcId, allocationMethod: 'by_qty', totalChargesMajor: '10.03',
    targetCostLayerIds: ids.map(row => row.id),
  });

  expect(charges.status, await charges.clone().text()).toBe(201);
  const { landedCost: { id: landedId } } = await charges.json() as { landedCost: { id: string } };

  return { orgId, request, paths: [
    { path: 'fixed-assets/' + assetId, scope: 'asset_register', print: 'asset_reports', text: ['Warehouse cooling', '29,300.21', 'FA-194'] },
    { path: 'manufacturing/lcs/' + lcId, scope: 'lc_register', print: 'lc_register', text: ['KWD 117.023', 'LC-TEST', 'SHIP-1'] },
    { path: 'manufacturing/landed-costs/' + landedId, scope: 'landed_cost_vouchers', print: 'landed_cost_vouchers', text: ['Freight', 'PKR 10.03'] },
  ] };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Operation record printing', () => {
  it('uses exact stored amounts, keeps paper choices distinct and has no ledger effects', async () => {
    const { orgId, paths, request } = await fixtures();
    const posted = () => withTenantTx(db, orgId, tx => tx.select().from(journalEntries).orderBy(journalEntries.id));
    const before = await posted();

    for (const record of paths) {
      for (const [paper, width] of [['a4', '595.28'], ['mini80mm', '226.77']]) {
        const res = await request(record.path + '/pdf?template=' + paper);

        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toContain('no-store');
        const pdf = Buffer.from(await res.arrayBuffer());
        const text = await extractPdfText(pdf);

        expect(pdf.toString('latin1')).toContain('/MediaBox [0 0 ' + width);
        expect(text).not.toContain('private note');

        for (const word of record.text) {
          expect(text).toContain(word);
        }
      }
    }

    expect(await posted()).toEqual(before);
  });

  it('requires view, print, cost access and the selected Organization', async () => {
    const { orgId, paths } = await fixtures();
    const other = await shop();

    for (const { path, scope, print } of paths) {
      const read = (permissions: Record<string, string[]>, hideCostAndMargin = false) => createApp({
        db, adminDb: db, resolveSession: async () => ({
          organizationId: orgId, actorId: crypto.randomUUID(), actorRole: 'clerk',
          canOverrideWarranty: false, permissions, hideCostAndMargin,
        }),
      }).request('/api/' + path + '/pdf');
      const grants = { [scope]: ['view'], [print]: scope === print ? ['view', 'print'] : ['print'], cost_visibility: ['view'] };

      expect((await read(grants)).status).toBe(200);
      expect((await read(grants, true)).status).toBe(403);
      expect((await read({ ...grants, cost_visibility: [] })).status).toBe(403);
      expect((await read({ ...grants, [scope]: ['print'] })).status).toBe(403);
      expect((await read({ ...grants, [print]: ['view'] })).status).toBe(403);
      expect((await other.request(path + '/pdf')).status).toBe(404);
    }
  });
});

describe.skipIf(!process.env.RUN_PG_TESTS)('Shipment Documents', () => {
  it('searches all dates and keeps same shipment and same-date documents distinct per Organization', async () => {
    const { request, orgId, supplierId } = await shop();

    for (const lcNumber of ['LC-A', 'LC-B', 'LC-C']) {
      const result = await request('manufacturing/lcs', {
        supplierId, lcNumber, openDate: today, maturityDate: today, currencyCode: 'USD',
        amountMajor: '1', exchangeRate: '271', shipmentRef: lcNumber === 'LC-A' ? 'ShipA' : 'SHIP_',
      });

      expect(result.status).toBe(201);
    }

    const path = 'manufacturing/shipment-documents/LC?q=ship_&limit=1';
    const first = await (await request(path)).json() as { rows: { number: string }[]; total: number };
    const next = await (await request(path + '&offset=1')).json() as typeof first;

    expect(first.total).toBe(2);
    expect([...first.rows, ...next.rows].map(row => row.number).sort()).toEqual(['LC-B', 'LC-C']);
    expect(await (await request(path + '&order=oldest')).json()).toEqual(next);
    const other = await shop();

    expect(await (await other.request(path)).json()).toEqual({ rows: [], total: 0 });
    const denied = createApp({
      db, adminDb: db, resolveSession: async () => ({
        organizationId: orgId, actorId: crypto.randomUUID(), actorRole: 'clerk',
        canOverrideWarranty: false, permissions: { landed_cost_vouchers: ['view'] },
      }),
    });

    expect((await denied.request('/api/' + path)).status).toBe(403);
  });
});
