import { and, eq } from 'drizzle-orm';
import { orgMemberPolicies, type TallymaticTx } from '@tallymatic/db';
import type { ActorRole } from '../../infra/tenant-context.js';

export interface CostActorContext {
  actorId?: string;
  actorRole: ActorRole;
  hideCostAndMargin?: boolean;
  permissions?: Record<string, string[]>;
}

export async function isCostHiddenForActorTx(
  tx: TallymaticTx,
  organizationId: string,
  actorId: string | undefined,
  actorRole: ActorRole,
  actorPermissions?: Record<string, string[]>,
  hideCostFlag?: boolean
): Promise<boolean> {
  if (hideCostFlag) {
    return true;
  }

  if (actorId) {
    const [policy] = await tx
      .select({ hideCostAndMargin: orgMemberPolicies.hideCostAndMargin })
      .from(orgMemberPolicies)
      .where(and(eq(orgMemberPolicies.organizationId, organizationId), eq(orgMemberPolicies.userId, actorId)))
      .limit(1);

    if (policy?.hideCostAndMargin) {
      return true;
    }
  }

  if (actorRole === 'owner') {
    return false;
  }

  if (actorPermissions !== undefined) {
    return !(actorPermissions.cost_visibility ?? []).includes('view');
  }

  return actorRole === 'viewer' || actorRole === 'clerk';
}
