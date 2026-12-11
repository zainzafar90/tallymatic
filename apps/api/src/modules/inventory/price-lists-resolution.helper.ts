import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  priceListCustomers,
  priceListItems,
  priceLists,
  withTenantTx,
  type TezAccountDb,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber, type MinorUnits } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';

export interface ResolvedPriceRate {
  customPriceMinor: MinorUnits;
  overrideDiscounts: boolean;
}

export interface ResolvedPriceOverrides {
  priceListId: string | null;
  priceListName: string | null;
  rates: Map<string, ResolvedPriceRate>;
}

async function resolveTargetPriceListTx(
  tx: TezAccountTx,
  organizationId: string,
  customerId?: string | null,
  explicitPriceListId?: string | null
): Promise<{ id: string; name: string } | null> {
  if (explicitPriceListId === null) {
    return null;
  }

  if (typeof explicitPriceListId === 'string') {
    const [explicit] = await tx
      .select({ id: priceLists.id, name: priceLists.name, status: priceLists.status })
      .from(priceLists)
      .where(and(eq(priceLists.id, explicitPriceListId), eq(priceLists.organizationId, organizationId)))
      .limit(1);

    if (!explicit) {
      throw new NotFoundError('Price list not found');
    }

    if (explicit.status !== 'active') {
      throw new DomainError('Cannot apply an archived price list', 400, 'ARCHIVED_PRICE_LIST');
    }

    return { id: explicit.id, name: explicit.name };
  }

  if (customerId) {
    const [link] = await tx
      .select({ id: priceLists.id, name: priceLists.name })
      .from(priceListCustomers)
      .innerJoin(
        priceLists,
        and(
          eq(priceLists.id, priceListCustomers.priceListId),
          eq(priceLists.organizationId, organizationId),
          eq(priceLists.status, 'active')
        )
      )
      .where(and(eq(priceListCustomers.organizationId, organizationId), eq(priceListCustomers.customerId, customerId)))
      .limit(1);

    if (link) {
      return link;
    }
  }

  const [orgDefault] = await tx
    .select({ id: priceLists.id, name: priceLists.name })
    .from(priceLists)
    .where(
      and(
        eq(priceLists.organizationId, organizationId),
        eq(priceLists.isDefault, true),
        eq(priceLists.status, 'active')
      )
    )
    .orderBy(asc(priceLists.name))
    .limit(1);

  return orgDefault ?? null;
}

export async function resolvePriceOverridesTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    customerId?: string | null;
    priceListId?: string | null;
    productIds?: string[];
  }
): Promise<ResolvedPriceOverrides> {
  const target = await resolveTargetPriceListTx(tx, params.organizationId, params.customerId, params.priceListId);

  if (!target) {
    return { priceListId: null, priceListName: null, rates: new Map() };
  }

  if (params.productIds && params.productIds.length === 0) {
    return { priceListId: target.id, priceListName: target.name, rates: new Map() };
  }

  const itemClauses = [
    eq(priceListItems.organizationId, params.organizationId),
    eq(priceListItems.priceListId, target.id),
  ];

  if (params.productIds && params.productIds.length > 0) {
    itemClauses.push(inArray(priceListItems.productId, [...new Set(params.productIds)]));
  }

  const rows = await tx.select().from(priceListItems).where(and(...itemClauses));

  return {
    priceListId: target.id,
    priceListName: target.name,
    rates: new Map(
      rows.map((r) => [r.productId, { customPriceMinor: r.customPriceMinor, overrideDiscounts: r.overrideDiscounts }])
    ),
  };
}

export async function lookupCustomerPriceOverridesTx(
  tx: TezAccountTx,
  organizationId: string,
  customerId: string,
  productIds?: string[],
  priceListId?: string | null
): Promise<Map<string, ResolvedPriceRate>> {
  const resolved = await resolvePriceOverridesTx(tx, { organizationId, customerId, priceListId, productIds });

  return resolved.rates;
}

function serializeRatesMap(rates: Map<string, ResolvedPriceRate>): Record<string, number> {
  const out: Record<string, number> = {};

  for (const [productId, rate] of rates) {
    out[productId] = minorToNumber(rate.customPriceMinor);
  }

  return out;
}

export async function getCustomerPriceListRates(
  db: TezAccountDb,
  organizationId: string,
  customerId: string,
  productIds?: string[],
  priceListId?: string | null
): Promise<{ priceListId: string | null; priceListName: string | null; rates: Record<string, number> }> {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const resolved = await resolvePriceOverridesTx(tx, { organizationId, customerId, priceListId, productIds });

      return {
        priceListId: resolved.priceListId,
        priceListName: resolved.priceListName,
        rates: serializeRatesMap(resolved.rates),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export async function getPriceListRatesById(
  db: TezAccountDb,
  organizationId: string,
  priceListId: string,
  productIds?: string[]
): Promise<{ priceListId: string | null; priceListName: string | null; rates: Record<string, number> }> {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const resolved = await resolvePriceOverridesTx(tx, { organizationId, priceListId, productIds });

      return {
        priceListId: resolved.priceListId,
        priceListName: resolved.priceListName,
        rates: serializeRatesMap(resolved.rates),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
