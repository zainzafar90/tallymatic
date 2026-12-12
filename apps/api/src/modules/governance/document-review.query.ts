import { and, asc, eq, sql } from 'drizzle-orm';
import {
  approvalRequests, customers, products, purchaseOrderLines as pl, purchaseOrders as po,
  salesOrderLines as sl, salesOrders as so, suppliers, withTenantTx, type TezAccountDb, type TezAccountTx,
} from '@tezaccount/db';
import { reviewScopes, type ReviewTarget } from '@tezaccount/shared';
import { ForbiddenError, NotFoundError } from '../../infra/errors.js';
import type { AuthenticatedContext } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { quotationResponse, reviewPredicate } from './document-review.js';

export async function assertReviewAccessTx(
  tx: TezAccountTx, actor: AuthenticatedContext, type: ReviewTarget['type'], write = false
) {
  const { actorId, actorRole, isOrgAdmin, permissions, organizationId, hideCostAndMargin } = actor;
  const rights = permissions?.[reviewScopes[type]] ?? [];
  const admin = isOrgAdmin || actorRole === 'owner';
  const canDecide = admin || rights.includes('approve');

  if (!actorId || (!admin && !rights.includes('view')) || (write && !canDecide)) {
    throw new ForbiddenError('Document review is restricted');
  }

  if (type === 'PO' && await isCostHiddenForActorTx(tx, organizationId, actorId, actorRole, permissions, hideCostAndMargin)) {
    throw new ForbiddenError('Purchase Order reviews require cost visibility');
  }

  return canDecide;
}

export function documentReview(db: TezAccountDb, actor: AuthenticatedContext, target: ReviewTarget) {
  const { organizationId, actorId } = actor;
  const { type, id } = target;
  const purchase = type === 'PO';
  const header = purchase ? po : so;
  const party = purchase ? suppliers : customers;
  const lines = purchase ? pl : sl;

  return withTenantTx(db, organizationId, async tx => {
    const canDecide = await assertReviewAccessTx(tx, actor, type);
    const [request] = await tx.select().from(approvalRequests).where(reviewPredicate(organizationId, target));
    const [doc] = await tx.select({
      response: type === 'SQ' ? quotationResponse(organizationId, id) : sql<null>`NULL`,
      number: purchase ? po.poNumber : so.docNumber, date: purchase ? po.orderDate : so.docDate,
      party: party.businessName, currency: header.currencyCode, status: header.status, total: header.totalMinor,
    }).from(header).innerJoin(party, and(
      eq(party.organizationId, organizationId), eq(party.id, purchase ? po.supplierId : so.customerId)
    )).where(and(eq(header.organizationId, organizationId), eq(header.id, id), purchase ? undefined : eq(so.docType, type)));

    if (!request || !doc) {
      throw new NotFoundError('Document review not found');
    }

    const items = await tx.select({
      product: products.name, code: products.code, quantity: purchase ? pl.qtyOrderedBase : sl.qtyOrdered,
      amount: purchase ? sql`round(${pl.qtyOrderedBase} * ${pl.unitCostMinor})`.mapWith(BigInt) : sl.lineTotalMinor,
    }).from(lines).innerJoin(products, and(
      eq(products.organizationId, organizationId), eq(products.id, lines.productId)
    )).where(and(
      eq(lines.organizationId, organizationId), eq(purchase ? pl.purchaseOrderId : sl.orderId, id)
    )).orderBy(asc(purchase ? pl.id : sl.lineNo));

    return {
      number: doc.number, date: doc.date, party: doc.party, totalMinor: doc.total.toString(), currency: doc.currency,
      canDecide: canDecide && request.status === 'pending' && request.requestedBy !== actorId,
      canAccept: canDecide && type === 'SQ' && doc.status === 'awaiting_acceptance',
      status: doc.status, reason: request.notes ?? doc.response,
      items: items.map(l => ({ product: l.product, code: l.code, quantity: l.quantity, amountMinor: l.amount.toString() })),
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
