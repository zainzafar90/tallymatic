import { and, asc, eq } from 'drizzle-orm';
import {
  advanceSalesOrder, orderMachine, quotationMachine, transition, type OrderDocStatus, type QuotationDocStatus,
} from '@tezaccount/accounting-core';
import {
  approvalRequests, auditLogs, purchaseOrderLines, purchaseOrders, salesOrderLines, salesOrders,
  withTenantTx, type TezAccountDb, type TezAccountTx,
} from '@tezaccount/db';
import { documentReviewTypes, type ReviewCommand, type ReviewTarget } from '@tezaccount/shared';
import { ForbiddenError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import type { AuthenticatedContext } from '../../infra/tenant-context.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';
import { reviewPredicate } from './document-review.js';
import { assertReviewAccessTx } from './document-review.query.js';

async function decidePurchaseTx(
  tx: TezAccountTx, { organizationId, actorId }: AuthenticatedContext, id: string, action: ReviewCommand['action']
) {
  const match = and(eq(purchaseOrders.organizationId, organizationId), eq(purchaseOrders.id, id));
  const [order] = await tx.select().from(purchaseOrders).where(match).for('update');

  if (!order || action === 'accept') {
    throw new NotFoundError('Purchase Order review not found');
  }

  await assertDateNotLockedTx(tx, organizationId, actorId, order.orderDate);

  const lines = await tx.select().from(purchaseOrderLines).where(and(
    eq(purchaseOrderLines.organizationId, organizationId), eq(purchaseOrderLines.purchaseOrderId, id)
  )).orderBy(asc(purchaseOrderLines.id)).for('update');
  const event = action === 'approve' ? 'APPROVE' : 'REJECT';
  const status = transition(orderMachine, order.status as OrderDocStatus, event, {
    lines: lines.map((line, i) => ({
      lineNo: i + 1, qtyOrdered: Number(line.qtyOrderedBase),
      qtyReceived: Number(line.qtyReceivedBase), qtyBilled: Number(line.qtyBilledBase),
    })),
  }).to;
  const [updated] = await tx.update(purchaseOrders).set({ status })
    .where(and(match, eq(purchaseOrders.status, order.status))).returning({ status: purchaseOrders.status });

  return updated;
}

function quoteDecision(action: ReviewCommand['action']) {
  if (action === 'accept') {
    return 'ACCEPT';
  }

  if (action === 'decline') {
    return 'CUSTOMER_DECLINED';
  }

  return action === 'approve' ? 'AUTHORIZE' : 'DECLINE';
}

async function decideSalesTx(
  tx: TezAccountTx, { organizationId, actorId }: AuthenticatedContext, { type, id }: ReviewTarget, action: ReviewCommand['action']
) {
  const match = and(eq(salesOrders.organizationId, organizationId), eq(salesOrders.id, id), eq(salesOrders.docType, type));
  const [order] = await tx.select().from(salesOrders).where(match).for('update');

  if (!order) {
    throw new NotFoundError('Sales document not found');
  }

  await assertDateNotLockedTx(tx, organizationId, actorId, order.docDate);

  const lines = await tx.select().from(salesOrderLines).where(and(
    eq(salesOrderLines.organizationId, organizationId), eq(salesOrderLines.orderId, id)
  )).orderBy(asc(salesOrderLines.id)).for('update');
  const event = action === 'approve' ? 'APPROVE' : 'REJECT';
  const status = type === 'SO'
    ? advanceSalesOrder(order.status, event, lines)
    : transition(quotationMachine, order.status as QuotationDocStatus, quoteDecision(action), { lineCount: lines.length }).to;
  const [updated] = await tx.update(salesOrders).set({ status, updatedAt: new Date(), version: order.version + 1 })
    .where(and(match, eq(salesOrders.status, order.status), eq(salesOrders.version, order.version)))
    .returning({ status: salesOrders.status });

  return updated;
}

export function decideDocument(
  db: TezAccountDb, actor: AuthenticatedContext, target: ReviewTarget, command: ReviewCommand, idempotencyKey: string
) {
  const { organizationId, actorId } = actor;
  const { action } = command;
  const reason = 'reason' in command ? command.reason : null;

  return withTenantTx(db, organizationId, async tx => {
    await assertReviewAccessTx(tx, actor, target.type, true);

    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId, idempotencyKey, scope: 'POST:/api/document-reviews', statusCode: 200,
      requestPayload: { actorId, target, command },
      execute: async () => {
        const match = reviewPredicate(organizationId, target);
        const [request] = await tx.select().from(approvalRequests).where(match).for('update');

        if (!request) {
          throw new NotFoundError('Document review not found');
        }

        if (action === 'accept' || action === 'decline') {
          if (target.type !== 'SQ' || request.status !== 'approved') {
            throw new StateConflictError('An approved Quotation is required');
          }
        } else {
          if (request.requestedBy === actorId) {
            throw new ForbiddenError('Another reviewer must decide this request');
          }

          const [changed] = await tx.update(approvalRequests).set({
            status: action === 'approve' ? 'approved' : 'rejected', decidedBy: actorId, decidedAt: new Date(), notes: reason,
          }).where(and(match, eq(approvalRequests.status, 'pending'))).returning({ id: approvalRequests.id });

          if (!changed) {
            throw new StateConflictError('Review already decided');
          }
        }

        const updated = target.type === 'PO'
          ? await decidePurchaseTx(tx, actor, target.id, action)
          : await decideSalesTx(tx, actor, target, action);

        if (!updated) {
          throw new StateConflictError('Document changed while reviewing');
        }

        await tx.insert(auditLogs).values({
          organizationId, actorId, eventType: action, entityType: documentReviewTypes[target.type], entityId: target.id,
          diffJson: { status: updated.status, approvalId: request.id, reason },
        });

        return updated;
      },
    });

    return { ...result, replayed };
  });
}
