import { and, eq, inArray } from 'drizzle-orm';
import { orderMachine, transition } from '@tezaccount/accounting-core';
import {
  auditLogs,
  products,
  purchaseOrderLines,
  purchaseOrders,
  suppliers,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import {
  minorStringToBigInt,
  mulQtyMinor,
  toMinor,
  type CreatePurchaseOrderInput,
} from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { resolveEffectiveExchangeRateTx } from '../fx/fx-context.helper.js';
import { requestDocumentReviewTx } from '../governance/document-review.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';

export interface CreatePurchaseOrderCommand extends CreatePurchaseOrderInput {
  organizationId: string;
  actorId?: string;
  idempotencyKey?: string;
}

export async function createPurchaseOrder(db: TezAccountDb, input: CreatePurchaseOrderCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/purchases/orders',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        await assertDateNotLockedTx(tx, organizationId, actorId, payload.orderDate);
        const defaults = await resolveTenantDefaultsTx(tx, organizationId);
        const [supplier] = await tx
          .select()
          .from(suppliers)
          .where(and(eq(suppliers.id, payload.supplierId), eq(suppliers.organizationId, organizationId)))
          .limit(1);

        if (!supplier) {
          throw new NotFoundError('Supplier not found');
        }

        const productIds = [...new Set(payload.lines.map((l) => l.productId))];
        const prodRows = await tx
          .select()
          .from(products)
          .where(and(eq(products.organizationId, organizationId), inArray(products.id, productIds)));
        const prodById = new Map(prodRows.map((p) => [p.id, p]));
        const fx = await resolveEffectiveExchangeRateTx(tx, {
          organizationId,
          currencyCode: payload.currencyCode,
          asOfDate: payload.orderDate,
          explicitRate: payload.exchangeRate,
        });

        let totalMinor = 0n;
        const resolvedLines = payload.lines.map((line, index) => {
          const product = prodById.get(line.productId);

          if (!product) {
            throw new NotFoundError(`Product ${line.productId} not found`);
          }

          let unitCostMinor = product.purchaseCostMinor;

          if (line.unitCostMinor !== undefined) {
            unitCostMinor = minorStringToBigInt(line.unitCostMinor);
          } else if (line.unitCostMajor !== undefined) {
            unitCostMinor = toMinor(line.unitCostMajor, fx.foreignDigits);
          } else if (fx.isForeign) {
            throw new DomainError(`Enter the ${fx.currencyCode} unit cost for ${product.name}`, 400, 'MISSING_FOREIGN_COST');
          }

          if (unitCostMinor <= 0n) {
            throw new DomainError(`Unit cost must be positive for ${product.name}`, 400, 'INVALID_UNIT_COST');
          }

          totalMinor += mulQtyMinor(line.qty, unitCostMinor);

          return { lineNo: index + 1, productId: product.id, qty: line.qty, unitCostMinor };
        });

        const initialStatus = transition(orderMachine, 'draft', payload.requestApproval ? 'SUBMIT' : 'APPROVE', {
          lines: resolvedLines.map((l) => ({
            lineNo: l.lineNo,
            qtyOrdered: l.qty,
            qtyReceived: 0,
            qtyBilled: 0,
          })),
        }).to;

        const poNumber = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'PO');
        const [po] = await tx
          .insert(purchaseOrders)
          .values({
            organizationId,
            branchId: defaults.branchId,
            poNumber,
            supplierId: supplier.id,
            orderDate: payload.orderDate,
            expectedDate: payload.expectedDate ?? null,
            currencyCode: fx.currencyCode,
            exchangeRate: fx.rateStr,
            shipmentRef: payload.shipmentRef?.trim() || null,
            totalMinor,
            status: initialStatus,
            notes: payload.notes ?? null,
          })
          .returning();

        if (!po) {
          throw new DomainError('Failed to create purchase order', 500, 'PO_INSERT_FAILED');
        }

        await tx.insert(purchaseOrderLines).values(
          resolvedLines.map((line) => ({
            organizationId,
            purchaseOrderId: po.id,
            productId: line.productId,
            qtyOrderedBase: line.qty.toFixed(4),
            qtyReceivedBase: '0',
            qtyBilledBase: '0',
            unitCostMinor: line.unitCostMinor,
          }))
        );

        if (payload.requestApproval) {
          await requestDocumentReviewTx(tx, organizationId, actorId, { type: 'PO', id: po.id });
        }

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'post',
          entityType: 'purchase_order',
          entityId: po.id,
          diffJson: { poNumber, totalMinor: totalMinor.toString(), status: initialStatus },
        });

        return { id: po.id, poNumber, status: initialStatus, totalMinor: totalMinor.toString() };
      },
    });

    return { purchaseOrder: result, replayed };
  });
}
