import { and, asc, desc, eq, ilike, inArray } from 'drizzle-orm';
import { defaultSalesDiscountBps } from '@tezaccount/accounting-core';
import { customers, products, withTenantTx, type TezAccountDb, type TezAccountTx } from '@tezaccount/db';
import { NotFoundError } from '../../infra/errors.js';
import { resolvePriceOverridesTx, serializeRatesMap } from '../inventory/price-lists-helpers.js';

export async function selectPosCustomerTx(tx: TezAccountTx, organizationId: string, customerId?: string) {
  const [customer] = await tx
    .select()
    .from(customers)
    .where(and(eq(customers.organizationId, organizationId), customerId ? eq(customers.id, customerId) : undefined))
    .orderBy(desc(ilike(customers.businessName, '%walk-in%')), asc(customers.accountNumber), asc(customers.id))
    .limit(1);

  if (!customer) {
    throw new NotFoundError('No customer available for POS checkout');
  }

  return customer;
}

export async function getPosCustomerPrices(
  db: TezAccountDb,
  organizationId: string,
  customerId?: string,
  productIds?: string[],
  priceListId?: string | null
) {
  return withTenantTx(db, organizationId, async (tx) => {
    const customer = await selectPosCustomerTx(tx, organizationId, customerId);
    const resolved = await resolvePriceOverridesTx(tx, { organizationId, customerId: customer.id, priceListId, productIds });
    const rows = productIds?.length
      ? await tx.select({ id: products.id, name: products.name, retail: products.salePriceMinor, discount: products.itemDiscountBps })
        .from(products)
        .where(and(eq(products.organizationId, organizationId), inArray(products.id, productIds)))
      : [];
    const prices: Record<string, { name: string; unitPriceMinor: string; defaultDiscountBps: number }> = {};

    for (const row of rows) {
      const tier = resolved.rates.get(row.id);

      prices[row.id] = {
        name: row.name,
        unitPriceMinor: (tier?.customPriceMinor ?? row.retail).toString(),
        defaultDiscountBps: defaultSalesDiscountBps(customer.defaultDiscountBps, row.discount, tier?.overrideDiscounts),
      };
    }

    return {
      priceListId: resolved.priceListId,
      priceListName: resolved.priceListName,
      rates: serializeRatesMap(resolved.rates),
      prices,
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
