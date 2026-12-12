import { and, desc, eq, gte, lte, or, sql } from 'drizzle-orm';
import { idempotencyKeys as events, salesOrders as orders, withTenantTx, type TezAccountDb, type TezAccountTx } from '@tezaccount/db';
import { currentRequestBranchId } from '../../infra/request-branch.js';

interface ShopifyFilters {
  q?: string;
  status?: string;
  fromDate?: string;
  toDate?: string;
  limit: number;
  offset: number;
}

function successfulImports(tx: TezAccountTx, organizationId: string) {
  const orderId = sql<string>`${events.responseJson} ->> 'id'`;
  const shopifyNumber = sql<string>`substring(${events.idempotencyKey} from 9)`;

  return tx.select({
    orderId: orderId.as('order_id'),
    salesNumber: sql<string>`${events.responseJson} ->> 'docNumber'`.as('sales_number'),
    shopifyNumber: shopifyNumber.as('shopify_number'),
    receivedAt: events.createdAt,
    links: sql<number>`count(*) over (partition by ${orderId})`.as('links'),
  }).from(events).where(and(
    eq(events.organizationId, organizationId),
    eq(events.scope, 'POST:/api/public/webhooks/shopify'),
    eq(events.statusCode, 201),
    sql`${events.responseJson} ->> 'docType' = 'SO'`,
    sql`left(${events.idempotencyKey}, 8) = 'shopify:'`,
    sql`length(${shopifyNumber}) between 1 and 64 and ${shopifyNumber} ~ '[^[:space:]]'`
  )).as('shopify_imports');
}

export function queryShopifyOrders(db: TezAccountDb, organizationId: string, filters: ShopifyFilters) {
  return withTenantTx(db, organizationId, async tx => {
    const branchId = currentRequestBranchId();
    const imports = successfulImports(tx, organizationId);
    const link = and(
      eq(imports.links, 1),
      sql`${orders.id}::text = ${imports.orderId}`,
      eq(orders.docNumber, imports.salesNumber)
    );
    const scope = and(
      eq(orders.organizationId, organizationId),
      eq(orders.docType, 'SO'),
      branchId ? eq(orders.branchId, branchId) : undefined,
      filters.fromDate ? gte(orders.docDate, filters.fromDate) : undefined,
      filters.toDate ? lte(orders.docDate, filters.toDate) : undefined,
      filters.q ? or(
        sql`strpos(lower(${imports.shopifyNumber}), lower(${filters.q})) > 0`,
        sql`strpos(lower(${orders.docNumber}), lower(${filters.q})) > 0`
      ) : undefined
    );
    const groups = await tx.select({
      status: orders.status, currencyCode: orders.currencyCode,
      count: sql<number>`count(*)::int`, totalMinor: sql<string>`sum(${orders.totalMinor})::text`,
    }).from(orders).innerJoin(imports, link).where(scope)
      .groupBy(orders.status, orders.currencyCode).orderBy(orders.status, orders.currencyCode);
    const summary = groups.filter(group => !filters.status || group.status === filters.status);
    const rows = await tx.select({
      docNumber: orders.docNumber, docDate: orders.docDate,
      shopifyNumber: imports.shopifyNumber, receivedAt: imports.receivedAt,
      status: orders.status, currencyCode: orders.currencyCode, totalMinor: orders.totalMinor,
    }).from(orders).innerJoin(imports, link)
      .where(and(scope, filters.status ? eq(orders.status, filters.status) : undefined))
      .orderBy(desc(orders.docDate), desc(imports.receivedAt), orders.id)
      .limit(filters.limit).offset(filters.offset);

    return {
      statuses: [...new Set(groups.map(group => group.status))],
      total: summary.reduce((sum, group) => sum + group.count, 0),
      summary,
      rows: rows.map(row => ({
        docNumber: row.docNumber, docDate: row.docDate,
        shopifyNumber: row.shopifyNumber, receivedAt: row.receivedAt.toISOString(),
        status: row.status, currencyCode: row.currencyCode, totalMinor: row.totalMinor.toString(),
      })),
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
