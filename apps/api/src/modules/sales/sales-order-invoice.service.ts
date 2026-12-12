import { advanceSalesOrder } from '@tezaccount/accounting-core';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import {
  auditLogs, costLayerConsumptions, fulfillmentNotes, salesInvoices,
  salesOrderLines, salesOrders, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { recordSalesOrderProgressTx } from './sales-order-progress.js';
import { createCombinedInvoiceInTx } from './combined-invoice.service.js';
import { assertBaseCurrencySalesDocTx, loadActorInvoicePolicyTx } from './invoice-guard.helper.js';
import type { PreConsumedStockLine } from './invoice-line-builder.js';

interface StoredGdnLine {
  orderLineId?: string;
  productId: string;
  qty: number;
  lotId?: string | null;
  totalCostMinor?: string;
  consumptionIds?: string[];
  splits?: Array<{ layerId: string; lotId?: string; qtyConsumed: number; unitTotalCostMinor: string; totalCostMinor: string }>;
}

function buildPreConsumedByLine(
  orderLines: Array<typeof salesOrderLines.$inferSelect>,
  gdns: Array<typeof fulfillmentNotes.$inferSelect>
): Map<string, PreConsumedStockLine> {
  const byOrderLine = new Map<string, PreConsumedStockLine>();

  for (const gdn of gdns) {
    const rawLines = Array.isArray(gdn.linesJson) ? (gdn.linesJson as StoredGdnLine[]) : [];

    for (const item of rawLines) {
      if (!item.splits) {
        continue;
      }

      const targetLine = item.orderLineId
        ? orderLines.find((ol) => ol.id === item.orderLineId)
        : orderLines.find((ol) => ol.productId === item.productId);

      if (!targetLine) {
        continue;
      }

      const existing = byOrderLine.get(targetLine.id) ?? {
        lotId: item.lotId ?? null, totalCostMinor: 0n, consumptionIds: [], splits: [],
      };

      existing.lotId = existing.lotId ?? item.lotId ?? null;
      existing.totalCostMinor += BigInt(item.totalCostMinor ?? '0');

      if (item.consumptionIds) {
        existing.consumptionIds = [...(existing.consumptionIds ?? []), ...item.consumptionIds];
      }

      for (const sp of item.splits) {
        existing.splits.push({
          layerId: sp.layerId,
          lotId: sp.lotId,
          qtyConsumed: sp.qtyConsumed,
          unitTotalCostMinor: BigInt(sp.unitTotalCostMinor),
          totalCostMinor: BigInt(sp.totalCostMinor),
        });
      }

      byOrderLine.set(targetLine.id, existing);
    }
  }

  return byOrderLine;
}

export async function convertSalesOrderToInvoice(
  db: TezAccountDb,
  params: {
    organizationId: string;
    orderId: string;
    invoiceDate: string;
    dueDate?: string;
    actorId?: string;
    idempotencyKey?: string;
  }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const { result } = await runIdempotentTx(tx, {
      organizationId: params.organizationId,
      scope: 'POST:/api/sales/orders/invoice',
      idempotencyKey: params.idempotencyKey,
      requestPayload: { orderId: params.orderId, invoiceDate: params.invoiceDate, dueDate: params.dueDate },
      statusCode: 201,
      execute: async () => {
        const [order] = await tx.select().from(salesOrders)
          .where(and(eq(salesOrders.id, params.orderId), eq(salesOrders.organizationId, params.organizationId))).for('update');

        if (!order || order.docType !== 'SO') {
          throw new NotFoundError('Sales order not found');
        }

        await assertBaseCurrencySalesDocTx(tx, params.organizationId, order.currencyCode);

        const [lines, openGdns] = await Promise.all([
          tx.select().from(salesOrderLines)
            .where(and(eq(salesOrderLines.orderId, order.id), eq(salesOrderLines.organizationId, params.organizationId)))
            .orderBy(asc(salesOrderLines.lineNo)).for('update'),
          tx.select().from(fulfillmentNotes)
            .where(and(
              eq(fulfillmentNotes.sourceOrderId, order.id),
              eq(fulfillmentNotes.organizationId, params.organizationId),
              eq(fulfillmentNotes.docType, 'GDN'),
              eq(fulfillmentNotes.status, 'dispatched'),
              isNull(fulfillmentNotes.linkedInvoiceId)
            )),
        ]);

        const next = advanceSalesOrder(order.status, 'INVOICE', lines);

        if ((order.status === 'dispatched') !== (openGdns.length > 0)) {
          throw new StateConflictError('Sales Order and dispatch records disagree', 'ORDER_DISPATCH_CONFLICT');
        }

        const auditEntityType = order.sourceQuoteId ? 'sales_quotation' : 'sales_order';
        const [orderAudit] = await tx
          .select({ actorId: auditLogs.actorId, diffJson: auditLogs.diffJson })
          .from(auditLogs)
          .where(and(
            eq(auditLogs.organizationId, params.organizationId),
            eq(auditLogs.entityType, auditEntityType),
            eq(auditLogs.entityId, order.sourceQuoteId ?? order.id),
            inArray(auditLogs.eventType, ['create', 'post'])
          ))
          .orderBy(asc(auditLogs.createdAt))
          .limit(1);
        const creatorPolicy = await loadActorInvoicePolicyTx(tx, params.organizationId, orderAudit?.actorId ?? undefined);
        const diffValidated = (orderAudit?.diffJson as Record<string, unknown> | null)?.priceValidated === true;
        const orderPriceApproved = Boolean(
          diffValidated || (creatorPolicy && (creatorPolicy.isOrgAdmin || (!creatorPolicy.fixedSaleRate && !creatorPolicy.fixedDiscount)))
        );
        const preConsumedByOrderLine = buildPreConsumedByLine(lines, openGdns);

        if (openGdns.length && preConsumedByOrderLine.size !== lines.length) {
          throw new StateConflictError('Dispatch does not cover every Sales Order line', 'ORDER_DISPATCH_CONFLICT');
        }

        const { invoice: inv, insertedLines, preparedLines } = await createCombinedInvoiceInTx(tx, {
          organizationId: params.organizationId,
          branchId: order.branchId ?? undefined,
          warehouseId: openGdns[0]?.warehouseId ?? undefined,
          customerId: order.customerId,
          salespersonId: order.salespersonId ?? undefined,
          invoiceDate: params.invoiceDate,
          dueDate: params.dueDate ?? order.dueDate ?? params.invoiceDate,
          reference: order.reference || order.docNumber,
          notes: order.notes ?? undefined,
          actorId: params.actorId,
          skipZeroCreditLimitBlock: openGdns.length > 0,
          skipPriceDiscountGuard: orderPriceApproved,
          lines: lines.map((l) => ({
            productId: l.productId,
            businessUnitId: l.businessUnitId,
            qty: Number(l.qtyOrdered),
            unitPriceMinor: l.unitPriceMinor.toString(),
            discountPct: l.discountBps / 100,
            taxRatePct: l.taxBps / 100,
            preConsumed: preConsumedByOrderLine.get(l.id),
          })),
        });

        if (openGdns.length > 0) {
          for (let i = 0; i < lines.length; i++) {
            const pre = preConsumedByOrderLine.get(lines[i]?.id ?? '');
            const invLine = insertedLines[i];
            const prepLine = preparedLines[i];
            const cIds = pre?.consumptionIds ?? [];

            if (invLine && cIds.length > 0) {
              for (let sIdx = 0; sIdx < cIds.length; sIdx++) {
                const cid = cIds[sIdx];
                const snap = prepLine?.splitWarranties[sIdx];

                if (!cid) {
                  continue;
                }

                await tx.update(costLayerConsumptions)
                  .set({
                    invoiceLineId: invLine.id,
                    journalEntryId: inv.journalEntryId,
                    allocationSeq: sIdx,
                    warrantySnapshotCaptured: Boolean(snap),
                    claimExpiresAt: snap ? snap.claimExpiresAt : invLine.claimExpiresAt,
                    lotSupplierWarrantyUntil: snap ? snap.lotSupplierWarrantyUntil : invLine.lotSupplierWarrantyUntil,
                  })
                  .where(and(eq(costLayerConsumptions.organizationId, params.organizationId), eq(costLayerConsumptions.id, cid)));
              }
            }
          }
        }

        await tx.update(salesInvoices).set({ sourceOrderId: order.id }).where(eq(salesInvoices.id, inv.id));

        for (const line of lines) {
          await tx.update(salesOrderLines).set({ qtyInvoiced: line.qtyOrdered, qtyDispatched: line.qtyOrdered })
            .where(eq(salesOrderLines.id, line.id));
        }

        await recordSalesOrderProgressTx(tx, order, next);

        if (openGdns.length > 0) {
          await tx.update(fulfillmentNotes).set({ status: 'invoiced', linkedInvoiceId: inv.id })
            .where(and(eq(fulfillmentNotes.organizationId, params.organizationId), inArray(fulfillmentNotes.id, openGdns.map((g) => g.id))));
        }

        return { invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, orderNumber: order.docNumber };
      },
    });

    return result;
  });
}
