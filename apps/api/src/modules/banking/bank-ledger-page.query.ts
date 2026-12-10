import { sql } from 'drizzle-orm';
import type { TallymaticTx } from '@tallymatic/db';

export interface BankLedgerPageParams {
  organizationId: string;
  accountId: string;
  fromDate?: string;
  toDate?: string;
  limit: number;
  offset: number;
  hiddenEntryIds: string[];
  useTxnAmounts?: boolean;
}

export interface BankLedgerPageRow {
  id: string;
  entryDate: string;
  voucherType: string;
  voucherNo: string;
  reference: string | null;
  description: string | null;
  memo: string | null;
  debitMinor: bigint;
  creditMinor: bigint;
  runningMinor: bigint;
}

export interface BankLedgerPage {
  rows: BankLedgerPageRow[];
  totalRows: number;
  totalInMinor: bigint;
  totalOutMinor: bigint;
  openingMinor: bigint;
  closingMinor: bigint;
  endingMinor: bigint;
}

interface PageSqlRow extends Record<string, unknown> {
  id: string;
  entry_date: string;
  voucher_type: string;
  voucher_no: string;
  reference: string | null;
  description: string | null;
  memo: string | null;
  debit: string;
  credit: string;
  running: string;
}

interface AggSqlRow extends Record<string, unknown> {
  total_rows: string;
  total_in: string;
  total_out: string;
  base_opening: string;
  range_net: string;
  older_net: string;
  page_net: string;
}

function visibleLinesSql(p: BankLedgerPageParams) {
  const hidden = p.hiddenEntryIds.length > 0
    ? sql`AND je.id NOT IN (${sql.join(p.hiddenEntryIds.map((id) => sql`${id}`), sql`, `)})`
    : sql``;
  const debitCol = p.useTxnAmounts ? sql`jl.debit_txn_minor` : sql`jl.debit_base_minor`;
  const creditCol = p.useTxnAmounts ? sql`jl.credit_txn_minor` : sql`jl.credit_base_minor`;
  const nonZeroTxn = p.useTxnAmounts ? sql`AND (jl.debit_txn_minor <> 0 OR jl.credit_txn_minor <> 0)` : sql``;

  return sql`
    SELECT jl.id, je.entry_date, je.voucher_type, je.voucher_no, je.reference, jl.description, je.memo,
      ${debitCol} AS debit, ${creditCol} AS credit,
      ${debitCol} - ${creditCol} AS net,
      SUM(${debitCol} - ${creditCol})
        OVER (ORDER BY je.entry_date, je.created_at, jl.line_no, jl.id) AS running,
      ROW_NUMBER() OVER (ORDER BY je.entry_date, je.created_at, jl.line_no, jl.id) AS seq
    FROM journal_lines jl
    INNER JOIN journal_entries je ON je.id = jl.journal_entry_id
    WHERE jl.organization_id = ${p.organizationId} AND jl.account_id = ${p.accountId}
      AND je.status IN ('posted', 'reversed') ${nonZeroTxn} ${hidden}`;
}

function rangeSql(p: BankLedgerPageParams) {
  const from = p.fromDate ? sql`AND entry_date >= ${p.fromDate}` : sql``;
  const to = p.toDate ? sql`AND entry_date <= ${p.toDate}` : sql``;

  return sql`WHERE TRUE ${from} ${to}`;
}

/* Ledger pages count from the newest row; offset skips newest rows. */
export async function queryBankLedgerPageTx(tx: TallymaticTx, p: BankLedgerPageParams): Promise<BankLedgerPage> {
  const lines = visibleLinesSql(p);
  const range = rangeSql(p);
  const upper = p.offset + p.limit;
  const ctes = sql`
    WITH vis AS (${lines}),
    inrange AS (
      SELECT vis.*, ROW_NUMBER() OVER (ORDER BY seq DESC) AS rn FROM vis ${range}
    )`;
  const base = p.fromDate ? sql`(SELECT COALESCE(SUM(net) FILTER (WHERE entry_date < ${p.fromDate}), 0) FROM vis)` : sql`0`;
  const agg = await tx.execute<AggSqlRow>(sql`
    ${ctes}
    SELECT
      (SELECT COUNT(*) FROM inrange)::text AS total_rows,
      (SELECT COALESCE(SUM(debit), 0) FROM inrange)::text AS total_in,
      (SELECT COALESCE(SUM(credit), 0) FROM inrange)::text AS total_out,
      (${base})::text AS base_opening,
      (SELECT COALESCE(SUM(net), 0) FROM inrange)::text AS range_net,
      (SELECT COALESCE(SUM(net), 0) FROM inrange WHERE rn > ${upper})::text AS older_net,
      (SELECT COALESCE(SUM(net), 0) FROM inrange WHERE rn > ${p.offset} AND rn <= ${upper})::text AS page_net
  `);
  const pageRes = await tx.execute<PageSqlRow>(sql`
    ${ctes}
    SELECT id, entry_date, voucher_type, voucher_no, reference, description, memo,
      debit::text AS debit, credit::text AS credit, running::text AS running
    FROM inrange WHERE rn > ${p.offset} AND rn <= ${upper}
    ORDER BY rn DESC
  `);
  const a = agg.rows[0];
  const baseOpening = BigInt(a?.base_opening ?? '0');
  const openingMinor = baseOpening + BigInt(a?.older_net ?? '0');

  return {
    rows: pageRes.rows.map((r) => ({
      id: r.id, entryDate: r.entry_date, voucherType: r.voucher_type, voucherNo: r.voucher_no,
      reference: r.reference, description: r.description, memo: r.memo,
      debitMinor: BigInt(r.debit), creditMinor: BigInt(r.credit), runningMinor: BigInt(r.running),
    })),
    totalRows: Number(a?.total_rows ?? 0),
    totalInMinor: BigInt(a?.total_in ?? '0'),
    totalOutMinor: BigInt(a?.total_out ?? '0'),
    openingMinor,
    closingMinor: openingMinor + BigInt(a?.page_net ?? '0'),
    endingMinor: baseOpening + BigInt(a?.range_net ?? '0'),
  };
}
