import type { JournalStatus } from '@tezaccount/shared';
import type { StateMachineDef } from './machine.js';

export type JournalEvent =
  | 'SUBMIT_FOR_APPROVAL'
  | 'RETURN_TO_DRAFT'
  | 'APPROVE_AND_POST'
  | 'POST_DIRECT'
  | 'REVERSE';

export type JournalEffect = 'POST_IMMUTABLE_LEDGER' | 'CREATE_REVERSAL_ENTRY' | 'RECORD_AUDIT';

export interface JournalGuardContext {
  readonly isBalanced: boolean;
  readonly lockDatePassed: boolean;
  readonly hasReversalEntryId?: boolean;
}

const requirePostable = (ctx: JournalGuardContext): boolean | string => {
  if (!ctx.isBalanced) {
return 'journal debits and credits must balance exactly';
}

  if (!ctx.lockDatePassed) {
return 'entry date violates lock date';
}

  return true;
};

export const journalMachine: StateMachineDef<
  JournalStatus,
  JournalEvent,
  JournalGuardContext,
  JournalEffect
> = {
  name: 'JournalEntry',
  initial: 'draft',
  states: ['draft', 'pending_approval', 'posted', 'reversed'],
  events: ['SUBMIT_FOR_APPROVAL', 'RETURN_TO_DRAFT', 'APPROVE_AND_POST', 'POST_DIRECT', 'REVERSE'],
  terminalStates: ['reversed'],
  transitions: {
    draft: {
      SUBMIT_FOR_APPROVAL: {
        to: 'pending_approval',
        guard: requirePostable,
        effects: ['RECORD_AUDIT'],
      },
      POST_DIRECT: {
        to: 'posted',
        guard: requirePostable,
        effects: ['POST_IMMUTABLE_LEDGER', 'RECORD_AUDIT'],
      },
    },
    pending_approval: {
      RETURN_TO_DRAFT: {
        to: 'draft',
        effects: ['RECORD_AUDIT'],
      },
      APPROVE_AND_POST: {
        to: 'posted',
        guard: requirePostable,
        effects: ['POST_IMMUTABLE_LEDGER', 'RECORD_AUDIT'],
      },
    },
    posted: {
      REVERSE: {
        to: 'reversed',
        guard: (ctx) => {
          if (!ctx.lockDatePassed) {
return 'reversal date violates lock date';
}

          if (!ctx.hasReversalEntryId) {
return 'reversal entry id is required';
}

          return true;
        },
        effects: ['CREATE_REVERSAL_ENTRY', 'RECORD_AUDIT'],
      },
    },
  },
};
