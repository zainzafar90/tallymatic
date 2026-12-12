import { and, eq, ne } from 'drizzle-orm';
import { auditLogs, priceListItems, priceLists, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import type { UpdatePriceListInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { lockPriceListsTx } from './price-lists-lock.js';

export async function updatePriceList(
  db: TezAccountDb,
  params: UpdatePriceListInput & { organizationId: string; priceListId: string; actorId?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    await lockPriceListsTx(tx, params.organizationId);

    const [existing] = await tx
      .select()
      .from(priceLists)
      .where(and(eq(priceLists.id, params.priceListId), eq(priceLists.organizationId, params.organizationId)))
      .limit(1);

    if (!existing) {
      throw new NotFoundError('Price list not found');
    }

    const nextStatus = params.status ?? existing.status;
    let nextIsDefault = params.isDefault ?? existing.isDefault;

    if (nextStatus === 'inactive' && params.isDefault === true) {
      throw new DomainError(
        'Cannot set an archived price list as the organization default',
        400,
        'ARCHIVED_PRICE_LIST_DEFAULT'
      );
    }

    if (nextStatus === 'inactive' && params.isDefault === undefined) {
      nextIsDefault = false;
    }

    if (nextIsDefault) {
      await tx
        .update(priceLists)
        .set({ isDefault: false })
        .where(and(eq(priceLists.organizationId, params.organizationId), ne(priceLists.id, existing.id), eq(priceLists.isDefault, true)));
    }

    const [updated] = await tx
      .update(priceLists)
      .set({
        name: params.name ?? existing.name,
        description: params.description !== undefined ? params.description : existing.description,
        isDefault: nextIsDefault,
        status: nextStatus,
      })
      .where(and(eq(priceLists.id, existing.id), eq(priceLists.organizationId, params.organizationId)))
      .returning();

    if (!updated) {
      throw new NotFoundError('Price list not found');
    }

    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: 'update',
      entityType: 'price_list',
      entityId: updated.id,
      diffJson: {
        name: updated.name,
        isDefault: updated.isDefault,
        status: updated.status,
      },
    });

    return {
      id: updated.id,
      name: updated.name,
      description: updated.description,
      isDefault: updated.isDefault,
      status: updated.status,
    };
  });
}

export async function removePriceListRate(
  db: TezAccountDb,
  params: { organizationId: string; priceListId: string; productId: string; actorId?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const [pl] = await tx
      .select({ id: priceLists.id })
      .from(priceLists)
      .where(and(eq(priceLists.id, params.priceListId), eq(priceLists.organizationId, params.organizationId)))
      .limit(1);

    if (!pl) {
      throw new NotFoundError('Price list not found');
    }

    const [deleted] = await tx
      .delete(priceListItems)
      .where(
        and(
          eq(priceListItems.organizationId, params.organizationId),
          eq(priceListItems.priceListId, pl.id),
          eq(priceListItems.productId, params.productId)
        )
      )
      .returning({ id: priceListItems.id });

    if (!deleted) {
      throw new NotFoundError('Price list rate not found');
    }

    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: 'delete',
      entityType: 'price_list_rates',
      entityId: pl.id,
      diffJson: { productId: params.productId },
    });

    return { id: pl.id, productId: params.productId, removed: true };
  });
}
