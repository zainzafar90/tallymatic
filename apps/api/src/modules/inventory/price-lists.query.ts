import { and, asc, count, eq, ilike, isNotNull, or } from 'drizzle-orm';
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
import { minorToDecimalString } from '@tezaccount/shared';
import { NotFoundError } from '../../infra/errors.js';
import { escapeLikeToken } from '../../infra/pagination.helper.js';
import { listActivePriceListsSummaryTx } from './price-lists-helpers.js';

interface PriceListPage {
  limit: number;
  offset: number;
  q?: string;
}

const snapshot = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

function priceListSummary(tx: TezAccountTx, organizationId: string) {
  return {
    id: priceLists.id,
    name: priceLists.name,
    description: priceLists.description,
    isDefault: priceLists.isDefault,
    status: priceLists.status,
    productCount: tx.$count(priceListItems, and(
      eq(priceListItems.organizationId, organizationId),
      eq(priceListItems.priceListId, priceLists.id)
    )),
    customerCount: tx.$count(priceListCustomers, and(
      eq(priceListCustomers.organizationId, organizationId),
      eq(priceListCustomers.priceListId, priceLists.id)
    )),
  };
}

async function requirePriceList(tx: TezAccountTx, organizationId: string, priceListId: string) {
  const [list] = await tx.select({ name: priceLists.name }).from(priceLists)
    .where(and(eq(priceLists.organizationId, organizationId), eq(priceLists.id, priceListId)));

  if (!list) {
    throw new NotFoundError('Price list not found');
  }

  return list;
}

export function getPriceListOptions(db: TezAccountDb, organizationId: string) {
  return withTenantTx(db, organizationId, async (tx) => ({
    priceLists: await listActivePriceListsSummaryTx(tx, organizationId),
  }), snapshot);
}

export function getPriceListsOverview(db: TezAccountDb, organizationId: string, page: PriceListPage & { selectedId?: string }) {
  return withTenantTx(db, organizationId, async (tx) => {
    const tenant = eq(priceLists.organizationId, organizationId);
    const where = and(tenant, page.q ? ilike(priceLists.name, `%${escapeLikeToken(page.q)}%`) : undefined);
    const summary = priceListSummary(tx, organizationId);
    const rows = await tx.select(summary).from(priceLists).where(where)
      .orderBy(asc(priceLists.name), asc(priceLists.id)).limit(page.limit).offset(page.offset);
    const total = await tx.$count(priceLists, where);
    let selected = rows.find((list) => list.id === page.selectedId);

    if (page.selectedId && !selected) {
      [selected] = await tx.select(summary).from(priceLists).where(and(tenant, eq(priceLists.id, page.selectedId)));
    }

    return { priceLists: rows, total, selected: page.selectedId ? selected ?? null : rows[0] ?? null };
  }, snapshot);
}

export function getPriceListProducts(
  db: TezAccountDb, organizationId: string, priceListId: string, page: PriceListPage & { customOnly?: string }
) {
  return withTenantTx(db, organizationId, async (tx) => {
    await requirePriceList(tx, organizationId, priceListId);

    const needle = page.q ? `%${escapeLikeToken(page.q)}%` : null;
    const match = and(
      eq(priceListItems.organizationId, organizationId),
      eq(priceListItems.priceListId, priceListId),
      eq(priceListItems.productId, products.id)
    );
    const where = and(
      eq(products.organizationId, organizationId),
      needle ? or(ilike(products.name, needle), ilike(products.code, needle)) : undefined,
      page.customOnly === '1' ? isNotNull(priceListItems.id) : undefined
    );
    const rows = await tx.select({
      id: products.id, name: products.name, code: products.code, salePriceMinor: products.salePriceMinor,
      customPriceMinor: priceListItems.customPriceMinor, overrideDiscounts: priceListItems.overrideDiscounts,
    }).from(products).leftJoin(priceListItems, match).where(where)
      .orderBy(asc(products.code), asc(products.id)).limit(page.limit).offset(page.offset);
    const [aggregate] = await tx.select({ total: count() }).from(products).leftJoin(priceListItems, match).where(where);

    return {
      total: aggregate?.total ?? 0,
      products: rows.map((row) => ({
        id: row.id, code: row.code, name: row.name,
        salePrice: minorToDecimalString(row.salePriceMinor),
        customPrice: row.customPriceMinor === null ? null : minorToDecimalString(row.customPriceMinor),
        overrideDiscounts: row.overrideDiscounts,
      })),
    };
  }, snapshot);
}

export function getPriceListCustomers(db: TezAccountDb, organizationId: string, priceListId: string, page: PriceListPage) {
  return withTenantTx(db, organizationId, async (tx) => {
    await requirePriceList(tx, organizationId, priceListId);

    const needle = page.q ? `%${escapeLikeToken(page.q)}%` : null;
    const where = and(
      eq(customers.organizationId, organizationId),
      needle ? or(ilike(customers.businessName, needle), ilike(customers.accountNumber, needle)) : undefined
    );
    const rows = await tx.select({
      id: customers.id, name: customers.businessName, accountNumber: customers.accountNumber,
      assigned: isNotNull(priceListCustomers.customerId),
    }).from(customers).leftJoin(priceListCustomers, and(
      eq(priceListCustomers.organizationId, organizationId),
      eq(priceListCustomers.priceListId, priceListId),
      eq(priceListCustomers.customerId, customers.id)
    )).where(where).orderBy(asc(customers.businessName), asc(customers.id)).limit(page.limit).offset(page.offset);
    const total = await tx.$count(customers, where);

    return { customers: rows, total };
  }, snapshot);
}

export function getPriceListExport(db: TezAccountDb, organizationId: string, priceListId: string) {
  return withTenantTx(db, organizationId, async (tx) => {
    const { name } = await requirePriceList(tx, organizationId, priceListId);
    const rows = await tx.select({
      code: products.code, name: products.name, salePriceMinor: products.salePriceMinor,
      customPriceMinor: priceListItems.customPriceMinor, overrideDiscounts: priceListItems.overrideDiscounts,
    }).from(priceListItems)
      .innerJoin(products, and(eq(products.id, priceListItems.productId), eq(products.organizationId, organizationId)))
      .where(and(eq(priceListItems.organizationId, organizationId), eq(priceListItems.priceListId, priceListId)))
      .orderBy(asc(products.code), asc(products.id));

    return {
      name,
      items: rows.map((row) => ({
        code: row.code,
        name: row.name,
        basePrice: minorToDecimalString(row.salePriceMinor),
        customPrice: minorToDecimalString(row.customPriceMinor),
        overrideDiscounts: row.overrideDiscounts ? 'Yes' : 'No',
      })),
    };
  }, snapshot);
}
