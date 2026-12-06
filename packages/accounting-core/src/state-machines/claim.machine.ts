import type { ClaimStatus } from '@tallymatic/shared';
import type { StateMachineDef } from './machine.js';

export type ClaimEvent = 'INSPECT' | 'APPROVE' | 'REJECT' | 'SETTLE_RMA';

export type ClaimEffect =
  | 'MOVE_TO_QUARANTINE_STOCK'
  | 'CLEAR_QUARANTINE_STOCK'
  | 'POST_RMA_JOURNAL'
  | 'RECORD_AUDIT';

export interface ClaimGuardContext {
  readonly warrantyEligible?: boolean;
  readonly managerOverride?: boolean;
  readonly hasRmaOutcome?: boolean;
}

const requireWarrantyAuthority = (ctx: ClaimGuardContext): boolean | string =>
  ctx.warrantyEligible || ctx.managerOverride
    ? true
    : 'warranty expired; manager override required';

export const claimMachine: StateMachineDef<ClaimStatus, ClaimEvent, ClaimGuardContext, ClaimEffect> = {
  name: 'WarrantyClaimRma',
  initial: 'logged',
  states: ['logged', 'inspected', 'approved', 'rejected', 'settled'],
  events: ['INSPECT', 'APPROVE', 'REJECT', 'SETTLE_RMA'],
  terminalStates: ['rejected', 'settled'],
  transitions: {
    logged: {
      INSPECT: { to: 'inspected', effects: ['RECORD_AUDIT'] },
      APPROVE: {
        to: 'approved',
        guard: requireWarrantyAuthority,
        effects: ['MOVE_TO_QUARANTINE_STOCK', 'RECORD_AUDIT'],
      },
      SETTLE_RMA: {
        to: 'settled',
        guard: (ctx) => {
          const auth = requireWarrantyAuthority(ctx);

          if (auth !== true) {
return auth;
}

          return ctx.hasRmaOutcome ? true : 'settlement outcome required';
        },
        effects: ['POST_RMA_JOURNAL', 'RECORD_AUDIT'],
      },
    },
    inspected: {
      APPROVE: {
        to: 'approved',
        guard: requireWarrantyAuthority,
        effects: ['MOVE_TO_QUARANTINE_STOCK', 'RECORD_AUDIT'],
      },
      REJECT: { to: 'rejected', effects: ['RECORD_AUDIT'] },
    },
    approved: {
      SETTLE_RMA: {
        to: 'settled',
        guard: (ctx) => (ctx.hasRmaOutcome ? true : 'RMA resolution outcome is required'),
        effects: ['CLEAR_QUARANTINE_STOCK', 'POST_RMA_JOURNAL', 'RECORD_AUDIT'],
      },
    },
  },
};
