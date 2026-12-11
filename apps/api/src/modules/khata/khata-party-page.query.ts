import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { invoiceUnitSlices, salesInvoices, type TezAccountTx } from '@tezaccount/db';
import { buildSearchTextTokenSql } from '../../infra/pagination.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export interface KhataPartyPageOpts {
  organizationId: string;
  q: string;
  showZero: boolean;
  limit: number;
  offset: number;
}

export interface KhataPartyPage {
  ids: string[];
  total: number;
  balanceMinor: bigint;
}

interface PageRow extends Record<string, unknown> {
  id: string;
}

interface TotalsRow extends Record<string, unknown> {
  total: string;
  balance_total: string;
}

/* Sort and zero-filter run here, before limit/offset. */
export async function queryKhataPartyPageTx(tx: TezAccountTx, opts: KhataPartyPageOpts): Promise<KhataPartyPage> {
  const search = buildSearchTextTokenSql(opts.q, 'c.search_text') ?? sql`TRUE`;
  const includeZero = opts.showZero || opts.q.length > 0;
  const zeroFilter = includeZero ? sql`TRUE` : sql`COALESCE(b.bal, 0) <> 0`;
  const filteredSql = sql`
    WITH bal AS (
      SELECT jl.party_id, SUM(jl.debit_base_minor - jl.credit_base_minor) AS bal
      FROM journal_lines jl
      INNER JOIN journal_entries je ON je.id = jl.journal_entry_id
      INNER JOIN accounts a ON a.id = jl.account_id
      WHERE jl.organization_id = ${opts.organizationId}
        AND jl.party_type = 'customer'
        AND a.code IN (${NOMINAL_CODES.DEBTORS}, ${NOMINAL_CODES.CUSTOMER_ADVANCE})
        AND je.status IN ('posted', 'reversed')
      GROUP BY jl.party_id
    ),
    filtered AS (
      SELECT c.id, c.account_number, COALESCE(b.bal, 0) AS bal
      FROM customers c
      LEFT JOIN bal b ON b.party_id = c.id
      WHERE c.organization_id = ${opts.organizationId} AND ${search} AND ${zeroFilter}
    )`;
  const pageRes = await tx.execute<PageRow>(sql`
      ${filteredSql}
      SELECT id FROM filtered
      ORDER BY bal DESC, account_number ASC, id ASC
      LIMIT ${opts.limit} OFFSET ${opts.offset}
  `);
  const totalsRes = await tx.execute<TotalsRow>(sql`
      ${filteredSql}
      SELECT COUNT(*)::text AS total, COALESCE(SUM(bal), 0)::text AS balance_total FROM filtered
  `);
  const totals = totalsRes.rows[0];

  return {
    ids: pageRes.rows.map((r) => r.id),
    total: Number(totals?.total ?? 0),
    balanceMinor: BigInt(totals?.balance_total ?? '0'),
  };
}

export async function queryOpenUnitsByCustomerTx(
  tx: TezAccountTx,
  organizationId: string,
  customerIds: string[]
): Promise<Map<string, Map<string, bigint>>> {
  const byCustomer = new Map<string, Map<string, bigint>>();

  if (customerIds.length === 0) {
    return byCustomer;
  }

  const rows = await tx
    .select({
      customerId: salesInvoices.customerId,
      businessUnitId: invoiceUnitSlices.businessUnitId,
      remaining: sql<string>`COALESCE(SUM(${invoiceUnitSlices.remainingAmountMinor}), 0)::text`,
    })
    .from(invoiceUnitSlices)
    .innerJoin(salesInvoices, eq(invoiceUnitSlices.documentId, salesInvoices.id))
    .where(
      and(
        eq(invoiceUnitSlices.organizationId, organizationId),
        eq(invoiceUnitSlices.documentType, 'SI'),
        gt(invoiceUnitSlices.remainingAmountMinor, 0n),
        eq(salesInvoices.organizationId, organizationId),
        eq(salesInvoices.docType, 'SI'),
        inArray(salesInvoices.status, ['approved', 'partially_paid']),
        inArray(salesInvoices.customerId, customerIds)
      )
    )
    .groupBy(salesInvoices.customerId, invoiceUnitSlices.businessUnitId);

  for (const row of rows) {
    const unitMap = byCustomer.get(row.customerId) ?? new Map<string, bigint>();

    unitMap.set(row.businessUnitId, (unitMap.get(row.businessUnitId) ?? 0n) + BigInt(row.remaining));
    byCustomer.set(row.customerId, unitMap);
  }

  return byCustomer;
}
