import { assertEntryDateUnlocked } from '@tallymatic/accounting-core';
import type { TallymaticTx } from '@tallymatic/db';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { resolveActorLockPolicyTx } from './journal-writer.js';

export async function assertDateNotLockedTx(
  tx: TallymaticTx,
  organizationId: string,
  actorId: string | undefined,
  docDate: string
): Promise<void> {
  const policy = await resolveActorLockPolicyTx(tx, organizationId, actorId);

  if (policy) {
    assertEntryDateUnlocked(docDate, policy, todayIsoDate());
  }
}
