import { eq } from 'drizzle-orm';
import { orgAddons, orgSubscriptions, plans, type TallymaticTx } from '@tallymatic/db';
import type { ReportEngineDefinition } from '@tallymatic/shared';

export const SAAS_PLAN_RANK: Record<string, number> = {
  starter: 1,
  prime: 2,
  advanced_plus: 3,
  executive: 4,
  enterprise_all_unlocked: 5,
};

export const DEFAULT_SAAS_PLANS = [
  { code: 'starter', name: 'Starter Khata', monthlyPriceMinor: 499900, annualPriceMinor: 4999000, maxUsers: 3, maxLocations: 1 },
  { code: 'prime', name: 'Prime Business', monthlyPriceMinor: 999900, annualPriceMinor: 9999000, maxUsers: 10, maxLocations: 3 },
  { code: 'advanced_plus', name: 'Advanced Plus', monthlyPriceMinor: 1999900, annualPriceMinor: 19999000, maxUsers: 25, maxLocations: 10 },
  { code: 'executive', name: 'Executive ERP', monthlyPriceMinor: 3499900, annualPriceMinor: 34999000, maxUsers: 100, maxLocations: 25 },
  { code: 'enterprise_all_unlocked', name: 'Enterprise All-Unlocked', monthlyPriceMinor: 0, annualPriceMinor: 0, maxUsers: 500, maxLocations: 100 },
] as const;

export async function ensureSaasPlansSeededTx(tx: TallymaticTx): Promise<void> {
  for (const plan of DEFAULT_SAAS_PLANS) {
    await tx.insert(plans).values(plan).onConflictDoNothing({ target: plans.code });
  }
}

export interface OrgEntitlementContext {
  planCode: string;
  planName: string;
  billingCycle: string;
  enabledAddons: string[];
}

export async function resolveOrgEntitlementsTx(
  tx: TallymaticTx,
  organizationId: string
): Promise<OrgEntitlementContext> {
  const [subRows, addonRows, planRows] = await Promise.all([
    tx.select().from(orgSubscriptions).where(eq(orgSubscriptions.organizationId, organizationId)).limit(1),
    tx.select().from(orgAddons).where(eq(orgAddons.organizationId, organizationId)),
    tx.select().from(plans),
  ]);

  const enabledAddons = addonRows.filter((a) => a.enabled).map((a) => a.addonKey);
  const disabledAddons = new Set(addonRows.filter((a) => !a.enabled).map((a) => a.addonKey));
  const sub = subRows[0];

  if (!sub) {
    const defaultAddons = new Set(enabledAddons);

    if (!disabledAddons.has('addon_analytical')) {
      defaultAddons.add('addon_analytical');
    }

    return {
      planCode: 'enterprise_all_unlocked',
      planName: 'Enterprise All-Unlocked',
      billingCycle: 'monthly',
      enabledAddons: [...defaultAddons],
    };
  }

  const isExpired = Boolean(sub.currentPeriodEnd && sub.currentPeriodEnd.getTime() < Date.now());

  if (sub.status !== 'active' || isExpired) {
    return {
      planCode: 'starter',
      planName: 'Starter Khata',
      billingCycle: sub.billingCycle,
      enabledAddons: [],
    };
  }

  const matched = planRows.find((p) => p.id === sub.planId);

  return {
    planCode: matched?.code ?? 'starter',
    planName: matched?.name ?? 'Starter Khata',
    billingCycle: sub.billingCycle,
    enabledAddons,
  };
}

export function isReportEngineEntitled(
  entitlements: OrgEntitlementContext,
  engine: ReportEngineDefinition
): boolean {
  if (entitlements.planCode === 'enterprise_all_unlocked') {
    return true;
  }

  if (engine.planRequired === 'addon_analytical') {
    return entitlements.enabledAddons.includes('addon_analytical');
  }

  const currentRank = SAAS_PLAN_RANK[entitlements.planCode] ?? 0;
  const requiredRank = SAAS_PLAN_RANK[engine.planRequired] ?? 99;

  return currentRank >= requiredRank;
}
