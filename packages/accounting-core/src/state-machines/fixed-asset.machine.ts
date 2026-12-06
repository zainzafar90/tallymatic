import type { StateMachineDef } from './machine.js';

export type FixedAssetStatus = 'active' | 'fully_depreciated' | 'disposed';

export type FixedAssetEvent = 'DEPRECIATE' | 'FINISH_DEPRECIATION' | 'DISPOSE';

export type FixedAssetEffect = 'POST_DEPRECIATION' | 'POST_DISPOSAL';

export interface FixedAssetGuardContext {
  readonly remainingDepreciableMinor?: bigint;
}

export const fixedAssetMachine: StateMachineDef<
  FixedAssetStatus,
  FixedAssetEvent,
  FixedAssetGuardContext,
  FixedAssetEffect
> = {
  name: 'FixedAsset',
  initial: 'active',
  states: ['active', 'fully_depreciated', 'disposed'],
  events: ['DEPRECIATE', 'FINISH_DEPRECIATION', 'DISPOSE'],
  terminalStates: ['disposed'],
  transitions: {
    active: {
      DEPRECIATE: {
        to: 'active',
        guard: (ctx) =>
          (ctx.remainingDepreciableMinor ?? 0n) > 0n ? true : 'No depreciable balance remaining',
        effects: ['POST_DEPRECIATION'],
      },
      FINISH_DEPRECIATION: { to: 'fully_depreciated', effects: ['POST_DEPRECIATION'] },
      DISPOSE: { to: 'disposed', effects: ['POST_DISPOSAL'] },
    },
    fully_depreciated: {
      DISPOSE: { to: 'disposed', effects: ['POST_DISPOSAL'] },
    },
  },
};
