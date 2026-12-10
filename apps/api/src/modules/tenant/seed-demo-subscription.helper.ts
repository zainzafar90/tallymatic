import { eq } from 'drizzle-orm';
import { orgSubscriptions, plans, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { ensureSaasPlansSeededTx } from '../reports/report-entitlements.js';

export async function seedDemoShopSubscription(adminDb: TezAccountDb, organizationId: string): Promise<void> {
  await adminDb.transaction(async (tx) => {
    await ensureSaasPlansSeededTx(tx);
  });

  await withTenantTx(adminDb, organizationId, async (tx) => {
    const [entPlan] = await tx.select().from(plans).where(eq(plans.code, 'enterprise_all_unlocked')).limit(1);

    if (entPlan) {
      await tx
        .insert(orgSubscriptions)
        .values({ organizationId, planId: entPlan.id, billingCycle: 'monthly', status: 'active', currentPeriodEnd: null })
        .onConflictDoNothing({ target: orgSubscriptions.organizationId });
    }
  });
}
