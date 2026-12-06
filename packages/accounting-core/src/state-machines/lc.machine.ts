import type { StateMachineDef } from './machine.js';

export type LcStatus = 'open' | 'margin_funded' | 'utilized' | 'settled' | 'cancelled';

export type LcEvent = 'FUND_MARGIN' | 'UTILIZE' | 'SETTLE' | 'CANCEL';

export type LcEffect = 'POST_MARGIN_LEDGER' | 'POST_LC_LIABILITY' | 'POST_SETTLEMENT' | 'REFUND_MARGIN';

export interface LcGuardContext {
  readonly hasSettlementJournal?: boolean;
}

export const lcMachine: StateMachineDef<LcStatus, LcEvent, LcGuardContext, LcEffect> = {
  name: 'LetterOfCredit',
  initial: 'open',
  states: ['open', 'margin_funded', 'utilized', 'settled', 'cancelled'],
  events: ['FUND_MARGIN', 'UTILIZE', 'SETTLE', 'CANCEL'],
  terminalStates: ['settled', 'cancelled'],
  transitions: {
    open: {
      FUND_MARGIN: { to: 'margin_funded', effects: ['POST_MARGIN_LEDGER'] },
      UTILIZE: { to: 'utilized', effects: ['POST_LC_LIABILITY'] },
      SETTLE: {
        to: 'settled',
        guard: (ctx) => (ctx.hasSettlementJournal ? true : 'Settlement journal is required'),
        effects: ['POST_SETTLEMENT'],
      },
      CANCEL: { to: 'cancelled', effects: ['REFUND_MARGIN'] },
    },
    margin_funded: {
      UTILIZE: { to: 'utilized', effects: ['POST_LC_LIABILITY'] },
      SETTLE: {
        to: 'settled',
        guard: (ctx) => (ctx.hasSettlementJournal ? true : 'Settlement journal is required'),
        effects: ['POST_SETTLEMENT'],
      },
      CANCEL: { to: 'cancelled', effects: ['REFUND_MARGIN'] },
    },
    utilized: {
      SETTLE: {
        to: 'settled',
        guard: (ctx) => (ctx.hasSettlementJournal ? true : 'Settlement journal is required'),
        effects: ['POST_SETTLEMENT'],
      },
    },
  },
};
