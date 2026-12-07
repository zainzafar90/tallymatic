import { and, eq } from 'drizzle-orm';
import { orgMemberPolicies, type TallymaticTx } from '@tallymatic/db';
import type { ActorRole } from '../../infra/tenant-context.js';

export async function isCostHiddenForActorTx(
  tx: TallymaticTx,
  organizationId: string,
  actorId: string | undefined,
  actorRole: ActorRole
): Promise<boolean> {
  if (actorRole === 'viewer' || actorRole === 'clerk') {
    return true;
  }

  if (!actorId) {
    return false;
  }

  const [policy] = await tx
    .select({ hideCostAndMargin: orgMemberPolicies.hideCostAndMargin })
    .from(orgMemberPolicies)
    .where(and(eq(orgMemberPolicies.organizationId, organizationId), eq(orgMemberPolicies.userId, actorId)))
    .limit(1);

  return Boolean(policy?.hideCostAndMargin);
}
