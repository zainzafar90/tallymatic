import { and, asc, eq, sql } from 'drizzle-orm';
import {
  accounts, businessUnits, categories, customers,
  products, suppliers, uoms, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { buildAllowlistedOrder, type SortDirection } from '../../infra/list-sort.helper.js';
import { partySearchSql } from './party-search.helper.js';
import { canActorViewPublicKhata } from '../../infra/tenant-context.js';
import { getCustomerPriceListMapTx, listActivePriceListsSummaryTx } from '../inventory/price-lists-helpers.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { listMasterProductsTx } from './master-products.query.js';
import {
  assertMastersReadAccess,
  canReadBanks,
  canReadCustomers,
  canReadProducts,
  canReadSuppliers,
  canReadUnits,
  type MastersActorContext,
} from './masters-access.helper.js';
import {
  buildMastersCategoryTree,
  serializeBusinessUnit,
  serializeCustomer,
  serializeProduct,
  serializeSupplier,
} from './masters-serializers.helper.js';

export { serializeBusinessUnit, serializeCustomer, serializeProduct, serializeSupplier };

export interface MastersOverviewOptions {
  limit?: number;
  offset?: number;
  q?: string;
  stockFilter?: 'all' | 'in_stock' | 'low_stock' | 'out_of_stock' | 'oversold';
  recordStatus?: 'active' | 'inactive' | 'all';
  minAmount?: string;
  maxAmount?: string;
  categoryId?: string;
  businessUnitId?: string;
  customerId?: string;
  supplierId?: string;
  slim?: boolean;
  entity?: 'customers' | 'suppliers' | 'products';
  sortBy?: string;
  sortDir?: SortDirection;
}

export function listCategoryOptions(db: TezAccountDb, organizationId: string, actor: MastersActorContext) {
  assertMastersReadAccess(actor, 'products');

  return withTenantTx(db, organizationId, async (tx) => ({
    categories: await tx.select({
      id: categories.id, name: categories.name, parentId: categories.parentId,
      path: categories.path, depth: categories.depth, status: categories.status,
    }).from(categories).where(eq(categories.organizationId, organizationId)).orderBy(asc(categories.name), asc(categories.id)),
  }), { accessMode: 'read only' });
}

export async function getMastersOverview(
  db: TezAccountDb,
  organizationId: string,
  actor?: MastersActorContext,
  opts?: MastersOverviewOptions
) {
  const limit = opts?.limit !== undefined ? Math.min(Math.max(opts.limit, 1), 500) : undefined;
  const offset = Math.max(opts?.offset ?? 0, 0);
  const q = (opts?.q ?? '').trim();
  const targetEntity = opts?.entity;

  assertMastersReadAccess(actor, targetEntity);

  const allowCustomers = canReadCustomers(actor);
  const allowSuppliers = canReadSuppliers(actor);
  const partyEditor = opts?.slim && (targetEntity === 'customers' || targetEntity === 'suppliers');
  const allowProducts = (!targetEntity || targetEntity === 'products') && canReadProducts(actor);
  const allowUnits = (!targetEntity || targetEntity === 'products') && canReadUnits(actor);
  const allowBanks = !targetEntity && canReadBanks(actor);
  const loadCustomers = allowCustomers && (!targetEntity || targetEntity === 'customers') && (!partyEditor || Boolean(opts?.customerId));
  const loadSuppliers = allowSuppliers && (!targetEntity || targetEntity === 'suppliers') && (!partyEditor || Boolean(opts?.supplierId));

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const hideCost = actor && allowProducts
        ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
        : false;
      const status = opts?.recordStatus && opts.recordStatus !== 'all' ? opts.recordStatus : undefined;
      const custWhere = and(
        eq(customers.organizationId, organizationId), partySearchSql(customers, q),
        status ? eq(customers.status, status) : undefined,
        opts?.customerId ? eq(customers.id, opts.customerId) : undefined
      );
      const supWhere = and(
        eq(suppliers.organizationId, organizationId), partySearchSql(suppliers, q),
        status ? eq(suppliers.status, status) : undefined,
        opts?.supplierId ? eq(suppliers.id, opts.supplierId) : undefined
      );
      const custOrder = buildAllowlistedOrder({
        map: { code: customers.accountNumber, name: customers.businessName, creditLimit: customers.creditLimitMinor, status: customers.status, createdAt: customers.createdAt },
        sortBy: targetEntity === 'customers' ? opts?.sortBy : undefined, sortDir: opts?.sortDir,
        fallback: [asc(customers.businessName), asc(customers.id)], tieBreaker: customers.id,
      });
      const supOrder = buildAllowlistedOrder({
        map: { code: suppliers.accountNumber, name: suppliers.businessName, status: suppliers.status, createdAt: suppliers.createdAt },
        sortBy: targetEntity === 'suppliers' ? opts?.sortBy : undefined, sortDir: opts?.sortDir,
        fallback: [asc(suppliers.businessName), asc(suppliers.id)], tieBreaker: suppliers.id,
      });
      const custQ = tx.select().from(customers).where(custWhere).orderBy(...custOrder);
      const supQ = tx.select().from(suppliers).where(supWhere).orderBy(...supOrder);
      const pagedCustQ = limit !== undefined ? custQ.limit(limit).offset(offset) : custQ;
      const pagedSupQ = limit !== undefined ? supQ.limit(limit).offset(offset) : supQ;

      const [customerRows, supplierRows, productRows, unitRows, accountRows, uomRows, categoryRows, catCountRows, priceLists, [custCnt], [supCnt]] = await Promise.all([
        loadCustomers ? pagedCustQ : Promise.resolve([]),
        loadSuppliers ? pagedSupQ : Promise.resolve([]),
        allowProducts
          ? listMasterProductsTx(tx, organizationId, hideCost, { ...opts, limit, offset })
          : Promise.resolve({ rows: [], total: 0 }),
        allowUnits ? tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)).orderBy(asc(businessUnits.priorityRank), asc(businessUnits.name)) : Promise.resolve([]),
        allowBanks ? tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)).orderBy(asc(accounts.code)) : Promise.resolve([]),
        allowProducts ? tx.select().from(uoms).where(eq(uoms.organizationId, organizationId)).orderBy(asc(uoms.code)) : Promise.resolve([]),
        allowProducts ? tx.select().from(categories).where(eq(categories.organizationId, organizationId)).orderBy(asc(categories.name)) : Promise.resolve([]),
        allowProducts
          ? tx
              .select({ categoryId: products.categoryId, cnt: sql<number>`COUNT(*)::int` })
              .from(products)
              .where(and(eq(products.organizationId, organizationId), sql`${products.categoryId} IS NOT NULL`))
              .groupBy(products.categoryId)
          : Promise.resolve([]),
        allowCustomers && (!targetEntity || targetEntity === 'customers') ? listActivePriceListsSummaryTx(tx, organizationId) : Promise.resolve([]),
        loadCustomers && limit !== undefined ? tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(customers).where(custWhere) : Promise.resolve([]),
        loadSuppliers && limit !== undefined ? tx.select({ cnt: sql<number>`COUNT(*)::int` }).from(suppliers).where(supWhere) : Promise.resolve([]),
      ]);

      const custPriceMap = customerRows.length > 0
        ? await getCustomerPriceListMapTx(tx, organizationId, customerRows.map((c) => c.id))
        : new Map<string, string>();
      const orderedCategories = buildMastersCategoryTree(categoryRows, catCountRows);
      const hideTokens = !canActorViewPublicKhata(actor);
      const bankAccounts = accountRows
        .filter((acct) => acct.isBankOrCash && acct.status === 'active')
        .map((acct) => ({ id: acct.id, code: acct.code, name: acct.name, allowPaymentReceipt: acct.allowPaymentReceipt }));

      return {
        totals: {
          products: productRows.total,
          customers: custCnt?.cnt ?? customerRows.length,
          suppliers: supCnt?.cnt ?? supplierRows.length,
        },
        customers: customerRows.map((c) => serializeCustomer(c, hideTokens, custPriceMap.get(c.id) ?? null)),
        suppliers: supplierRows.map(serializeSupplier),
        products: productRows.rows,
        businessUnits: unitRows.map(serializeBusinessUnit),
        bankAccounts,
        uoms: uomRows.map((uom) => ({ id: uom.id, code: uom.code, name: uom.name })),
        categories: orderedCategories,
        priceLists,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
