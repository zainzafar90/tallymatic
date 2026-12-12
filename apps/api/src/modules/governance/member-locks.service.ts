import { and, asc, eq, inArray } from 'drizzle-orm';
import { auditLogs, orgMemberPolicies, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { memberLockValues, type MemberLock, type SetMemberLocks } from '@tezaccount/shared';
import { ForbiddenError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import type { AuthenticatedContext } from '../../infra/tenant-context.js';

type StoredLock = Pick<typeof orgMemberPolicies.$inferSelect, 'id' | keyof MemberLock>;

function sameLock(row: StoredLock, next: Omit<StoredLock, 'id'>) {
  return row.lockMode === next.lockMode && row.fixedLockDate === next.fixedLockDate &&
    row.rollingUnlockDays === next.rollingUnlockDays;
}

export function requireCurrentLock(row: StoredLock, expected?: SetMemberLocks['members'][number]) {
  if (expected && (row.id !== expected.policyId.toLowerCase() || !sameLock(row, expected))) {
    throw new StateConflictError('Date lock changed. Reload the selected members.', 'STALE_DATE_LOCK');
  }
}

export function lockAudit(row: StoredLock, before?: StoredLock) {
  const { lockMode, fixedLockDate, rollingUnlockDays } = row;

  return {
    lockMode, fixedLockDate, rollingUnlockDays,
    lockChanged: before ? !sameLock(before, row) : lockMode !== 'none',
    previousLock: before && {
      lockMode: before.lockMode, fixedLockDate: before.fixedLockDate, rollingUnlockDays: before.rollingUnlockDays,
    },
  };
}

export function setMemberLocks(db: TezAccountDb, actor: AuthenticatedContext, input: SetMemberLocks) {
  if (!actor.isOrgAdmin) {
    throw new ForbiddenError('Organization admin privileges required');
  }

  const { organizationId, actorId } = actor;
  const requested = new Map(input.members.map(row => [row.policyId.toLowerCase(), row]));
  const next = memberLockValues(input.rule);

  return withTenantTx(db, organizationId, async tx => {
    const tenant = eq(orgMemberPolicies.organizationId, organizationId);
    const rows = await tx.select().from(orgMemberPolicies).where(and(
      tenant, inArray(orgMemberPolicies.id, [...requested.keys()]), eq(orgMemberPolicies.status, 'active')
    )).orderBy(asc(orgMemberPolicies.id)).for('update');

    if (rows.length !== requested.size) {
      throw new NotFoundError('One or more active members could not be found');
    }

    const changed = rows.filter(row => !sameLock(row, next));

    for (const row of changed) {
      requireCurrentLock(row, requested.get(row.id));
    }

    if (changed.length) {
      await tx.update(orgMemberPolicies).set(next).where(and(tenant, inArray(orgMemberPolicies.id, changed.map(row => row.id))));
      await tx.insert(auditLogs).values(changed.map(row => ({
        organizationId, actorId, eventType: 'update', entityType: 'org_member_policy', entityId: row.id,
        diffJson: { targetUserId: row.userId, ...lockAudit({ id: row.id, ...next }, row) },
      })));
    }

    return { changed: changed.length };
  });
}
