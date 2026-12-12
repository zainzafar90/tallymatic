import { z } from 'zod';

export const documentReviewTypes = {
  SO: 'sales_order_review',
  SQ: 'sales_quotation_review',
  PO: 'purchase_order_review',
} as const;

export const reviewScopes = { SO: 'sales_orders', SQ: 'sales_quotations', PO: 'purchase_orders' } as const;

export const reviewParams = z.object({ type: z.enum(['SO', 'SQ', 'PO']), id: z.string().uuid() });

const reason = z.string().trim().min(1).max(500);

export const reviewCommand = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve') }).strict(),
  z.object({ action: z.literal('reject'), reason }).strict(),
  z.object({ action: z.literal('decline'), reason }).strict(),
  z.object({ action: z.literal('accept'), reason }).strict(),
]);

export type ReviewTarget = z.infer<typeof reviewParams>;
export type ReviewCommand = z.infer<typeof reviewCommand>;

export function isDocumentReview(entityType: string) {
  return Object.values(documentReviewTypes).some(type => entityType === type);
}
