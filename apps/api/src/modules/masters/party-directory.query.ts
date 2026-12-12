import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { customers, suppliers, withTenantTx, type TezAccountDb, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { listAmountRange } from '../../infra/list-range.helper.js';
import { buildAllowlistedOrder } from '../../infra/list-sort.helper.js';
import type { ParsedPageQuery } from '../../infra/pagination.helper.js';
import { hasActorPermission } from '../../infra/tenant-context.js';
import { partyBalancesQuery } from '../ledger/party-balances.query.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import type { MastersActorContext } from './masters-access.helper.js';
import { partySearchSql } from './party-search.helper.js';

type DirectoryFilters = Partial<ParsedPageQuery>;

const snapshot = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

async function readDirectoryTx(
  tx: TezAccountTx, organizationId: string, kind: 'customer' | 'supplier', opts: DirectoryFilters, showBalance: boolean
) {
  const customer = kind === 'customer';
  const party = customer ? customers : suppliers;
  const ids = customer ? opts.customerIds : undefined;
  const selected = customer ? opts.customerId : opts.supplierId;
  const scope = and(
    eq(party.organizationId, organizationId),
    selected ? eq(party.id, selected) : undefined,
    ids ? inArray(party.id, ids) : undefined,
    opts.recordStatus && opts.recordStatus !== 'all' ? eq(party.status, opts.recordStatus) : undefined,
    partySearchSql(party, opts.q)
  );
  const candidates = tx.select({ id: party.id }).from(party).where(scope);
  const ledger = partyBalancesQuery(tx, organizationId, kind, undefined, candidates).as('party_ledger');
  const link = showBalance ? eq(ledger.partyId, party.id) : sql`false`;
  const balance = showBalance ? sql`COALESCE(${ledger.balance}, 0)` : sql`0::numeric`;
  const where = and(scope, showBalance ? listAmountRange(balance, opts.minBalance, opts.maxBalance) : undefined);
  const order = buildAllowlistedOrder({
    map: {
      name: party.businessName, code: party.accountNumber, accountNumber: party.accountNumber, phone: party.phone,
      contactName: party.contactName, mobile: party.mobile, email: party.email, termDays: party.termDays,
      status: party.status, createdAt: party.createdAt,
      ...(customer ? { creditLimit: customers.creditLimitMinor } : {}),
      ...(showBalance ? { balance, openBalance: balance, balanceDue: balance } : {}),
    },
    sortBy: opts.sortBy, sortDir: opts.sortDir,
    fallback: [asc(party.businessName), asc(party.id)], tieBreaker: party.id,
  });
  const query = tx.select({
    id: party.id, name: party.businessName, accountNumber: party.accountNumber, phone: party.phone,
    contactName: party.contactName, mobile: party.mobile, email: party.email, status: party.status, termDays: party.termDays,
    credit: customer ? customers.creditLimitMinor : sql<bigint>`0::bigint`,
    discount: customer ? customers.defaultDiscountBps : sql<number>`0`,
    warranty: customer ? sql<null>`NULL` : suppliers.defaultSupplierWarrantyDays,
    balanceMinor: sql<string>`${balance}::text`,
    count: sql<number>`COUNT(*) OVER ()::int`,
    total: sql<string>`SUM(${balance}) OVER ()::text`,
  }).from(party).leftJoin(ledger, link).where(where).orderBy(...order);
  const rows = await (opts.limit ? query.limit(opts.limit).offset(opts.offset ?? 0) : query);
  let summary: { count: number; total: string } | undefined = rows[0];

  if (!summary && opts.offset) {
    [summary] = await tx.select({
      count: sql<number>`COUNT(*)::int`, total: sql<string>`COALESCE(SUM(${balance}), 0)::text`,
    }).from(party).leftJoin(ledger, link).where(where);
  }

  return { rows, count: summary?.count ?? 0, total: BigInt(summary?.total ?? 0) };
}

export function listSalesCustomersRegister(db: TezAccountDb, organizationId: string, opts: DirectoryFilters = {}) {
  return withTenantTx(db, organizationId, async (tx) => {
    const { rows, count, total } = await readDirectoryTx(tx, organizationId, 'customer', opts, true);

    return {
      totalCustomers: count, totalOpenBalance: minorToNumber(total), totalOpenBalanceMinor: total.toString(),
      customers: rows.map((row) => ({
        id: row.id, accountNumber: row.accountNumber, name: row.name, phone: row.phone ?? '',
        contactName: row.contactName, mobile: row.mobile, email: row.email, status: row.status, termDays: row.termDays,
        creditLimit: minorToNumber(row.credit), defaultDiscountPct: row.discount / 100,
        openBalance: minorToNumber(BigInt(row.balanceMinor)), openBalanceMinor: row.balanceMinor,
      })),
    };
  }, snapshot);
}

export function listPurchaseSuppliers(
  db: TezAccountDb, organizationId: string, actor: MastersActorContext, opts: DirectoryFilters
) {
  return withTenantTx(db, organizationId, async (tx) => {
    const permitted = ['supplier_bills', 'supplier_credits', 'supplier_payments'].some((key) => hasActorPermission(actor, key, 'view'));
    const showBalance = permitted && !await isCostHiddenForActorTx(
      tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin
    );
    const { rows, count, total } = await readDirectoryTx(tx, organizationId, 'supplier', { ...opts, limit: opts.limit ?? 50 }, showBalance);

    return {
      totalSuppliers: count, totalPayables: minorToNumber(total), totalPayablesMinor: total.toString(), showBalance,
      suppliers: rows.map((row) => ({
        id: row.id, accountNumber: row.accountNumber, businessName: row.name, phone: row.phone,
        contactName: row.contactName, mobile: row.mobile, email: row.email, status: row.status, termDays: row.termDays,
        defaultSupplierWarrantyDays: row.warranty,
        balanceDue: minorToNumber(BigInt(row.balanceMinor)), balanceDueMinor: row.balanceMinor,
      })),
    };
  }, snapshot);
}
