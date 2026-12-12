import { sql } from 'drizzle-orm';
import { withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { formatPartyVoucherDetails, queryPartyStatementFromLedgerTx } from '../ledger/party-ledger.query.js';
import { loadPartyVoucherMetadataTx } from '../ledger/party-voucher-notes.helper.js';

interface LatestTimelineRow extends Record<string, unknown> {
  journal_id: string;
  entry_date: string;
  voucher_type: string;
  voucher_no: string;
  reference: string | null;
  memo: string | null;
  source_entity_type: string | null;
  reversal_of_entry_id: string | null;
  debit_minor: string;
  credit_minor: string;
  running_minor: string;
  total_count: number;
}

export interface KhataTimelineOpts {
  fromDate?: string;
  toDate?: string;
  limit?: number;
}

/* Rows newest first; each balance is the balance after that row. */
export async function getKhataPartyTimeline(
  db: TezAccountDb,
  organizationId: string,
  customerId: string,
  opts?: KhataTimelineOpts
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      if (opts?.limit && !opts.fromDate && !opts.toDate) {
        const res = await tx.execute<LatestTimelineRow>(sql`
          WITH party_vouchers AS (
            SELECT
              je.id AS journal_id,
              je.entry_date,
              je.created_at,
              je.voucher_type,
              je.voucher_no,
              je.reference,
              je.memo,
              je.source_entity_type,
              je.reversal_of_entry_id,
              SUM(jl.debit_base_minor)::bigint AS debit_minor,
              SUM(jl.credit_base_minor)::bigint AS credit_minor
            FROM journal_lines jl
            INNER JOIN journal_entries je ON je.id = jl.journal_entry_id
            INNER JOIN accounts a ON a.id = jl.account_id
            WHERE jl.organization_id = ${organizationId}
              AND jl.party_type = 'customer'
              AND jl.party_id = ${customerId}
              AND a.code IN (${NOMINAL_CODES.DEBTORS}, ${NOMINAL_CODES.CUSTOMER_ADVANCE})
              AND je.status IN ('posted', 'reversed')
            GROUP BY je.id, je.entry_date, je.created_at, je.voucher_type, je.voucher_no, je.reference, je.memo, je.source_entity_type, je.reversal_of_entry_id
          ),
          ranked AS (
            SELECT
              journal_id, entry_date, voucher_type, voucher_no, reference, memo, source_entity_type, reversal_of_entry_id,
              debit_minor, credit_minor,
              ROW_NUMBER() OVER (ORDER BY entry_date DESC, created_at DESC, voucher_no DESC, journal_id DESC) AS rn,
              COUNT(*) OVER () AS total_count,
              SUM(debit_minor - credit_minor) OVER (
                ORDER BY entry_date ASC, created_at ASC, voucher_no ASC, journal_id ASC
                ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
              ) AS running_minor
            FROM party_vouchers
          )
          SELECT
            journal_id, entry_date, voucher_type, voucher_no, reference, memo, source_entity_type, reversal_of_entry_id,
            debit_minor::text AS debit_minor,
            credit_minor::text AS credit_minor,
            running_minor::bigint::text AS running_minor,
            total_count::int AS total_count
          FROM ranked
          WHERE rn <= ${opts.limit}
          ORDER BY rn ASC
        `);
        const raw = res.rows;
        const metadata = await loadPartyVoucherMetadataTx(
          tx,
          organizationId,
          'customer',
          raw.map((row) => row.journal_id)
        );
        const newest = raw[0];
        const oldest = raw[raw.length - 1];
        const closingMinor = newest ? BigInt(newest.running_minor) : 0n;
        const broughtForwardMinor = oldest
          ? BigInt(oldest.running_minor) - (BigInt(oldest.debit_minor) - BigInt(oldest.credit_minor))
          : 0n;
        const totalCount = newest ? Number(newest.total_count) : 0;

        return {
          fromDate: null,
          toDate: null,
          limit: opts.limit,
          totalCount,
          hasMore: totalCount > raw.length,
          broughtForward: minorToNumber(broughtForwardMinor),
          broughtForwardMinor: broughtForwardMinor.toString(),
          closingBalance: minorToNumber(closingMinor),
          rows: raw.map((row) => ({
            journalId: row.journal_id,
            date: row.entry_date,
            docType: row.voucher_type,
            details: formatPartyVoucherDetails({
              voucherType: row.voucher_type,
              voucherNo: row.voucher_no,
              reference: row.reference,
              memo: row.memo,
              sourceEntityType: row.source_entity_type,
              documentOrigin: metadata.get(row.journal_id)?.origin,
              reversalOfEntryId: row.reversal_of_entry_id,
            }),
            reference: row.reference ?? '',
            notes: metadata.get(row.journal_id)?.notes ?? '',
            voucherNo: row.voucher_no,
            debit: minorToNumber(BigInt(row.debit_minor)),
            credit: minorToNumber(BigInt(row.credit_minor)),
            balance: minorToNumber(BigInt(row.running_minor)),
            balanceMinor: row.running_minor,
          })),
        };
      }

      const statement = await queryPartyStatementFromLedgerTx(tx, organizationId, 'customer', customerId, opts);

      return {
        fromDate: opts?.fromDate ?? null,
        toDate: opts?.toDate ?? null,
        limit: null,
        totalCount: statement.rows.length,
        hasMore: false,
        broughtForward: statement.broughtForward,
        broughtForwardMinor: statement.broughtForwardMinor,
        closingBalance: statement.closingBalance,
        rows: [...statement.rows].reverse(),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
