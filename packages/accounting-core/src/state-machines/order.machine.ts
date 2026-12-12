import type { StateMachineDef } from './machine.js';

export type OrderDocStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'partially_fulfilled'
  | 'fulfilled'
  | 'rejected'
  | 'voided';

export type OrderDocEvent =
  | 'SUBMIT'
  | 'APPROVE'
  | 'REJECT'
  | 'RECORD_PARTIAL'
  | 'COMPLETE'
  | 'VOID';

export interface ThreeWayOrderLine {
  readonly lineNo: number;
  readonly qtyOrdered: number;
  readonly qtyReceived: number;
  readonly qtyBilled: number;
}

export interface OrderGuardContext {
  readonly lines: readonly ThreeWayOrderLine[];
  readonly allowOverbilling?: boolean;
}

function validateThreeWayLines(ctx: OrderGuardContext): string | null {
  if (ctx.lines.length === 0) {
return 'order must have at least one line';
}

  for (const line of ctx.lines) {
    if (line.qtyOrdered <= 0 || line.qtyReceived < 0 || line.qtyBilled < 0) {
      return `line ${line.lineNo} has invalid negative or zero quantities`;
    }

    if (!ctx.allowOverbilling && line.qtyBilled > line.qtyOrdered) {
      return `line ${line.lineNo} overbilled (${line.qtyBilled} > ${line.qtyOrdered}) without explicit approval`;
    }
  }

  return null;
}

export function deriveThreeWayOrderStatus(ctx: OrderGuardContext): 'approved' | 'partially_fulfilled' | 'fulfilled' {
  const err = validateThreeWayLines(ctx);

  if (err) {
throw new Error(err);
}

  const allFulfilled = ctx.lines.every(
    (line) => line.qtyReceived >= line.qtyOrdered && line.qtyBilled === line.qtyReceived
  );

  if (allFulfilled) {
return 'fulfilled';
}

  const anyProgress = ctx.lines.some((line) => line.qtyReceived > 0 || line.qtyBilled > 0);

  return anyProgress ? 'partially_fulfilled' : 'approved';
}

export const orderMachine: StateMachineDef<OrderDocStatus, OrderDocEvent, OrderGuardContext, string> = {
  name: 'ThreeWayOrder',
  initial: 'draft',
  states: ['draft', 'pending_approval', 'approved', 'partially_fulfilled', 'fulfilled', 'rejected', 'voided'],
  events: ['SUBMIT', 'APPROVE', 'REJECT', 'RECORD_PARTIAL', 'COMPLETE', 'VOID'],
  terminalStates: ['fulfilled', 'rejected', 'voided'],
  transitions: {
    draft: {
      SUBMIT: { to: 'pending_approval', guard: (ctx) => validateThreeWayLines(ctx) ?? true },
      APPROVE: { to: 'approved', guard: (ctx) => validateThreeWayLines(ctx) ?? true },
      VOID: { to: 'voided' },
    },
    pending_approval: {
      APPROVE: { to: 'approved', guard: (ctx) => validateThreeWayLines(ctx) ?? true },
      REJECT: { to: 'rejected' },
    },
    approved: {
      RECORD_PARTIAL: {
        to: 'partially_fulfilled',
        guard: (ctx) => {
          const err = validateThreeWayLines(ctx);

          if (err) {
return err;
}

          return deriveThreeWayOrderStatus(ctx) === 'partially_fulfilled'
            ? true
            : 'order lines do not show partial 3-way progress';
        },
      },
      COMPLETE: {
        to: 'fulfilled',
        guard: (ctx) => {
          const err = validateThreeWayLines(ctx);

          if (err) {
return err;
}

          return deriveThreeWayOrderStatus(ctx) === 'fulfilled'
            ? true
            : 'all lines must be fully received and billed before closing order';
        },
      },
      VOID: {
        to: 'voided',
        guard: (ctx) =>
          ctx.lines.every((l) => l.qtyReceived === 0 && l.qtyBilled === 0)
            ? true
            : 'cannot void order after goods receipt or billing',
      },
    },
    partially_fulfilled: {
      RECORD_PARTIAL: {
        to: 'partially_fulfilled',
        guard: (ctx) => {
          const err = validateThreeWayLines(ctx);

          if (err) {
return err;
}

          return deriveThreeWayOrderStatus(ctx) === 'partially_fulfilled'
            ? true
            : 'order is already fully fulfilled; emit COMPLETE instead';
        },
      },
      COMPLETE: {
        to: 'fulfilled',
        guard: (ctx) => {
          const err = validateThreeWayLines(ctx);

          if (err) {
return err;
}

          return deriveThreeWayOrderStatus(ctx) === 'fulfilled'
            ? true
            : 'remaining ordered quantity still open';
        },
      },
    },
  },
};
