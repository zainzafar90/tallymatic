import { randomBytes, randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import { and, eq, ne } from 'drizzle-orm';
import {
  auditLogs,
  authAccounts,
  orgMemberPolicies,
  roles,
  users,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import type { CreateMemberInput } from '@tezaccount/shared';
import { DomainError, ForbiddenError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { lockAudit } from './member-locks.service.js';

export { deleteCustomRole, updateRoleDetails } from './governance-role-crud.service.js';

export async function addOrgMember(
  db: TezAccountDb,
  adminDb: TezAccountDb,
  input: CreateMemberInput & { organizationId: string; actorId?: string; actorIsOrgAdmin?: boolean }
) {
  if (input.actorIsOrgAdmin === false) {
    throw new ForbiddenError('Only organization admins can add team members');
  }

  if (input.lockMode === 'fixed_date' && !input.fixedLockDate) {
    throw new DomainError('Choose a lock date when using fixed date lock', 400, 'MISSING_FIXED_LOCK_DATE');
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  const role = await withTenantTx(db, input.organizationId, async (tx) => {
    const [found] = await tx
      .select({ id: roles.id, name: roles.name })
      .from(roles)
      .where(and(eq(roles.id, input.roleId), eq(roles.organizationId, input.organizationId)))
      .limit(1);

    return found ?? null;
  });

  if (!role) {
    throw new NotFoundError('Selected role not found');
  }

  const [existingUser] = await adminDb
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1);

  if (existingUser) {
    const [otherOrg] = await adminDb
      .select({ id: orgMemberPolicies.id })
      .from(orgMemberPolicies)
      .where(and(eq(orgMemberPolicies.userId, existingUser.id), ne(orgMemberPolicies.organizationId, input.organizationId)))
      .limit(1);

    if (otherOrg) {
      throw new StateConflictError(
        'This email is already registered with another business; use a dedicated work email',
        'EMAIL_BELONGS_TO_OTHER_ORG'
      );
    }

    const [sameOrg] = await adminDb
      .select({ id: orgMemberPolicies.id })
      .from(orgMemberPolicies)
      .where(and(eq(orgMemberPolicies.userId, existingUser.id), eq(orgMemberPolicies.organizationId, input.organizationId)))
      .limit(1);

    if (sameOrg) {
      throw new StateConflictError('This email is already a member of your organization', 'MEMBER_ALREADY_EXISTS');
    }
  }

  let userId = existingUser?.id;
  let createdNewUser = false;
  let generatedPassword: string | null = null;

  if (!userId) {
    const rawPassword = input.initialPassword?.trim() || randomBytes(9).toString('base64url');
    const passwordHash = await hashPassword(rawPassword);

    if (!input.initialPassword?.trim()) {
      generatedPassword = rawPassword;
    }

    const createdId = await adminDb.transaction(async (atx) => {
      const [created] = await atx
        .insert(users)
        .values({ email: normalizedEmail, name: input.name.trim(), preferredLens: 'erp', preferredLocale: 'en' })
        .returning({ id: users.id });

      if (!created) {
        throw new DomainError('Failed to create user profile', 500, 'USER_CREATE_FAILED');
      }

      await atx.insert(authAccounts).values({
        id: randomUUID(),
        userId: created.id,
        accountId: created.id,
        providerId: 'credential',
        password: passwordHash,
      });

      return created.id;
    });

    userId = createdId;
    createdNewUser = true;
  }

  try {
    return await withTenantTx(db, input.organizationId, async (tx) => {
      const [policy] = await tx
        .insert(orgMemberPolicies)
        .values({
          organizationId: input.organizationId,
          userId,
          roleId: role.id,
          isOrgAdmin: input.isOrgAdmin,
          lockMode: input.lockMode,
          fixedLockDate: input.lockMode === 'fixed_date' ? (input.fixedLockDate ?? null) : null,
          rollingUnlockDays: input.lockMode === 'rolling_days' ? input.rollingUnlockDays : 0,
          fixedSaleRate: input.fixedSaleRate,
          fixedDiscount: input.fixedDiscount,
          restrictAboveCreditLimit: input.restrictAboveCreditLimit,
          hideCostAndMargin: input.hideCostAndMargin,
          status: 'active',
        })
        .returning();

      if (!policy) {
        throw new DomainError('Failed to add team member', 500, 'MEMBER_ADD_FAILED');
      }

      await tx.insert(auditLogs).values({
        organizationId: input.organizationId,
        actorId: input.actorId,
        eventType: 'create',
        entityType: 'org_member_policy',
        entityId: policy.id,
        diffJson: { email: normalizedEmail, name: input.name, role: role.name, ...lockAudit(policy) },
      });

      return {
        member: {
          policyId: policy.id,
          userId,
          email: normalizedEmail,
          name: input.name,
          roleName: role.name,
          temporaryPassword: generatedPassword,
        },
      };
    });
  } catch (err) {
    if (createdNewUser && userId) {
      await adminDb.delete(users).where(eq(users.id, userId));
    }

    throw err;
  }
}
