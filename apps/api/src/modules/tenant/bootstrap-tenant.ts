import {
  DEFAULT_COA_ACCOUNTS,
  DEFAULT_ROLE_TEMPLATES,
  accountSections,
  accounts,
  branches,
  organizations,
  roles,
  warehouses,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';

export interface BootstrapTenantInput {
  name: string;
  slug: string;
  businessUnitLabel?: string;
}

export async function bootstrapTenantOrg(adminDb: TallymaticDb, input: BootstrapTenantInput) {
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

  const orgId = org!.id;

  return withTenantTx(adminDb, orgId, async (tx) => {
    const [branch] = await tx
      .insert(branches)
      .values({
        organizationId: orgId,
        code: 'MAIN',
        name: 'Main Branch',
        isDefault: true,
      })
      .returning();

    const [mainWarehouse] = await tx
      .insert(warehouses)
      .values({
        organizationId: orgId,
        branchId: branch!.id,
        code: 'WH-MAIN',
        name: 'Main Shop Stock',
        warehouseType: 'standard',
        isDefault: true,
      })
      .returning();

    const [quarantineWarehouse] = await tx
      .insert(warehouses)
      .values({
        organizationId: orgId,
        branchId: branch!.id,
        code: 'WH-QUAR',
        name: 'Quarantine Claim Stock',
        warehouseType: 'quarantine_claim',
        isDefault: false,
      })
      .returning();

    const sectionIds = new Map<string, string>();
    for (const seed of DEFAULT_COA_ACCOUNTS) {
      if (sectionIds.has(seed.sectionCode)) continue;
      const [section] = await tx
        .insert(accountSections)
        .values({
          organizationId: orgId,
          category: seed.category,
          code: seed.sectionCode,
          name: seed.sectionName,
        })
        .returning();
      sectionIds.set(seed.sectionCode, section!.id);
    }

    await tx.insert(accounts).values(
      DEFAULT_COA_ACCOUNTS.map((seed) => ({
        organizationId: orgId,
        sectionId: sectionIds.get(seed.sectionCode)!,
        category: seed.category,
        code: seed.code,
        name: seed.name,
        isBankOrCash: seed.isBankOrCash ?? false,
        isControlAccount: seed.isControlAccount ?? false,
        isSystemAccount: seed.isSystemAccount ?? false,
      }))
    );

    await tx.insert(roles).values(
      DEFAULT_ROLE_TEMPLATES.map((template) => ({
        organizationId: orgId,
        name: template.name,
        description: template.description,
        isSystemTemplate: true,
      }))
    );

    return {
      org: org!,
      branch: branch!,
      mainWarehouse: mainWarehouse!,
      quarantineWarehouse: quarantineWarehouse!,
    };
  });
}
