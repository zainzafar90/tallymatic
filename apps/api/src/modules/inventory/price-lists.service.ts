import { and, eq } from 'drizzle-orm';
import {
  auditLogs,
  priceLists,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import type { CreatePriceListInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { lockPriceListsTx } from './price-lists-lock.js';
import { replacePriceListCustomersTx, upsertPriceListItemsTx } from './price-lists-helpers.js';

export { lookupCustomerPriceOverridesTx, resolvePriceOverridesTx } from './price-lists-helpers.js';
export { removePriceListRate, updatePriceList } from './price-lists-admin.service.js';

export async function createPriceList(
  db: TezAccountDb,
  params: CreatePriceListInput & { organizationId: string; actorId?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    if (params.isDefault) {
      await lockPriceListsTx(tx, params.organizationId);
      await tx
        .update(priceLists)
        .set({ isDefault: false })
        .where(and(eq(priceLists.organizationId, params.organizationId), eq(priceLists.isDefault, true)));
    }

    const [created] = await tx
      .insert(priceLists)
      .values({
        organizationId: params.organizationId,
        name: params.name,
        description: params.description ?? null,
        isDefault: params.isDefault,
        status: 'active',
      })
      .returning();

    if (!created) {
      throw new DomainError('Failed to create price list', 500, 'PRICE_LIST_CREATE_FAILED');
    }

    if (params.items.length > 0) {
      await upsertPriceListItemsTx(tx, params.organizationId, created.id, params.items);
    }

    if (params.customerIds.length > 0) {
      await replacePriceListCustomersTx(tx, params.organizationId, created.id, params.customerIds);
    }

    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: 'create',
      entityType: 'price_list',
      entityId: created.id,
      diffJson: { name: created.name, items: params.items.length, customers: params.customerIds.length },
    });

    return { id: created.id, name: created.name };
  });
}

export async function upsertPriceListRates(
  db: TezAccountDb,
  params: {
    organizationId: string;
    priceListId: string;
    items: Array<{ productId: string; customPriceMajor: string | number; overrideDiscounts: boolean }>;
    actorId?: string;
  }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const [pl] = await tx
      .select()
      .from(priceLists)
      .where(and(eq(priceLists.id, params.priceListId), eq(priceLists.organizationId, params.organizationId)))
      .limit(1);

    if (!pl) {
      throw new NotFoundError('Price list not found');
    }

    await upsertPriceListItemsTx(tx, params.organizationId, pl.id, params.items);
    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: 'update',
      entityType: 'price_list_rates',
      entityId: pl.id,
      diffJson: { updatedCount: params.items.length },
    });

    return { id: pl.id, updatedCount: params.items.length };
  });
}

export async function assignPriceListCustomers(
  db: TezAccountDb,
  params: { organizationId: string; priceListId: string; customerIds: string[]; scopeCustomerIds?: string[]; actorId?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const [pl] = await tx
      .select()
      .from(priceLists)
      .where(and(eq(priceLists.id, params.priceListId), eq(priceLists.organizationId, params.organizationId)))
      .limit(1);

    if (!pl) {
      throw new NotFoundError('Price list not found');
    }

    if (params.customerIds.length && pl.status !== 'active') {
      throw new DomainError('Cannot assign an archived price list to a customer', 400, 'ARCHIVED_PRICE_LIST');
    }

    await replacePriceListCustomersTx(tx, params.organizationId, pl.id, params.customerIds, params.scopeCustomerIds);
    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: 'update',
      entityType: 'price_list_customers',
      entityId: pl.id,
      diffJson: { assignedCount: params.customerIds.length, scopeCustomerIds: params.scopeCustomerIds },
    });

    return { id: pl.id, assignedCount: params.customerIds.length };
  });
}
