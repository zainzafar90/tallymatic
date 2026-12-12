import type { StateMachineDef } from './machine.js';

export type GoodsReceiptStatus = 'received' | 'voided';

export interface GoodsReceiptFacts {
  hasUnbilled: boolean;
  hasBills: boolean;
  stockIntact: boolean;
}

export const goodsReceiptMachine: StateMachineDef<GoodsReceiptStatus, 'BILL' | 'VOID', GoodsReceiptFacts> = {
  name: 'GoodsReceipt',
  initial: 'received',
  states: ['received', 'voided'],
  events: ['BILL', 'VOID'],
  terminalStates: ['voided'],
  transitions: {
    received: {
      BILL: {
        to: 'received',
        guard: (ctx) => ctx.hasUnbilled || 'No received quantity remains to bill',
        effects: ['CLEAR_ACCRUAL'],
      },
      VOID: {
        to: 'voided',
        guard: (ctx) => {
          if (ctx.hasBills) {
            return 'Void the linked Supplier Bills first';
          }

          return ctx.stockIntact || 'Stock has been consumed, transferred or adjusted';
        },
        effects: ['REVERSE_STOCK', 'REVERSE_ACCRUAL'],
      },
    },
  },
};
