import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { businessUnits, createDb, orgSmartSettings, users, withTenantTx } from '@tallymatic/db';
import { SHOP_TYPES, type ShopType } from '@tallymatic/shared';
import { onboardUserOrganization } from '../modules/tenant/onboarding.service.js';

const ADMIN_URL = process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';

const EXPECTED: Record<ShopType, Record<string, boolean>> = {
  retail: { pos: true },
  wholesale: { pos: false, quotations: true, orders: true, purchaseOrders: true },
  mobile_electronics: { pos: true, warranty: true },
  manufacturer: { manufacturing: true, pos: false },
  other: { pos: false, manufacturing: false },
};

describe.skipIf(!process.env.RUN_PG_TESTS)('Onboarding shop-type presets', () => {
  const adminDb = createDb(ADMIN_URL);

  it.each(SHOP_TYPES)('applies %s preset, General Division and locale', async (shopType) => {
    const suffix = `${shopType}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const [user] = await adminDb
      .insert(users)
      .values({ email: `preset-${suffix}@tallymatic.pk`, name: 'Preset Owner' })
      .returning();
    const userId = user?.id ?? '';
    const result = await onboardUserOrganization(adminDb, {
      name: `Preset ${suffix}`,
      userId,
      shopType,
      locale: 'roman',
    });
    const orgId = result.organization.id;
    const modules = await withTenantTx(adminDb, orgId, async (tx) => {
      const [row] = await tx.select().from(orgSmartSettings).where(eq(orgSmartSettings.organizationId, orgId));

      return row?.modulesJson as unknown as Record<string, boolean>;
    });
    const units = await withTenantTx(adminDb, orgId, (tx) =>
      tx
        .select({ name: businessUnits.name, isDefault: businessUnits.isDefault })
        .from(businessUnits)
        .where(eq(businessUnits.organizationId, orgId))
    );
    const [saved] = await adminDb.select().from(users).where(eq(users.id, userId));

    expect(modules).toMatchObject(EXPECTED[shopType]);
    expect(units).toEqual([{ name: 'General', isDefault: true }]);
    expect(saved?.preferredLocale).toBe('roman');
  });
});
