import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  accounts,
  journalEntries,
  journalLines,
  type TallymaticTx,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { NOMINAL_CODES } from './nominal-codes.js';

const VOUCHER_LABELS: Record<string, string> = {
  SI: 'Sale Invoice',
  SC: 'Sale Credit / Return',
  SR: 'Sale Receipt',
  RSR: 'Receipt Refund',
  CLM: 'Warranty Claim Credit',
  CN: 'Contra Settlement',
  VI: 'Supplier Bill',
  VC: 'Supplier Credit / Return',
  VP: 'Supplier Payment',
  VPW: 'Supplier Payment (incl. WHT)',
  JN: 'Journal / Reversal',
};

function controlCodesFor(partyType: 'customer' | 'supplier'): string[] {
  return partyType === 'customer'
    ? [NOMINAL_CODES.DEBTORS, NOMINAL_CODES.CUSTOMER_ADVANCE]
    : [NOMINAL_CODES.TRADE_CREDITORS];
}

export async function queryPartyBalancesAsOfTx(
  tx: TallymaticTx,
  organizationId: string,
  partyType: 'customer' | 'supplier',
  asOfDate?: string
): Promise<Map<string, bigint>> {
  const controlCodes = controlCodesFor(partyType);
  const filters = [
    eq(journalLines.organizationId, organizationId),
    eq(journalLines.partyType, partyType),
    inArray(accounts.code, controlCodes),
    inArray(journalEntries.status, ['posted', 'reversed']),
  ];

  if (asOfDate) {
    filters.push(lte(journalEntries.entryDate, asOfDate));
  }

  const rows = await tx
    .select({
      partyId: journalLines.partyId,
      debit: sql<string>`COALESCE(SUM(${journalLines.debitBaseMinor}), 0)::text`,
      credit: sql<string>`COALESCE(SUM(${journalLines.creditBaseMinor}), 0)::text`,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .innerJoin(accounts, eq(journalLines.accountId, accounts.id))
    .where(and(...filters))
    .groupBy(journalLines.partyId);

  const map = new Map<string, bigint>();

  for (const r of rows) {
    if (!r.partyId) {
      continue;
    }

    const dr = BigInt(r.debit);
    const cr = BigInt(r.credit);

    map.set(r.partyId, partyType === 'customer' ? dr - cr : cr - dr);
  }

  return map;
}

export async function queryPartyStatementFromLedgerTx(
  tx: TallymaticTx,
  organizationId: string,
  partyType: 'customer' | 'supplier',
  partyId: string,
  dateRange?: { fromDate?: string; toDate?: string }
) {
  const controlCodes = controlCodesFor(partyType);
  const rawLines = await tx
    .select({
      journalId: journalEntries.id,
      entryDate: journalEntries.entryDate,
      createdAt: journalEntries.createdAt,
      voucherType: journalEntries.voucherType,
      voucherNo: journalEntries.voucherNo,
      reference: journalEntries.reference,
      memo: journalEntries.memo,
      reversalOfEntryId: journalEntries.reversalOfEntryId,
      debitMinor: journalLines.debitBaseMinor,
      creditMinor: journalLines.creditBaseMinor,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
    .innerJoin(accounts, eq(journalLines.accountId, accounts.id))
    .where(
      and(
        eq(journalLines.organizationId, organizationId),
        eq(journalLines.partyType, partyType),
        eq(journalLines.partyId, partyId),
        inArray(accounts.code, controlCodes),
        inArray(journalEntries.status, ['posted', 'reversed'])
      )
    )
    .orderBy(asc(journalEntries.entryDate), asc(journalEntries.createdAt), asc(journalEntries.voucherNo));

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

  const grouped = new Map<string, GroupedVoucher>();

  for (const row of rawLines) {
    const existing = grouped.get(row.journalId);

    if (existing) {
      existing.debitMinor += row.debitMinor;
      existing.creditMinor += row.creditMinor;
      continue;
    }

    const baseLabel = VOUCHER_LABELS[row.voucherType] ?? row.voucherType;
    const details = row.reversalOfEntryId ? (row.memo || `Reversal (${row.reference ?? row.voucherNo})`) : baseLabel;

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

  let broughtForwardMinor = 0n;
  let runningMinor = 0n;
  let totalDebitMinor = 0n;
  let totalCreditMinor = 0n;
  const rows: Array<{
    journalId: string;
    date: string;
    docType: string;
    details: string;
    reference: string;
    voucherNo: string;
    debit: number;
    credit: number;
    balance: number;
    balanceMinor: string;
  }> = [];

  for (const item of grouped.values()) {
    const delta = partyType === 'customer'
      ? item.debitMinor - item.creditMinor
      : item.creditMinor - item.debitMinor;

    if (dateRange?.fromDate && item.date < dateRange.fromDate) {
      broughtForwardMinor += delta;
      runningMinor = broughtForwardMinor;
      continue;
    }

    if (dateRange?.toDate && item.date > dateRange.toDate) {
      continue;
    }

    runningMinor += delta;
    totalDebitMinor += item.debitMinor;
    totalCreditMinor += item.creditMinor;
    rows.push({
      journalId: item.journalId,
      date: item.date,
      docType: item.docType,
      details: item.details,
      reference: item.reference,
      voucherNo: item.voucherNo,
      debit: minorToNumber(item.debitMinor),
      credit: minorToNumber(item.creditMinor),
      balance: minorToNumber(runningMinor),
      balanceMinor: runningMinor.toString(),
    });
  }

  return {
    broughtForward: minorToNumber(broughtForwardMinor),
    totalDebit: minorToNumber(totalDebitMinor),
    totalCredit: minorToNumber(totalCreditMinor),
    closingBalance: minorToNumber(runningMinor),
    rows,
  };
}
