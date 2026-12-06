import type { PdcStatus } from '@tallymatic/shared';
import type { StateMachineDef } from './machine.js';

export type PdcEvent = 'PRESENT' | 'CLEAR' | 'BOUNCE' | 'STOP' | 'VOID';

export type PdcEffect = 'POST_SETTLEMENT_LEDGER' | 'NOTIFY_BOUNCE' | 'RECORD_AUDIT';

export interface PdcGuardContext {
  readonly clearedSettlementId?: string;
}

/**
 * Off-ledger Post-Dated Cheque (PDCR / PDCP) lifecycle.
 * Ledger receipt/payment posts EXCLUSIVELY on presented --(CLEAR)--> cleared.
 */
export const pdcMachine: StateMachineDef<PdcStatus, PdcEvent, PdcGuardContext, PdcEffect> = {
  name: 'PostDatedCheque',
  initial: 'received',
  states: ['received', 'presented', 'cleared', 'returned', 'void', 'stopped'],
  events: ['PRESENT', 'CLEAR', 'BOUNCE', 'STOP', 'VOID'],
  terminalStates: ['cleared', 'void', 'stopped'],
  transitions: {
    received: {
      PRESENT: { to: 'presented', effects: ['RECORD_AUDIT'] },
      VOID: { to: 'void', effects: ['RECORD_AUDIT'] },
      STOP: { to: 'stopped', effects: ['RECORD_AUDIT'] },
    },
    presented: {
      CLEAR: {
        to: 'cleared',
        guard: (ctx) =>
          ctx.clearedSettlementId ? true : 'clearedSettlementId is required before clearing PDC',
        effects: ['POST_SETTLEMENT_LEDGER', 'RECORD_AUDIT'],
      },
      BOUNCE: { to: 'returned', effects: ['NOTIFY_BOUNCE', 'RECORD_AUDIT'] },
      STOP: { to: 'stopped', effects: ['RECORD_AUDIT'] },
    },
    returned: {
      PRESENT: { to: 'presented', effects: ['RECORD_AUDIT'] },
      VOID: { to: 'void', effects: ['RECORD_AUDIT'] },
      STOP: { to: 'stopped', effects: ['RECORD_AUDIT'] },
    },
  },
};
