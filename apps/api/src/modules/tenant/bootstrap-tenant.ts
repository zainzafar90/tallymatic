import { and, eq } from 'drizzle-orm';
import {
  DEFAULT_COA_ACCOUNTS,
  DEFAULT_ROLE_TEMPLATES,
  accountSections,
  accounts,
  branches,
  orgMemberPolicies,
  organizations,
  rolePermissions,
  roles,
  users,
  warehouses,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { getDefaultRolePermissions } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';

export interface BootstrapTenantInput {
  name: string;
  slug: string;
  businessUnitLabel?: string;
}

export async function bootstrapTenantOrg(adminDb: TezAccountDb, input: BootstrapTenantInput) {
  const [org] = await adminDb
    .insert(organizations)
    .values({
      name: input.name,
      slug: input.slug,
      baseCurrency: 'PKR',
      fiscalMode: 'off',
      businessUnitLabel: input.businessUnitLabel ?? 'Division',
    })
    .returning();

  if (!org) {
    throw new DomainError('Failed to create organization', 500, 'ORG_INSERT_FAILED');
  }

  return withTenantTx(adminDb, org.id, async (tx) => {
    const [branch] = await tx
      .insert(branches)
      .values({
        organizationId: org.id,
        code: 'MAIN',
        name: 'Main Branch',
        isDefault: true,
      })
      .returning();

    if (!branch) {
      throw new DomainError('Failed to create default branch', 500, 'BRANCH_INSERT_FAILED');
    }

    const [mainWarehouse] = await tx
      .insert(warehouses)
      .values({
        organizationId: org.id,
        branchId: branch.id,
        code: 'WH-MAIN',
        name: 'Main Shop Stock',
        warehouseType: 'standard',
        isDefault: true,
      })
      .returning();

    const [quarantineWarehouse] = await tx
      .insert(warehouses)
      .values({
        organizationId: org.id,
        branchId: branch.id,
        code: 'WH-QUAR',
        name: 'Quarantine Claim Stock',
        warehouseType: 'quarantine_claim',
        isDefault: false,
      })
      .returning();

    if (!mainWarehouse || !quarantineWarehouse) {
      throw new DomainError('Failed to create default warehouses', 500, 'WAREHOUSE_INSERT_FAILED');
    }

    const sectionIds = new Map<string, string>();

    for (const seed of DEFAULT_COA_ACCOUNTS) {
      if (sectionIds.has(seed.sectionCode)) {
        continue;
      }

      const [section] = await tx
        .insert(accountSections)
        .values({
          organizationId: org.id,
          category: seed.category,
          code: seed.sectionCode,
          name: seed.sectionName,
        })
        .returning();

      if (section) {
        sectionIds.set(seed.sectionCode, section.id);
      }
    }

    await tx.insert(accounts).values(
      DEFAULT_COA_ACCOUNTS.map((seed) => {
        const sectionId = sectionIds.get(seed.sectionCode);

        if (!sectionId) {
          throw new DomainError(`Missing account section ${seed.sectionCode}`, 500, 'SECTION_MISSING');
        }

        return {
          organizationId: org.id,
          sectionId,
          category: seed.category,
          code: seed.code,
          name: seed.name,
          isBankOrCash: seed.isBankOrCash ?? false,
          isControlAccount: seed.isControlAccount ?? false,
          isSystemAccount: seed.isSystemAccount ?? false,
          allowOverdraft: seed.allowOverdraft ?? false,
        };
      })
    );

    const insertedRoles = await tx
      .insert(roles)
      .values(
        DEFAULT_ROLE_TEMPLATES.map((template) => ({
          organizationId: org.id,
          name: template.name,
          description: template.description,
          isSystemTemplate: true,
        }))
      )
      .returning();

    const defaultPermRows = insertedRoles.flatMap((role) =>
      getDefaultRolePermissions(role.name).map((perm) => ({
        organizationId: org.id,
        roleId: role.id,
        permissionGroup: perm.permissionGroup,
        resourceKey: perm.resourceKey,
        actionsJson: perm.actions,
      }))
    );

    if (defaultPermRows.length > 0) {
      await tx.insert(rolePermissions).values(defaultPermRows);
    }

    return { org, branch, mainWarehouse, quarantineWarehouse };
  });
}

export async function ensureOrgOwnerUser(
  adminDb: TezAccountDb,
  organizationId: string,
  email: string
): Promise<string> {
  const [existing] = await adminDb.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  let userId = existing?.id;

  if (!userId) {
    const [created] = await adminDb
      .insert(users)
      .values({ email, name: 'Shop Owner', preferredLens: 'khata', preferredLocale: 'en' })
      .returning({ id: users.id });

    if (!created) {
      throw new DomainError('Failed to seed owner user', 500, 'USER_SEED_FAILED');
    }

    userId = created.id;
  }

  const [existingMember] = await adminDb
    .select({ id: orgMemberPolicies.id })
    .from(orgMemberPolicies)
    .where(and(eq(orgMemberPolicies.organizationId, organizationId), eq(orgMemberPolicies.userId, userId)))
    .limit(1);

  if (!existingMember) {
    const [ownerRole] = await adminDb
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.organizationId, organizationId))
      .limit(1);

    if (ownerRole) {
      await adminDb.insert(orgMemberPolicies).values({
        organizationId,
        userId,
        roleId: ownerRole.id,
        isOrgAdmin: true,
        status: 'active',
      });
    }
  }

  return userId;
}
