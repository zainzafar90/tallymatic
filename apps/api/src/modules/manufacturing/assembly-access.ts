import type { TezAccountTx } from '@tezaccount/db';
import type { RunAssemblyJobInput } from '@tezaccount/shared';
import { DomainError, ForbiddenError } from '../../infra/errors.js';
import { assertPermissionOrRole, todayIsoDate } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';

export type AssemblyActor = CostActorContext & { actorId: string };

export async function assemblyCostAccessTx(
  tx: TezAccountTx,
  organizationId: string,
  actor: AssemblyActor,
  payload: RunAssemblyJobInput
) {
  if (payload.jobDate > todayIsoDate()) {
    throw new DomainError('Completion date cannot be in the future', 400, 'INVALID_JOB_DATE');
  }

  const { actorId, actorRole, permissions, hideCostAndMargin, isOrgAdmin } = actor;
  const hidden = await isCostHiddenForActorTx(tx, organizationId, actorId, actorRole, permissions, hideCostAndMargin);

  if (payload.laborCostMajorOverride !== undefined || payload.overheadCostMajorOverride !== undefined) {
    assertPermissionOrRole(permissions, isOrgAdmin, actorRole, 'boms', 'add', 'owner', 'manager');

    if (hidden) {
      throw new ForbiddenError('Cost visibility is required to override Assembly costs');
    }
  }

  return hidden;
}
