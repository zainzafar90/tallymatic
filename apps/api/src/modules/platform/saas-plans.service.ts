import { createHash, timingSafeEqual } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import {
  auditLogs,
  customers,
  importBatches,
  integrationConfigs,
  orgAddons,
  orgSubscriptions,
  outboundMessages,
  plans,
  portalPaymentNotifications,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { loadApiConfig } from '../../config/env.js';
import { ForbiddenError, NotFoundError } from '../../infra/errors.js';
import {
  DEFAULT_SAAS_PLANS,
  SAAS_PLAN_RANK,
  ensureSaasPlansSeededTx,
  resolveOrgEntitlementsTx,
} from '../reports/report-entitlements.js';

const SENSITIVE_CONFIG_KEY_RE = /secret|token|password|key|pass/i;

function redactIntegrationConfig(raw: unknown): Record<string, string | number | boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }

  const out: Record<string, string | number | boolean> = {};

  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (SENSITIVE_CONFIG_KEY_RE.test(k)) {
      out[k] = '***';
    } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[k] = v;
    }
  }

  return out;
}

export async function getPlatformOverview(db: TallymaticDb, organizationId: string) {
  return withTenantTx(db, organizationId, async (tx) => {
    const [entitlements, planRows, intRows, msgRows, impRows, portalRows, custRows] = await Promise.all([
      resolveOrgEntitlementsTx(tx, organizationId),
      tx.select().from(plans),
      tx.select().from(integrationConfigs),
      tx.select().from(outboundMessages).orderBy(desc(outboundMessages.createdAt)).limit(30),
      tx.select().from(importBatches).orderBy(desc(importBatches.createdAt)).limit(20),
      tx.select().from(portalPaymentNotifications).orderBy(desc(portalPaymentNotifications.createdAt)).limit(20),
      tx.select().from(customers),
    ]);
    const custById = new Map(custRows.map((c) => [c.id, c.businessName]));
    const planCatalog =
      planRows.length > 0
        ? planRows.map((p) => ({
            id: p.id,
            code: p.code,
            name: p.name,
            monthlyPrice: minorToNumber(BigInt(p.monthlyPriceMinor)),
            annualPrice: minorToNumber(BigInt(p.annualPriceMinor)),
            maxUsers: p.maxUsers,
            maxLocations: p.maxLocations,
          }))
        : DEFAULT_SAAS_PLANS.map((p) => ({
            id: p.code,
            code: p.code,
            name: p.name,
            monthlyPrice: minorToNumber(BigInt(p.monthlyPriceMinor)),
            annualPrice: minorToNumber(BigInt(p.annualPriceMinor)),
            maxUsers: p.maxUsers,
            maxLocations: p.maxLocations,
          }));

    return {
      subscription: entitlements, plans: planCatalog,
      integrations: intRows.map((i) => ({
        id: i.id, provider: i.provider, displayName: i.displayName, enabled: i.enabled, status: i.status,
        hasWebhookSecret: Boolean(i.webhookSecretHash), lastSyncedAt: i.lastSyncedAt?.toISOString() ?? null,
        config: redactIntegrationConfig(i.configJson),
      })),
      outboundMessages: msgRows.map((m) => ({
        id: m.id, channel: m.channel, recipient: m.recipient, subject: m.subject, status: m.status,
        createdAt: m.createdAt.toISOString(), sentAt: m.sentAt?.toISOString() ?? null,
      })),
      importBatches: impRows.map((b) => ({
        id: b.id, entityType: b.entityType, sourceFormat: b.sourceFormat, status: b.status,
        totalRows: b.totalRows, importedRows: b.importedRows, skippedRows: b.skippedRows, createdAt: b.createdAt.toISOString(),
      })),
      portalPayments: portalRows.map((p) => ({
        id: p.id, customerName: custById.get(p.customerId) ?? 'Customer', provider: p.provider,
        referenceNo: p.referenceNo, amount: minorToNumber(p.amountMinor), status: p.status, createdAt: p.createdAt.toISOString(),
      })),
    };
  });
}

function verifyBillingAdminToken(provided: string | undefined, expected: string | null): boolean {
  if (!provided || !expected) {
    return false;
  }

  return timingSafeEqual(createHash('sha256').update(provided, 'utf8').digest(), createHash('sha256').update(expected, 'utf8').digest());
}

export async function updateOrganizationPlan(
  adminDb: TallymaticDb,
  db: TallymaticDb,
  params: { organizationId: string; planCode: string; billingCycle: 'monthly' | 'annual'; actorId?: string; billingAdminToken?: string }
) {
  const cfg = loadApiConfig();
  const hasBillingAdmin = verifyBillingAdminToken(params.billingAdminToken, cfg.billingAdminSecret);

  if (params.planCode === 'enterprise_all_unlocked' && !hasBillingAdmin) {
    throw new ForbiddenError('Enterprise All-Unlocked requires verified billing administration');
  }

  /* Seed plan catalog via adminDb so tallymatic_app never needs INSERT on plans */
  await adminDb.transaction(async (adminTx) => {
    await ensureSaasPlansSeededTx(adminTx);
  });

  return withTenantTx(db, params.organizationId, async (tx) => {
    const current = await resolveOrgEntitlementsTx(tx, params.organizationId);
    const currentRank = SAAS_PLAN_RANK[current.planCode] ?? 1;
    const targetRank = SAAS_PLAN_RANK[params.planCode] ?? 99;

    if (cfg.nodeEnv === 'production' && targetRank > currentRank && !hasBillingAdmin) {
      throw new ForbiddenError('Self-service paid plan upgrades require verified billing checkout');
    }

    const [plan] = await tx.select().from(plans).where(eq(plans.code, params.planCode)).limit(1);

    if (!plan) {
      throw new NotFoundError(`Plan not found: ${params.planCode}`);
    }

    await tx
      .insert(orgSubscriptions)
      .values({
        organizationId: params.organizationId,
        planId: plan.id,
        billingCycle: params.billingCycle,
        status: 'active',
        currentPeriodEnd: null,
      })
      .onConflictDoUpdate({
        target: orgSubscriptions.organizationId,
        set: { planId: plan.id, billingCycle: params.billingCycle, status: 'active', currentPeriodEnd: null },
      });

    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: 'update',
      entityType: 'org_subscription',
      diffJson: { planCode: plan.code, billingCycle: params.billingCycle },
    });

    return { planCode: plan.code, planName: plan.name, billingCycle: params.billingCycle };
  });
}

export async function toggleOrganizationAddon(
  db: TallymaticDb,
  params: { organizationId: string; addonKey: string; enabled: boolean; actorId?: string; billingAdminToken?: string }
) {
  const cfg = loadApiConfig();
  const hasBillingAdmin = verifyBillingAdminToken(params.billingAdminToken, cfg.billingAdminSecret);

  if (cfg.nodeEnv === 'production' && params.enabled && !hasBillingAdmin) {
    throw new ForbiddenError('Enabling paid add-ons in production requires verified billing checkout');
  }

  return withTenantTx(db, params.organizationId, async (tx) => {
    await tx
      .insert(orgAddons)
      .values({
        organizationId: params.organizationId,
        addonKey: params.addonKey,
        enabled: params.enabled,
      })
      .onConflictDoUpdate({
        target: [orgAddons.organizationId, orgAddons.addonKey],
        set: { enabled: params.enabled },
      });

    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: 'update',
      entityType: 'org_addon',
      diffJson: { addonKey: params.addonKey, enabled: params.enabled },
    });

    return { addonKey: params.addonKey, enabled: params.enabled };
  });
}
