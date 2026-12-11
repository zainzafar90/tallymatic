import { and, eq, inArray } from 'drizzle-orm';
import {
  customers,
  priceListCustomers,
  priceListItems,
  priceLists,
  products,
  withTenantTx,
  type TezAccountDb,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber, toMinor, type MinorUnits } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';

export async function upsertPriceListItemsTx(
  tx: TezAccountTx,
  organizationId: string,
  priceListId: string,
  items: Array<{ productId: string; customPriceMajor: string | number; overrideDiscounts: boolean }>
) {
  const ids = [...new Set(items.map((i) => i.productId))];
  const validProds = await tx
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.organizationId, organizationId), inArray(products.id, ids)));

  if (validProds.length !== ids.length) {
    throw new NotFoundError('One or more products were not found in this organization');
  }

  for (const item of items) {
    const customPriceMinor = toMinor(item.customPriceMajor);

    if (customPriceMinor <= 0n) {
      throw new DomainError('Price list rate must be strictly greater than zero', 400, 'POSITIVE_PRICE_REQUIRED');
    }

    await tx
      .insert(priceListItems)
      .values({
        organizationId,
        priceListId,
        productId: item.productId,
        customPriceMinor,
        overrideDiscounts: item.overrideDiscounts,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [priceListItems.organizationId, priceListItems.priceListId, priceListItems.productId],
        set: { customPriceMinor, overrideDiscounts: item.overrideDiscounts, updatedAt: new Date() },
      });
  }
}

export async function replacePriceListCustomersTx(
  tx: TezAccountTx,
  organizationId: string,
  priceListId: string,
  customerIds: string[]
) {
  const uniqueIds = [...new Set(customerIds)];

  if (uniqueIds.length > 0) {
    const valid = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.organizationId, organizationId), inArray(customers.id, uniqueIds)));

    if (valid.length !== uniqueIds.length) {
      throw new NotFoundError('One or more customers were not found in this organization');
    }
  }

  await tx
    .delete(priceListCustomers)
    .where(and(eq(priceListCustomers.organizationId, organizationId), eq(priceListCustomers.priceListId, priceListId)));

  for (const customerId of uniqueIds) {
    await tx
      .insert(priceListCustomers)
      .values({ organizationId, priceListId, customerId, assignedAt: new Date() })
      .onConflictDoUpdate({
        target: [priceListCustomers.organizationId, priceListCustomers.customerId],
        set: { priceListId, assignedAt: new Date() },
      });
  }
}

export async function lookupCustomerPriceOverridesTx(
  tx: TezAccountTx,
  organizationId: string,
  customerId: string,
  productIds?: string[]
): Promise<Map<string, { customPriceMinor: MinorUnits; overrideDiscounts: boolean }>> {
  const [link] = await tx
    .select({ priceListId: priceListCustomers.priceListId })
    .from(priceListCustomers)
    .innerJoin(
      priceLists,
      and(
        eq(priceLists.id, priceListCustomers.priceListId),
        eq(priceLists.organizationId, organizationId),
        eq(priceLists.status, 'active')
      )
    )
    .where(
      and(
        eq(priceListCustomers.organizationId, organizationId),
        eq(priceListCustomers.customerId, customerId)
      )
    )
    .limit(1);

  if (!link) {
    return new Map();
  }

  const itemClauses = [
    eq(priceListItems.organizationId, organizationId),
    eq(priceListItems.priceListId, link.priceListId),
  ];

  if (productIds && productIds.length > 0) {
    itemClauses.push(inArray(priceListItems.productId, [...new Set(productIds)]));
  }

  const rows = await tx
    .select()
    .from(priceListItems)
    .where(and(...itemClauses));

  return new Map(
    rows.map((r) => [r.productId, { customPriceMinor: r.customPriceMinor, overrideDiscounts: r.overrideDiscounts }])
  );
}

export async function getCustomerPriceListRates(
  db: TezAccountDb,
  organizationId: string,
  customerId: string,
  productIds?: string[]
): Promise<{ priceListId: string | null; priceListName: string | null; rates: Record<string, number> }> {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [link] = await tx
        .select({ priceListId: priceLists.id, priceListName: priceLists.name })
        .from(priceListCustomers)
        .innerJoin(
          priceLists,
          and(
            eq(priceLists.id, priceListCustomers.priceListId),
            eq(priceLists.organizationId, organizationId),
            eq(priceLists.status, 'active')
          )
        )
        .where(
          and(
            eq(priceListCustomers.organizationId, organizationId),
            eq(priceListCustomers.customerId, customerId)
          )
        )
        .limit(1);

      if (!link) {
        return { priceListId: null, priceListName: null, rates: {} };
      }

      const itemClauses = [
        eq(priceListItems.organizationId, organizationId),
        eq(priceListItems.priceListId, link.priceListId),
      ];

      if (productIds && productIds.length > 0) {
        itemClauses.push(inArray(priceListItems.productId, [...new Set(productIds)]));
      }

      const rows = await tx
        .select({ productId: priceListItems.productId, customPriceMinor: priceListItems.customPriceMinor })
        .from(priceListItems)
        .where(and(...itemClauses));

      const rates: Record<string, number> = {};

      for (const r of rows) {
        rates[r.productId] = minorToNumber(r.customPriceMinor);
      }

      return { priceListId: link.priceListId, priceListName: link.priceListName, rates };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
