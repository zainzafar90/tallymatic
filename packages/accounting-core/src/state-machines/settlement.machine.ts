import { InvalidTransitionError, transition, type StateMachineDef } from './machine.js';

export type SettlementDocStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'partially_paid'
  | 'paid'
  | 'voided';

export type SettlementDocEvent =
  | 'SUBMIT'
  | 'APPROVE'
  | 'REJECT_TO_DRAFT'
  | 'APPLY_PARTIAL'
  | 'SETTLE_FULL'
  | 'POST_PAYMENT_CLAIM'
  | 'REOPEN_VIA_REVERSAL'
  | 'VOID';

export type SettlementDocEffect = 'POST_DOC_LEDGER' | 'UPDATE_SLICES' | 'RECORD_AUDIT';

export interface SettlementGuardContext {
  readonly balanceDueMinor: bigint;
  readonly paidMinor: bigint;
  readonly creditedMinor: bigint;
}

export const settlementMachine: StateMachineDef<
  SettlementDocStatus,
  SettlementDocEvent,
  SettlementGuardContext,
  SettlementDocEffect
> = {
  name: 'SettlementDocument',
  initial: 'draft',
  states: ['draft', 'pending_approval', 'approved', 'partially_paid', 'paid', 'voided'],
  events: [
    'SUBMIT',
    'APPROVE',
    'REJECT_TO_DRAFT',
    'APPLY_PARTIAL',
    'SETTLE_FULL',
    'POST_PAYMENT_CLAIM',
    'REOPEN_VIA_REVERSAL',
    'VOID',
  ],
  terminalStates: ['voided'],
  transitions: {
    draft: {
      SUBMIT: { to: 'pending_approval', effects: ['RECORD_AUDIT'] },
      APPROVE: { to: 'approved', effects: ['POST_DOC_LEDGER', 'RECORD_AUDIT'] },
      VOID: { to: 'voided', effects: ['RECORD_AUDIT'] },
    },
    pending_approval: {
      APPROVE: { to: 'approved', effects: ['POST_DOC_LEDGER', 'RECORD_AUDIT'] },
      REJECT_TO_DRAFT: { to: 'draft', effects: ['RECORD_AUDIT'] },
      VOID: { to: 'voided', effects: ['RECORD_AUDIT'] },
    },
    approved: {
      APPLY_PARTIAL: {
        to: 'partially_paid',
        guard: (ctx) => {
          if (ctx.balanceDueMinor > 0n && (ctx.paidMinor > 0n || ctx.creditedMinor > 0n)) {
            return true;
          }

          return 'partial settlement requires positive remaining balance and non-zero paid/credit';
        },
        effects: ['UPDATE_SLICES', 'RECORD_AUDIT'],
      },
      SETTLE_FULL: {
        to: 'paid',
        guard: (ctx) => {
          if (ctx.balanceDueMinor === 0n) {
            return true;
          }

          return 'full settlement requires zero balance due';
        },
        effects: ['UPDATE_SLICES', 'RECORD_AUDIT'],
      },
      VOID: {
        to: 'voided',
        guard: (ctx) => {
          if (ctx.paidMinor === 0n && ctx.creditedMinor === 0n) {
            return true;
          }

          return 'cannot void document with existing payments or credits';
        },
        effects: ['RECORD_AUDIT'],
      },
    },
    partially_paid: {
      APPLY_PARTIAL: {
        to: 'partially_paid',
        guard: (ctx) => {
          if (ctx.balanceDueMinor > 0n) {
            return true;
          }

          return 'balance due must remain positive';
        },
        effects: ['UPDATE_SLICES', 'RECORD_AUDIT'],
      },
      SETTLE_FULL: {
        to: 'paid',
        guard: (ctx) => {
          if (ctx.balanceDueMinor === 0n) {
            return true;
          }

          return 'full settlement requires zero balance due';
        },
        effects: ['UPDATE_SLICES', 'RECORD_AUDIT'],
      },
      REOPEN_VIA_REVERSAL: {
        to: 'approved',
        guard: (ctx) => {
          if (ctx.paidMinor === 0n && ctx.creditedMinor === 0n) {
            return true;
          }

          return 'reopening to approved requires zero paid and credited amounts';
        },
        effects: ['UPDATE_SLICES', 'RECORD_AUDIT'],
      },
    },
    paid: {
      POST_PAYMENT_CLAIM: {
        to: 'paid',
        guard: (ctx) => {
          if (ctx.balanceDueMinor === 0n && ctx.creditedMinor > 0n) {
            return true;
          }

          return 'post-payment claim requires zero balance due and positive credit';
        },
        effects: ['UPDATE_SLICES', 'RECORD_AUDIT'],
      },
      REOPEN_VIA_REVERSAL: {
        to: 'partially_paid',
        guard: (ctx) => {
          if (ctx.balanceDueMinor > 0n) {
            return true;
          }

          return 'reopening paid document requires positive balance';
        },
        effects: ['UPDATE_SLICES', 'RECORD_AUDIT'],
      },
    },
  },
};

export function transitionInvoiceSettlement(
  currentStatus: string,
  nextTotals: SettlementGuardContext,
  options?: { isClaimCredit?: boolean }
): SettlementDocStatus {
  if (nextTotals.balanceDueMinor < 0n || nextTotals.paidMinor < 0n || nextTotals.creditedMinor < 0n) {
    throw new InvalidTransitionError(
      settlementMachine.name,
      currentStatus,
      'APPLY_PARTIAL',
      'negative settlement totals are forbidden'
    );
  }

  if (currentStatus === 'paid' && options?.isClaimCredit && nextTotals.balanceDueMinor === 0n) {
    return transition(settlementMachine, 'paid', 'POST_PAYMENT_CLAIM', nextTotals).to;
  }

  const event: SettlementDocEvent = nextTotals.balanceDueMinor === 0n ? 'SETTLE_FULL' : 'APPLY_PARTIAL';

  return transition(settlementMachine, currentStatus as SettlementDocStatus, event, nextTotals).to;
}
