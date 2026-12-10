import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import {
  authSessions,
  businessUnits,
  orgMemberPolicies,
  orgSmartSettings,
  roles,
  uoms,
  users,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import type { OnboardOrganizationInput } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import {
  DEFAULT_FAVOURITE_REPORTS,
  DEFAULT_SMART_PREFERENCES,
} from '../platform/smart-settings.service.js';
import { bootstrapTenantOrg } from './bootstrap-tenant.js';
import { smartModulesForShopType } from './shop-type-presets.js';

function slugifyName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

  return `${base || 'org'}-${randomBytes(3).toString('hex')}`;
}

export async function onboardUserOrganization(
  adminDb: TezAccountDb,
  input: OnboardOrganizationInput & { userId: string; sessionId?: string }
) {
  const slug = input.slug ?? slugifyName(input.name);
  const { org, branch, mainWarehouse, quarantineWarehouse } = await bootstrapTenantOrg(adminDb, {
    name: input.name,
    slug,
  });

  await withTenantTx(adminDb, org.id, async (tx) => {
    const [ownerRole] = await tx
      .select({ id: roles.id })
      .from(roles)
      .where(and(eq(roles.organizationId, org.id), eq(roles.name, 'Organization Owner')))
      .limit(1);
    const fallbackRole =
      ownerRole ??
      (await tx.select({ id: roles.id }).from(roles).where(eq(roles.organizationId, org.id)).limit(1))[0];

    if (!fallbackRole) {
      throw new DomainError('Default owner role missing after bootstrap', 500, 'ROLE_MISSING');
    }

    await tx.insert(orgMemberPolicies).values({
      organizationId: org.id,
      userId: input.userId,
      roleId: fallbackRole.id,
      isOrgAdmin: true,
      status: 'active',
    });

    await tx.insert(uoms).values({
      organizationId: org.id,
      code: 'PCS',
      name: 'Pieces',
    });

    await tx.insert(businessUnits).values({
      organizationId: org.id,
      code: 'GEN',
      name: 'General',
      colorHex: '#0F766E',
      priorityRank: 1,
      isDefault: true,
    });

    await tx.insert(orgSmartSettings).values({
      organizationId: org.id,
      modulesJson: smartModulesForShopType(input.shopType),
      preferencesJson: DEFAULT_SMART_PREFERENCES,
      favouriteReportsJson: DEFAULT_FAVOURITE_REPORTS,
    });
  });

  await adminDb.update(users).set({ preferredLocale: input.locale }).where(eq(users.id, input.userId));

  if (input.sessionId) {
    await adminDb
      .update(authSessions)
      .set({ activeOrganizationId: org.id })
      .where(eq(authSessions.id, input.sessionId));
  }

  return {
    organization: {
      id: org.id,
      name: org.name,
      slug: org.slug,
      baseCurrency: org.baseCurrency,
      fiscalMode: org.fiscalMode,
      businessUnitLabel: org.businessUnitLabel,
    },
    branchId: branch.id,
    mainWarehouseId: mainWarehouse.id,
    quarantineWarehouseId: quarantineWarehouse.id,
  };
}
