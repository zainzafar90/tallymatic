import type { StateMachineDef } from './machine.js';

/* Cancelled quotations remain historical and read-only. */
export type QuotationDocStatus =
  | 'in_progress'
  | 'ordered'
  | 'invoiced'
  | 'rejected';

export type QuotationDocEvent =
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
  states: ['in_progress', 'ordered', 'invoiced', 'rejected'],
  events: ['EDIT', 'CONVERT', 'APPROVE', 'REJECT', 'INVOICE_VOIDED', 'REOPEN'],
  terminalStates: ['ordered'],
  transitions: {
    in_progress: {
      EDIT: { to: 'in_progress', guard: hasLines },
      CONVERT: { to: 'ordered', guard: hasLines },
      APPROVE: { to: 'invoiced', guard: hasLines },
      REJECT: { to: 'rejected' },
    },
    invoiced: {
      INVOICE_VOIDED: { to: 'in_progress' },
    },
    rejected: {
      REOPEN: { to: 'in_progress' },
    },
  },
};
