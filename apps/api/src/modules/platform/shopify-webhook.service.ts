import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import {
  customers,
  integrationConfigs,
  organizations,
  products,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { shopifyOrderWebhookSchema } from '@tezaccount/shared';
import { loadApiConfig } from '../../config/env.js';
import { DomainError, NotFoundError, UnauthorizedError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { createSalesPipelineDocTx } from '../sales/sales-pipeline-create.helper.js';

function getEncryptionKey(): Buffer {
  return createHash('sha256').update(loadApiConfig().webhookEncryptionKey).digest();
}

export function encryptWebhookSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${iv.toString('hex')}.${tag.toString('hex')}.${encrypted.toString('hex')}`;
}

export function decryptWebhookSecret(stored: string): string {
  const [ivHex, tagHex, dataHex] = stored.split('.');

  if (!ivHex || !tagHex || !dataHex) {
    throw new UnauthorizedError('Stored webhook secret is malformed');
  }

  try {
    const decipher = createDecipheriv('aes-256-gcm', getEncryptionKey(), Buffer.from(ivHex, 'hex'));

    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));

    return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
  } catch {
    throw new UnauthorizedError('Stored webhook secret could not be verified');
  }
}

function verifyShopifyHmac(secret: string, rawBody: string, signatureHeader?: string): boolean {
  const provided = (signatureHeader ?? '').trim();

  if (!provided) {
    return false;
  }

  const digest = createHmac('sha256', secret).update(rawBody, 'utf8').digest();
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBase64 = Buffer.from(digest.toString('base64'), 'utf8');

  if (providedBuf.byteLength === expectedBase64.byteLength && timingSafeEqual(providedBuf, expectedBase64)) {
    return true;
  }

  const providedLower = Buffer.from(provided.toLowerCase(), 'utf8');
  const expectedHex = Buffer.from(digest.toString('hex'), 'utf8');

  return providedLower.byteLength === expectedHex.byteLength && timingSafeEqual(providedLower, expectedHex);
}

export async function ingestShopifyWebhookOrder(
  adminDb: TezAccountDb,
  appDb: TezAccountDb,
  params: { orgSlug: string; rawBody: string; signatureHeader?: string }
) {
  const [org] = await adminDb.select().from(organizations).where(eq(organizations.slug, params.orgSlug)).limit(1);

  if (!org) {
    throw new NotFoundError('Organization not found for webhook');
  }

  const [cfg] = await withTenantTx(appDb, org.id, (tx) =>
    tx
      .select()
      .from(integrationConfigs)
      .where(and(eq(integrationConfigs.organizationId, org.id), eq(integrationConfigs.provider, 'shopify')))
      .limit(1)
  );

  if (!cfg || !cfg.enabled || !cfg.webhookSecretHash) {
    throw new UnauthorizedError('Shopify integration is not enabled with a webhook secret');
  }

  const secret = decryptWebhookSecret(cfg.webhookSecretHash);

  if (!verifyShopifyHmac(secret, params.rawBody, params.signatureHeader)) {
    throw new UnauthorizedError('Invalid Shopify webhook HMAC signature');
  }

  let parsedJson: unknown;

  try {
    parsedJson = JSON.parse(params.rawBody);
  } catch {
    throw new DomainError('Invalid Shopify webhook JSON payload', 400, 'INVALID_WEBHOOK_JSON');
  }

  const validated = shopifyOrderWebhookSchema.safeParse(parsedJson);

  if (!validated.success) {
    throw new DomainError(validated.error.issues[0]?.message ?? 'Invalid Shopify webhook payload', 400, 'INVALID_WEBHOOK_PAYLOAD');
  }

  const payload = validated.data;

  return withTenantTx(appDb, org.id, async (tx) => {
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: org.id,
      scope: 'POST:/api/public/webhooks/shopify',
      idempotencyKey: `shopify:${payload.orderNumber}`,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        const [custRows, prodRows] = await Promise.all([tx.select().from(customers), tx.select().from(products)]);
        const prodByCode = new Map(prodRows.map((p) => [p.code.toUpperCase(), p]));
        /* Match strictly by external Shopify ID or exact email — never ambiguous business name */
        const normalizedEmail = payload.customerEmail?.trim().toLowerCase() ?? null;
        const externalKey = payload.customerExternalId?.trim() ?? null;
        let hashSeed = `ord:${payload.orderNumber}`;

        if (externalKey) {
          hashSeed = `ext:${externalKey}`;
        } else if (normalizedEmail) {
          hashSeed = `email:${normalizedEmail}`;
        }

        const deterministicAcc = `SHP-${createHash('sha256').update(hashSeed).digest('hex').slice(0, 10).toUpperCase()}`;

        let cust = custRows.find((c) => c.accountNumber.toUpperCase() === deterministicAcc);

        if (!cust && !externalKey && normalizedEmail) {
          cust = custRows.find(
            (c) => c.accountNumber.startsWith('SHP-') && (c.email ?? '').trim().toLowerCase() === normalizedEmail
          );
        }

        if (!cust) {
          const [created] = await tx
            .insert(customers)
            .values({
              organizationId: org.id,
              accountNumber: deterministicAcc,
              businessName: payload.customerName.trim(),
              email: normalizedEmail,
              portalEnabled: true,
              liveKhataToken: randomBytes(16).toString('hex'),
            })
            .onConflictDoNothing()
            .returning();

          if (created) {
            cust = created;
          } else {
            const [existing] = await tx
              .select()
              .from(customers)
              .where(and(eq(customers.organizationId, org.id), eq(customers.accountNumber, deterministicAcc)))
              .limit(1);

            cust = existing;
          }
        }

        if (!cust) {
          throw new DomainError('Unable to resolve Shopify customer', 500, 'SHOPIFY_CUSTOMER_ERROR');
        }

        const lines = payload.lines.map((l) => {
          const prod = prodByCode.get(l.sku.toUpperCase());

          if (!prod) {
            throw new DomainError(`Shopify SKU ${l.sku} does not match any product code`, 400, 'UNKNOWN_SKU');
          }

          return { productId: prod.id, qty: l.qty, unitPriceMajor: l.unitPriceMajor, itemDiscountPct: 0, taxPct: 0 };
        });

        const doc = await createSalesPipelineDocTx(tx, {
          organizationId: org.id,
          docType: 'SO',
          customerId: cust.id,
          docDate: payload.orderDate,
          notes: `Shopify Order ${payload.orderNumber}`,
          lines,
        });

        await tx.update(integrationConfigs).set({ lastSyncedAt: new Date() }).where(eq(integrationConfigs.id, cfg.id));

        return doc;
      },
    });

    return { document: result, replayed };
  });
}
