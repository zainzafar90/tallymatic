import { and, asc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import { accounts, journalEntries, journalLines, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { controlCodesFor } from './party-balances.query.js';
import { formatPartyVoucherDetails } from './party-voucher-label.helper.js';
import { loadPartyVoucherMetadataTx } from './party-voucher-notes.helper.js';

export { formatPartyVoucherDetails };
export { queryPartyBalancesAsOfTx } from './party-balances.query.js';

interface GroupedVoucher {
  journalId: string;
  date: string;
  docType: string;
  details: string;
  reference: string;
  voucherNo: string;
  debitMinor: bigint;
  creditMinor: bigint;
}

export async function queryPartyStatementFromLedgerTx(
  tx: TezAccountTx,
  organizationId: string,
  partyType: 'customer' | 'supplier',
  partyId: string,
  dateRange?: { fromDate?: string; toDate?: string }
) {
  const controlCodes = controlCodesFor(partyType);
  const baseFilters = [
    eq(journalLines.organizationId, organizationId),
    eq(journalLines.partyType, partyType),
    eq(journalLines.partyId, partyId),
    inArray(accounts.code, controlCodes),
    inArray(journalEntries.status, ['posted', 'reversed']),
  ];
  const rangeFilters = [...baseFilters];

  if (dateRange?.fromDate) {
    rangeFilters.push(gte(journalEntries.entryDate, dateRange.fromDate));
  }

  if (dateRange?.toDate) {
    rangeFilters.push(lte(journalEntries.entryDate, dateRange.toDate));
  }

  const bfRows = dateRange?.fromDate
    ? await tx
        .select({
          debit: sql<string>`COALESCE(SUM(${journalLines.debitBaseMinor}), 0)::text`,
          credit: sql<string>`COALESCE(SUM(${journalLines.creditBaseMinor}), 0)::text`,
        })
        .from(journalLines)
        .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
        .innerJoin(accounts, eq(journalLines.accountId, accounts.id))
        .where(and(...baseFilters, lt(journalEntries.entryDate, dateRange.fromDate)))
    : [];
  const rawLines = await tx
    .select({
      journalId: journalEntries.id,
      entryDate: journalEntries.entryDate,
      createdAt: journalEntries.createdAt,
      voucherType: journalEntries.voucherType,
      voucherNo: journalEntries.voucherNo,
      reference: journalEntries.reference,
      memo: journalEntries.memo,
      sourceEntityType: journalEntries.sourceEntityType,
      reversalOfEntryId: journalEntries.reversalOfEntryId,
      debitMinor: journalLines.debitBaseMinor,
      creditMinor: journalLines.creditBaseMinor,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .innerJoin(accounts, eq(journalLines.accountId, accounts.id))
    .where(and(...rangeFilters))
    .orderBy(asc(journalEntries.entryDate), asc(journalEntries.createdAt), asc(journalEntries.voucherNo));

  const grouped = new Map<string, GroupedVoucher>();
  const journalIds = [...new Set(rawLines.map(row => row.journalId))];
  const metadata = await loadPartyVoucherMetadataTx(tx, organizationId, partyType, journalIds);

  for (const row of rawLines) {
    const existing = grouped.get(row.journalId);

    if (existing) {
      existing.debitMinor += row.debitMinor;
      existing.creditMinor += row.creditMinor;
      continue;
    }

    const details = formatPartyVoucherDetails({ ...row, documentOrigin: metadata.get(row.journalId)?.origin });

    grouped.set(row.journalId, {
      journalId: row.journalId,
      date: row.entryDate,
      docType: row.voucherType,
      details,
      reference: row.reference ?? '',
      voucherNo: row.voucherNo,
      debitMinor: row.debitMinor,
      creditMinor: row.creditMinor,
    });
  }

  const bfDr = BigInt(bfRows[0]?.debit ?? '0');
  const bfCr = BigInt(bfRows[0]?.credit ?? '0');
  const broughtForwardMinor = partyType === 'customer' ? bfDr - bfCr : bfCr - bfDr;
  let runningMinor = broughtForwardMinor;
  let totalDebitMinor = 0n;
  let totalCreditMinor = 0n;
  const rows: Array<{
    journalId: string;
    date: string;
    docType: string;
    details: string;
    reference: string;
    notes: string;
    voucherNo: string;
    debit: number;
    credit: number;
    creditMinor: string;
    balance: number;
    balanceMinor: string;
  }> = [];

  for (const item of grouped.values()) {
    const delta = partyType === 'customer'
      ? item.debitMinor - item.creditMinor
      : item.creditMinor - item.debitMinor;

    runningMinor += delta;
    totalDebitMinor += item.debitMinor;
    totalCreditMinor += item.creditMinor;
    rows.push({
      journalId: item.journalId,
      date: item.date,
      docType: item.docType,
      details: item.details,
      reference: item.reference,
      notes: metadata.get(item.journalId)?.notes ?? '',
      voucherNo: item.voucherNo,
      debit: minorToNumber(item.debitMinor),
      credit: minorToNumber(item.creditMinor),
      creditMinor: item.creditMinor.toString(),
      balance: minorToNumber(runningMinor),
      balanceMinor: runningMinor.toString(),
    });
  }

  return {
    broughtForward: minorToNumber(broughtForwardMinor),
    broughtForwardMinor: broughtForwardMinor.toString(),
    totalDebit: minorToNumber(totalDebitMinor),
    totalCredit: minorToNumber(totalCreditMinor),
    closingBalance: minorToNumber(runningMinor),
    rows,
  };
}
