import { withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { minorToNumber, type BatchCreateInvoicesInput } from '@tezaccount/shared';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { createCombinedInvoiceInTx } from './combined-invoice.service.js';
import type { InvoicePriceActor } from './invoice-guard.helper.js';

export async function batchCreateInvoices(
  db: TezAccountDb,
  params: BatchCreateInvoicesInput & InvoicePriceActor & { organizationId: string; idempotencyKey?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: params.organizationId,
      scope: 'POST:/api/sales/invoices/batch',
      idempotencyKey: params.idempotencyKey,
      requestPayload: params.invoices,
      statusCode: 201,
      execute: async () => {
        const created: Array<{ id: string; invoiceNumber: string; total: number }> = [];

        for (const item of params.invoices) {
          const { invoice } = await createCombinedInvoiceInTx(tx, {
            ...item,
            organizationId: params.organizationId,
            actorId: params.actorId,
            isOrgAdmin: params.isOrgAdmin,
            permissions: params.permissions,
          });

          created.push({ id: invoice.id, invoiceNumber: invoice.invoiceNumber, total: minorToNumber(invoice.totalMinor) });
        }

        return { count: created.length, invoices: created };
      },
    });

    return { ...result, replayed };
  });
}
