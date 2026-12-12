import { and, eq, gte, ilike, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import {
  customers, journalEntries, organizations, salesInvoices, salesReceipts, supplierBills, supplierPayments, suppliers,
  withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { TRADE_KINDS, type TradeArea, type TradeKind, type TradeRegister, type TradeRow } from '@tezaccount/shared';
import { DomainError, ForbiddenError } from '../../infra/errors.js';
import { listAmountRange, listDocumentReference, listNumberRange } from '../../infra/list-range.helper.js';
import { escapeLikeToken } from '../../infra/pagination.helper.js';
import { currentRequestBranchId } from '../../infra/request-branch.js';
import { hasActorPermission, type AuthenticatedContext } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { masterFieldFilter } from '../reports/master-field-filter.js';
import { salesCreditRemaining } from '../sales/sales-document-balance.js';
import type { TradeFilters } from './trade-register-input.js';

export const TRADE_RESOURCES: Record<TradeKind, string> = {
  SI: 'sales_invoices', SC: 'sales_credits', SR: 'tranche_receipts',
  VI: 'supplier_bills', VC: 'supplier_credits', VP: 'supplier_payments', VPW: 'supplier_payments',
};

const paymentSource = {
  table: supplierPayments, date: supplierPayments.paymentDate, number: supplierPayments.voucherNo,
  total: supplierPayments.totalSettledMinor, remaining: supplierPayments.unallocatedMinor,
};

const sources = {
  SI: { table: salesInvoices, date: salesInvoices.invoiceDate, number: salesInvoices.invoiceNumber,
    total: salesInvoices.totalMinor, remaining: salesInvoices.balanceDueMinor },
  SC: { table: salesInvoices, date: salesInvoices.invoiceDate, number: salesInvoices.invoiceNumber,
    total: salesInvoices.totalMinor, remaining: salesCreditRemaining },
  SR: { table: salesReceipts, date: salesReceipts.receiptDate, number: salesReceipts.voucherNo,
    total: salesReceipts.totalSettledMinor, remaining: salesReceipts.unallocatedMinor },
  VI: { table: supplierBills, date: supplierBills.billDate, number: supplierBills.billNumber,
    total: supplierBills.totalMinor, remaining: supplierBills.balanceDueMinor },
  VC: { table: supplierBills, date: supplierBills.billDate, number: supplierBills.billNumber,
    total: supplierBills.totalMinor, remaining: supplierBills.balanceDueMinor },
  VP: paymentSource, VPW: paymentSource,
};

function branchFilter(table: typeof sources[TradeKind]['table'], org: string) {
  const branch = currentRequestBranchId();

  if (!branch) {
    return undefined;
  }

  return 'branchId' in table ? eq(table.branchId, branch) : sql`exists (
    select 1 from ${journalEntries} where ${journalEntries.id} = ${table.journalEntryId}
      and ${journalEntries.organizationId} = ${org} and ${journalEntries.branchId} = ${branch}
  )`;
}

function sourceRows(kind: TradeKind, org: string, currency: string, hideCost: boolean, showDirectory: boolean, filters: TradeFilters) {
  const { table, date, number, total, remaining } = sources[kind];
  const party = 'customerId' in table ? customers : suppliers;
  const partyId = 'customerId' in table ? table.customerId : table.supplierId;
  const documentCurrency = 'supplierId' in table ? table.currencyCode : sql`${currency}::text`;
  const outstanding = sql`case when ${table.status} <> 'voided' then ${remaining} end`;
  const match = filters.q && '%' + escapeLikeToken(filters.q) + '%';
  const search = match ? or(
    ilike(number, match), ilike(table.reference, match), ilike(party.accountNumber, match),
    ilike(party.businessName, match),
    showDirectory ? or(ilike(party.mobile, match), ilike(party.phone, match)) : undefined
  ) : undefined;
  const where = and(
    eq(table.organizationId, org), eq(table.docType, kind), branchFilter(table, org), search,
    filters.status && eq(table.status, filters.status),
    filters.partyIds && inArray(partyId, filters.partyIds),
    masterFieldFilter(party.customFields, filters),
    filters.dateFrom ? gte(date, filters.dateFrom) : undefined,
    filters.dateTo ? lte(date, filters.dateTo) : undefined,
    listDocumentReference(table.reference, filters.docNo),
    listNumberRange(number, filters.numberFrom, filters.numberTo),
    listAmountRange(total, filters.minAmount, filters.maxAmount),
    listAmountRange(outstanding, filters.minBalance, filters.maxBalance)
  );

  return sql`select ${table.id} as id, ${date} as date, ${table.createdAt} as created,
    ${table.docType} as kind, ${number} as number, ${table.reference} as reference,
    ${party.businessName} as party, ${party.accountNumber} as account, ${table.status} as status,
    ${documentCurrency} as currency, ${hideCost ? sql`null::bigint` : total} as total,
    ${hideCost ? sql`null::bigint` : outstanding} as remaining
    from ${table} join ${party} on ${party.id} = ${partyId} and ${party.organizationId} = ${table.organizationId}
    where ${where}`;
}

function pageQuery(rows: SQL, filters: TradeFilters) {
  const order = sql`${sql.identifier(filters.sortBy)} ${filters.sortDir === 'desc' ? sql`desc` : sql`asc`} nulls last`;

  return sql`with documents as not materialized (${rows})
    select id, date, kind, number, reference, party, account, status, currency,
      total::text as "totalMinor", remaining::text as "remainingMinor"
    from documents order by ${order}, created desc, kind, id desc
    limit ${filters.limit} offset ${filters.offset}`;
}

export async function readTradeRegister(
  db: TezAccountDb, actor: AuthenticatedContext, area: TradeArea, filters: TradeFilters
): Promise<TradeRegister> {
  const org = actor.organizationId;
  const canRead = (key: string) => hasActorPermission(actor, key, 'view');
  const kinds = TRADE_KINDS[area].filter(kind => canRead(TRADE_RESOURCES[kind]));
  const showDirectory = canRead(area === 'sales' ? 'customers' : 'suppliers');

  if (!kinds.length || (filters.masterFields || filters.partyIds) && !showDirectory) {
    throw new ForbiddenError('Register access denied');
  }

  if (filters.kind && !kinds.includes(filters.kind)) {
    throw new DomainError('Unavailable document type');
  }

  return withTenantTx(db, org, async tx => {
    const hideCost = area === 'purchases' && await isCostHiddenForActorTx(
      tx, org, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin
    );
    const amountFilter = filters.minAmount ?? filters.maxAmount ?? filters.minBalance ?? filters.maxBalance;

    if (hideCost && (amountFilter !== undefined || filters.sortBy === 'total' || filters.sortBy === 'remaining')) {
      throw new ForbiddenError('Amounts are hidden');
    }

    const [organization] = await tx.select({ currency: organizations.baseCurrency }).from(organizations).where(eq(organizations.id, org));

    if (!organization) {
      throw new ForbiddenError('Organization unavailable');
    }

    const currency = organization.currency;
    const selected = filters.kind ? [filters.kind] : kinds;
    const rows = sql.join(selected.map(kind => sourceRows(kind, org, currency, hideCost, showDirectory, filters)), sql` union all `);
    const counts = await tx.execute<{ count: number }>(sql`select count(*)::int as count from (${rows}) documents`);
    const page = await tx.execute<TradeRow & Record<string, unknown>>(pageQuery(rows, filters));

    return { rows: page.rows, count: counts.rows[0]?.count ?? 0, kinds, currency, hideCost };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}

export function tradeFieldOptions(db: TezAccountDb, org: string, area: TradeArea) {
  const party = area === 'sales' ? customers : suppliers;

  return withTenantTx(db, org, async tx => {
    const result = await tx.execute<{ slot: number; choices: string[] }>(sql`
      select position::int as slot, array_agg(distinct item order by item) as choices
      from ${party} cross join lateral unnest(${party.customFields}) with ordinality as fields(item, position)
      where ${party.organizationId} = ${org} and item <> '' and position <= 4 group by position
    `);

    return [1, 2, 3, 4].map(index => result.rows.find(r => r.slot === index)?.choices ?? []);
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
