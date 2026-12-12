import { and, eq, sql, type SQLWrapper } from 'drizzle-orm';
import { approvalRequests, auditLogs, type TezAccountTx } from '@tezaccount/db';
import { documentReviewTypes, type ReviewTarget } from '@tezaccount/shared';
import { ForbiddenError } from '../../infra/errors.js';

export function reviewPredicate(organizationId: string, { id, type }: ReviewTarget) {
  return and(
    eq(approvalRequests.organizationId, organizationId),
    eq(approvalRequests.entityType, documentReviewTypes[type]),
    eq(approvalRequests.entityId, id)
  );
}

export async function requestDocumentReviewTx(
  tx: TezAccountTx, organizationId: string, actorId: string | undefined, target: ReviewTarget
) {
  if (!actorId) {
    throw new ForbiddenError('A document reviewer requires an identified requester');
  }

  const entity = { organizationId, entityType: documentReviewTypes[target.type], entityId: target.id };

  await tx.insert(approvalRequests).values({ ...entity, requestedBy: actorId });
  await tx.insert(auditLogs).values({ ...entity, actorId, eventType: 'request_approval', diffJson: { status: 'pending' } });
}

export async function isApprovedQuotationTx(tx: TezAccountTx, organizationId: string, id: string) {
  const [review] = await tx.select({ status: approvalRequests.status }).from(approvalRequests)
    .where(reviewPredicate(organizationId, { type: 'SQ', id }));

  return review?.status === 'approved';
}

export function quotationResponse(organizationId: string, id: SQLWrapper | string) {
  return sql<string | null>`(
    SELECT diff_json->>'reason' FROM audit_logs WHERE organization_id = ${organizationId} AND entity_id = ${id}
      AND entity_type = 'sales_quotation_review' AND event_type IN ('accept', 'decline')
  )`;
}
