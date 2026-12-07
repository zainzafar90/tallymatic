import { and, eq } from 'drizzle-orm';
import {
  auditLogs,
  customers,
  integrationConfigs,
  outboundMessages,
  portalPaymentNotifications,
  salesInvoices,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber, toMinor } from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { encryptWebhookSecret } from './shopify-webhook.service.js';

export { ingestShopifyWebhookOrder } from './shopify-webhook.service.js';

export async function configureIntegration(
  db: TallymaticDb,
  params: {
    organizationId: string;
    provider: string;
    displayName: string;
    enabled: boolean;
    config: Record<string, string | number | boolean>;
    webhookSecret?: string;
    actorId?: string;
  }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const encryptedSecret = params.webhookSecret ? encryptWebhookSecret(params.webhookSecret) : null;
    const status = params.enabled ? 'connected' : 'disabled';
    const now = new Date();
    const updateSet = encryptedSecret
      ? {
          displayName: params.displayName,
          enabled: params.enabled,
          configJson: params.config,
          webhookSecretHash: encryptedSecret,
          status,
          updatedAt: now,
        }
      : {
          displayName: params.displayName,
          enabled: params.enabled,
          configJson: params.config,
          status,
          updatedAt: now,
        };

    await tx
      .insert(integrationConfigs)
      .values({
        organizationId: params.organizationId,
        provider: params.provider,
        displayName: params.displayName,
        enabled: params.enabled,
        configJson: params.config,
        webhookSecretHash: encryptedSecret,
        status,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [integrationConfigs.organizationId, integrationConfigs.provider],
        set: updateSet,
      });

    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: 'update',
      entityType: 'integration_config',
      diffJson: { provider: params.provider, enabled: params.enabled, status },
    });

    return { provider: params.provider, enabled: params.enabled, status };
  });
}

export async function queueOutboundMessage(
  db: TallymaticDb,
  params: {
    organizationId: string;
    channel: 'whatsapp' | 'email' | 'sms';
    recipient: string;
    subject?: string;
    body: string;
    entityType?: string;
    entityId?: string;
    actorId?: string;
  }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const [msg] = await tx
      .insert(outboundMessages)
      .values({
        organizationId: params.organizationId,
        channel: params.channel,
        recipient: params.recipient,
        subject: params.subject ?? null,
        body: params.body,
        entityType: params.entityType ?? null,
        entityId: params.entityId ?? null,
        status: 'sent',
        sentAt: new Date(),
      })
      .returning();

    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: 'notify',
      entityType: 'outbound_message',
      entityId: msg?.id,
      diffJson: { channel: params.channel, recipient: params.recipient },
    });

    return { id: msg?.id ?? '', channel: params.channel, recipient: params.recipient, status: msg?.status ?? 'sent' };
  });
}

export async function submitPublicPortalPaymentProof(
  adminDb: TallymaticDb,
  appDb: TallymaticDb,
  params: { token: string; invoiceId?: string; provider: string; referenceNo: string; amountMajor: string | number; notes?: string }
) {
  const [match] = await adminDb
    .select({
      organizationId: customers.organizationId,
      customerId: customers.id,
      status: customers.status,
      portalEnabled: customers.portalEnabled,
    })
    .from(customers)
    .where(eq(customers.liveKhataToken, params.token))
    .limit(1);

  if (!match || !match.portalEnabled || match.status !== 'active') {
    throw new NotFoundError('Invalid or inactive Khata portal link');
  }

  return withTenantTx(appDb, match.organizationId, async (tx) => {
    if (params.invoiceId) {
      const [inv] = await tx
        .select({
          id: salesInvoices.id,
          docType: salesInvoices.docType,
          status: salesInvoices.status,
          balanceDueMinor: salesInvoices.balanceDueMinor,
        })
        .from(salesInvoices)
        .where(and(eq(salesInvoices.id, params.invoiceId), eq(salesInvoices.customerId, match.customerId)))
        .limit(1);

      if (!inv) {
        throw new NotFoundError('Invoice not found for this Khata customer');
      }

      if (inv.docType !== 'SI' || inv.status === 'voided' || inv.status === 'draft' || inv.balanceDueMinor <= 0n) {
        throw new DomainError('Payment proof requires an open sales invoice', 400, 'INVOICE_NOT_OPEN');
      }
    }

    const amountMinor = toMinor(params.amountMajor);

    if (amountMinor <= 0n) {
      throw new DomainError('Payment proof amount must be positive', 400, 'INVALID_AMOUNT');
    }

    const [notif] = await tx
      .insert(portalPaymentNotifications)
      .values({
        organizationId: match.organizationId,
        customerId: match.customerId,
        invoiceId: params.invoiceId ?? null,
        provider: params.provider,
        referenceNo: params.referenceNo,
        amountMinor,
        status: 'submitted',
        notes: params.notes ?? null,
      })
      .returning();

    return { id: notif?.id ?? '', referenceNo: params.referenceNo, amount: minorToNumber(amountMinor), status: 'submitted' };
  });
}
