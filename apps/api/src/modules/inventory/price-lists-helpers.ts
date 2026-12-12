import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  customers,
  priceListCustomers,
  priceListItems,
  priceLists,
  products,
  type TezAccountTx,
} from '@tezaccount/db';
import { toMinor } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';

export {
  serializeRatesMap,
  getPriceListRatesById,
  lookupCustomerPriceOverridesTx,
  resolvePriceOverridesTx,
  type ResolvedPriceOverrides,
  type ResolvedPriceRate,
} from './price-lists-resolution.helper.js';

export interface PriceListSummaryDto {
  id: string;
  name: string;
  isDefault: boolean;
}

export async function upsertPriceListItemsTx(
  tx: TezAccountTx,
  organizationId: string,
  priceListId: string,
  items: Array<{ productId: string; customPriceMajor: string | number; overrideDiscounts: boolean }>
) {
  const byProduct = new Map<string, typeof priceListItems.$inferInsert>();
  const updatedAt = new Date();

  for (const item of items) {
    const customPriceMinor = toMinor(item.customPriceMajor);

    if (customPriceMinor <= 0n) {
      throw new DomainError('Price list rate must be strictly greater than zero', 400, 'POSITIVE_PRICE_REQUIRED');
    }

    const productId = item.productId.toLowerCase();

    byProduct.set(productId, { organizationId, priceListId, productId, customPriceMinor, overrideDiscounts: item.overrideDiscounts, updatedAt });
  }

  if (!byProduct.size) {
    return 0;
  }

  const ids = [...byProduct.keys()];
  const validProds = await tx
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.organizationId, organizationId), inArray(products.id, ids)));

  if (validProds.length !== ids.length) {
    throw new NotFoundError('One or more products were not found in this organization');
  }

  const rows = Array.from(byProduct.values()).sort((a, b) => a.productId.localeCompare(b.productId));

  await tx.insert(priceListItems).values(rows).onConflictDoUpdate({
    target: [priceListItems.organizationId, priceListItems.priceListId, priceListItems.productId],
    set: { customPriceMinor: sql`excluded.custom_price_minor`, overrideDiscounts: sql`excluded.override_discounts`, updatedAt },
  });

  return rows.length;
}

export async function replacePriceListCustomersTx(
  tx: TezAccountTx,
  organizationId: string,
  priceListId: string,
  customerIds: string[],
  scopeCustomerIds?: string[]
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
    .where(and(
      eq(priceListCustomers.organizationId, organizationId),
      eq(priceListCustomers.priceListId, priceListId),
      scopeCustomerIds ? inArray(priceListCustomers.customerId, scopeCustomerIds) : undefined
    ));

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

export async function setCustomerPriceListTx(
  tx: TezAccountTx,
  organizationId: string,
  customerId: string,
  priceListId: string | null
): Promise<void> {
  if (priceListId === null) {
    await tx
      .delete(priceListCustomers)
      .where(and(eq(priceListCustomers.organizationId, organizationId), eq(priceListCustomers.customerId, customerId)));

    return;
  }

  const [pl] = await tx
    .select({ id: priceLists.id, status: priceLists.status })
    .from(priceLists)
    .where(and(eq(priceLists.id, priceListId), eq(priceLists.organizationId, organizationId)))
    .limit(1);

  if (!pl) {
    throw new NotFoundError('Price list not found');
  }

  if (pl.status !== 'active') {
    throw new DomainError('Cannot assign an archived price list to a customer', 400, 'ARCHIVED_PRICE_LIST');
  }

  await tx
    .insert(priceListCustomers)
    .values({ organizationId, priceListId, customerId, assignedAt: new Date() })
    .onConflictDoUpdate({
      target: [priceListCustomers.organizationId, priceListCustomers.customerId],
      set: { priceListId, assignedAt: new Date() },
    });
}

export async function listActivePriceListsSummaryTx(
  tx: TezAccountTx,
  organizationId: string
): Promise<PriceListSummaryDto[]> {
  return tx
    .select({ id: priceLists.id, name: priceLists.name, isDefault: priceLists.isDefault })
    .from(priceLists)
    .where(and(eq(priceLists.organizationId, organizationId), eq(priceLists.status, 'active')))
    .orderBy(desc(priceLists.isDefault), asc(priceLists.name));
}

export async function getCustomerPriceListMapTx(
  tx: TezAccountTx,
  organizationId: string,
  customerIds: string[]
): Promise<Map<string, string>> {
  if (customerIds.length === 0) {
    return new Map();
  }

  const rows = await tx
    .select({ customerId: priceListCustomers.customerId, priceListId: priceListCustomers.priceListId })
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
        inArray(priceListCustomers.customerId, customerIds)
      )
    );

  return new Map(rows.map((r) => [r.customerId, r.priceListId]));
}
