import { and, eq } from 'drizzle-orm';
import { orgMemberPolicies, type TallymaticTx } from '@tallymatic/db';
import type { ActorRole } from '../../infra/tenant-context.js';

export interface CostActorContext {
  actorId?: string;
  actorRole: ActorRole;
  isOrgAdmin?: boolean;
  hideCostAndMargin?: boolean;
  permissions?: Record<string, string[]>;
}

export function canActorViewBankDetails(actor?: CostActorContext): boolean {
  if (!actor || actor.isOrgAdmin === true) {
    return true;
  }

  if (actor.permissions !== undefined) {
    return Boolean(actor.permissions.bank_accounts?.includes('view'));
  }

  return actor.actorRole === 'owner' || actor.actorRole === 'manager';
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

export async function canActorViewCostInsightTx(
  tx: TallymaticTx,
  organizationId: string,
  actor?: CostActorContext
): Promise<boolean> {
  if (!actor) {
    return false;
  }

  if (actor.hideCostAndMargin) {
    return false;
  }

  let policy: { hideCostAndMargin: boolean; showLastPurchasePrice: boolean; isOrgAdmin: boolean } | undefined;

  if (actor.actorId) {
    [policy] = await tx
      .select({
        hideCostAndMargin: orgMemberPolicies.hideCostAndMargin,
        showLastPurchasePrice: orgMemberPolicies.showLastPurchasePrice,
        isOrgAdmin: orgMemberPolicies.isOrgAdmin,
      })
      .from(orgMemberPolicies)
      .where(and(eq(orgMemberPolicies.organizationId, organizationId), eq(orgMemberPolicies.userId, actor.actorId)))
      .limit(1);
  }

  if (policy?.hideCostAndMargin) {
    return false;
  }

  if (actor.isOrgAdmin || policy?.isOrgAdmin || actor.actorRole === 'owner') {
    return true;
  }

  return Boolean(actor.permissions?.cost_visibility?.includes('view') || policy?.showLastPurchasePrice);
}
