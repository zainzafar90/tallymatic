import { and, asc, eq } from 'drizzle-orm';
import {
  auditLogs,
  customers,
  priceListCustomers,
  priceListItems,
  priceLists,
  products,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber, type CreatePriceListInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { replacePriceListCustomersTx, upsertPriceListItemsTx } from './price-lists-helpers.js';

export { lookupCustomerPriceOverridesTx, resolvePriceOverridesTx } from './price-lists-helpers.js';
export { removePriceListRate, updatePriceList } from './price-lists-admin.service.js';

export async function getPriceListsOverview(db: TezAccountDb, organizationId: string) {
  return withTenantTx(db, organizationId, async (tx) => {
    const [listRows, itemRows, custLinkRows, prodRows, custRows] = await Promise.all([
      tx.select().from(priceLists).where(eq(priceLists.organizationId, organizationId)).orderBy(asc(priceLists.name)),
      tx.select().from(priceListItems).where(eq(priceListItems.organizationId, organizationId)),
      tx.select().from(priceListCustomers).where(eq(priceListCustomers.organizationId, organizationId)),
      tx.select().from(products).where(eq(products.organizationId, organizationId)).orderBy(asc(products.code)),
      tx.select().from(customers).where(eq(customers.organizationId, organizationId)).orderBy(asc(customers.businessName)),
    ]);
    const prodById = new Map(prodRows.map((p) => [p.id, p]));
    const custById = new Map(custRows.map((c) => [c.id, c]));

    return {
      priceLists: listRows.map((pl) => {
        const plItems = itemRows.filter((i) => i.priceListId === pl.id);
        const plCusts = custLinkRows.filter((c) => c.priceListId === pl.id);

        return {
          id: pl.id,
          name: pl.name,
          description: pl.description,
          isDefault: pl.isDefault,
          status: pl.status,
          productCount: plItems.length,
          customerCount: plCusts.length,
          customerIds: plCusts.map((c) => c.customerId),
          customers: plCusts.map((c) => ({
            id: c.customerId,
            name: custById.get(c.customerId)?.businessName ?? 'Customer',
            accountNumber: custById.get(c.customerId)?.accountNumber ?? '',
          })),
          items: plItems.map((i) => {
            const prod = prodById.get(i.productId);

            return {
              id: i.id,
              productId: i.productId,
              productCode: prod?.code ?? '',
              productName: prod?.name ?? 'Product',
              basePrice: prod ? minorToNumber(prod.salePriceMinor) : 0,
              customPrice: minorToNumber(i.customPriceMinor),
              overrideDiscounts: i.overrideDiscounts,
            };
          }),
        };
      }),
      products: prodRows.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        salePrice: minorToNumber(p.salePriceMinor),
      })),
      customers: custRows.map((c) => ({
        id: c.id,
        accountNumber: c.accountNumber,
        name: c.businessName,
      })),
    };
  });
}

export async function createPriceList(
  db: TezAccountDb,
  params: CreatePriceListInput & { organizationId: string; actorId?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    if (params.isDefault) {
      await tx
        .update(priceLists)
        .set({ isDefault: false })
        .where(eq(priceLists.organizationId, params.organizationId));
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
  params: { organizationId: string; priceListId: string; customerIds: string[]; actorId?: string }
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

    await replacePriceListCustomersTx(tx, params.organizationId, pl.id, params.customerIds);
    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: 'update',
      entityType: 'price_list_customers',
      entityId: pl.id,
      diffJson: { assignedCount: params.customerIds.length },
    });

    return { id: pl.id, assignedCount: params.customerIds.length };
  });
}
