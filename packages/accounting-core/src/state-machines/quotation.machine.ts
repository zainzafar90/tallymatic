import type { StateMachineDef } from './machine.js';

/* Cancelled quotations remain historical and read-only. */
export type QuotationDocStatus =
  | 'pending_approval'
  | 'awaiting_acceptance'
  | 'review_rejected'
  | 'customer_declined'
  | 'accepted'
  | 'in_progress'
  | 'ordered'
  | 'invoiced'
  | 'rejected';

export type QuotationDocEvent =
  | 'SUBMIT'
  | 'AUTHORIZE'
  | 'DECLINE'
  | 'CUSTOMER_DECLINED'
  | 'ACCEPT'
  | 'ACCEPTED_INVOICE_VOIDED'
  | 'EDIT'
  | 'CONVERT'
  | 'APPROVE'
  | 'REJECT'
  | 'INVOICE_VOIDED'
  | 'REOPEN';

export interface QuotationGuardContext {
  readonly lineCount?: number;
}

function hasLines(ctx: QuotationGuardContext): true | string {
  if (ctx.lineCount !== undefined && ctx.lineCount <= 0) {
    return 'quotation must have at least one line';
  }

  return true;
}

export const quotationMachine: StateMachineDef<QuotationDocStatus, QuotationDocEvent, QuotationGuardContext, string> = {
  name: 'SalesQuotation',
  initial: 'in_progress',
  states: ['pending_approval', 'awaiting_acceptance', 'review_rejected', 'customer_declined', 'accepted', 'in_progress', 'ordered', 'invoiced', 'rejected'],
  events: ['SUBMIT', 'AUTHORIZE', 'DECLINE', 'ACCEPT', 'CUSTOMER_DECLINED', 'ACCEPTED_INVOICE_VOIDED', 'EDIT', 'CONVERT', 'APPROVE', 'REJECT', 'INVOICE_VOIDED', 'REOPEN'],
  terminalStates: ['ordered', 'review_rejected', 'customer_declined'],
  transitions: {
    pending_approval: {
      AUTHORIZE: { to: 'awaiting_acceptance', guard: hasLines },
      DECLINE: { to: 'review_rejected' },
    },
    awaiting_acceptance: {
      CUSTOMER_DECLINED: { to: 'customer_declined' },
      ACCEPT: { to: 'accepted', guard: hasLines },
    },
    accepted: {
      CONVERT: { to: 'ordered', guard: hasLines },
      APPROVE: { to: 'invoiced', guard: hasLines },
    },
    in_progress: {
      SUBMIT: { to: 'pending_approval', guard: hasLines },
      EDIT: { to: 'in_progress', guard: hasLines },
      CONVERT: { to: 'ordered', guard: hasLines },
      APPROVE: { to: 'invoiced', guard: hasLines },
      REJECT: { to: 'rejected' },
    },
    invoiced: {
      ACCEPTED_INVOICE_VOIDED: { to: 'accepted' },
      INVOICE_VOIDED: { to: 'in_progress' },
    },
    rejected: {
      REOPEN: { to: 'in_progress' },
    },
  },
};
