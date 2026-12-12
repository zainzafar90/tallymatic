import { describe, expect, it } from 'vitest';
import { withTenantTx } from '@tezaccount/db';
import { runIdempotentTx } from '../infra/idempotency.js';
import { db, shop, today } from './workflow-shop.fixture.js';

describe.skipIf(!process.env.RUN_PG_TESTS)('Sales Invoice retries across upgrades', () => {
  it('replays a pre-tier request and rejects changes to price selection or quantity', async () => {
    const { orgId, request, customerId, line } = await shop();
    const key = crypto.randomUUID();
    const invoice = { customerId, invoiceDate: today, lines: [{ ...line, taxRatePct: 0 }] };
    const saved = { invoiceId: crypto.randomUUID(), invoiceNumber: 'SI-OLD', lineCount: 1 };

    await withTenantTx(db, orgId, tx => runIdempotentTx(tx, {
      organizationId: orgId, scope: 'sales_invoice', idempotencyKey: key,
      requestPayload: {
        ...invoice, branchId: null, warehouseId: null, dueDate: null, reference: null, notes: null,
        salespersonId: null, overrideCreditLimit: false, inlineReceipt: null,
      },
      execute: async () => saved,
    }));

    const replay = await request('sales/invoices', invoice, key);

    expect(replay.status).toBe(201);
    expect(await replay.json()).toMatchObject({ invoiceId: saved.invoiceId, replayed: true });

    for (const change of [{ priceListId: null }, { priceListId: crypto.randomUUID() }, { lines: [{ ...line, qty: 2 }] }]) {
      const conflict = await request('sales/invoices', { ...invoice, ...change }, key);

      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toMatchObject({ code: 'IDEMPOTENCY_PAYLOAD_MISMATCH' });
    }
  });
});
