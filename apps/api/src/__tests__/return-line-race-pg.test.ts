import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { salesInvoices, withTenantTx } from '@tezaccount/db';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

async function sale(qty: number) {
  const { request, orgId, customerId, line } = await shop();
  const res = await request('sales/invoices', {
    customerId, invoiceDate: today, lines: [{ ...line, qty, unitPriceMajor: '1000.02', discountPct: 10 }],
  });
  const { invoiceId } = await res.json() as { invoiceId: string };
  const detail = await request('sales/invoices/' + invoiceId + '/detail');
  const invoiceLineId = (await detail.json() as { lines: { id: string }[] }).lines[0]?.id;
  const credit = (id = invoiceLineId) => request('sales/credits', {
    invoiceId, creditDate: today, restockType: 'good_stock', lines: [{ invoiceLineId: id, productId: line.productId, qty: 1 }],
  });
  const claim = () => request('claims', {
    customerId, invoiceId, invoiceLineId, claimDate: today, qty: 1, resolution: 'invoice_credit',
    reason: 'Display failed', surplusMode: 'unit_customer_credit',
  });
  const remaining = async () => {
    const result = await request('sales/returnable-lines?invoiceId=' + invoiceId);

    return (await result.json() as { lines: { returnableQty: number }[] }).lines[0]?.returnableQty ?? 0;
  };
  const original = async () => {
    const [row] = await withTenantTx(db, orgId, tx => tx.select().from(salesInvoices).where(eq(salesInvoices.id, invoiceId)));

    return row;
  };

  return { orgId, credit, claim, remaining, original };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Quick Return and Customer Claims on one sold line', () => {
  it('rejects a stale line ID and serializes competing requests for the last unit', async () => {
    const { orgId, credit, claim, remaining } = await sale(1);

    expect((await credit(crypto.randomUUID())).status).toBe(400);
    expect(await remaining()).toBe(1);

    const results = await Promise.all([credit(), claim()]);

    expect(results.map(result => result.status).sort()).toEqual([201, 400]);
    expect(await remaining()).toBe(0);
    await assertTenantInvariants(db, orgId, 'one return and one rejected competitor');
  });

  it('allocates a rounding difference once across a Claim, a good-stock return and another Claim', async () => {
    const { orgId, credit, claim, remaining, original } = await sale(3);

    expect((await original())?.totalMinor).toBe(270005n);
    expect((await claim()).status).toBe(201);
    expect((await original())?.balanceDueMinor).toBe(180003n);
    expect((await credit()).status).toBe(201);
    expect((await original())?.balanceDueMinor).toBe(90002n);
    expect((await claim()).status).toBe(201);
    expect((await original())?.balanceDueMinor).toBe(0n);
    expect(await remaining()).toBe(0);
    await assertTenantInvariants(db, orgId, 'three units credited with no residual');
  });
});
