import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  accounts,
  journalEntries,
  journalLines,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { NotFoundError } from '../../infra/errors.js';

export const BANK_VOUCHER_LABELS: Record<string, string> = {
  SR: 'Customer Receipt',
  RSR: 'Customer Refund',
  VP: 'Supplier Payment',
  VPW: 'Supplier Payment',
  EP: 'Expense',
  ER: 'Other Receipt',
  TRI: 'Bank Transfer',
  TRO: 'Bank Transfer',
  CN: 'Party Offset',
  JN: 'Journal Entry',
  CLM: 'Warranty Refund',
};

export async function getRecentBankActivity(db: TallymaticDb, organizationId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const bankRows = await tx
        .select({ id: accounts.id, code: accounts.code, name: accounts.name })
        .from(accounts)
        .where(and(eq(accounts.organizationId, organizationId), eq(accounts.isBankOrCash, true)));
      const bankIds = bankRows.map((b) => b.id);
      const bankById = new Map(bankRows.map((b) => [b.id, b]));

      if (bankIds.length === 0) {
        return { rows: [] };
      }

      const lines = await tx
        .select({
          lineId: journalLines.id,
          accountId: journalLines.accountId,
          description: journalLines.description,
          debitBaseMinor: journalLines.debitBaseMinor,
          creditBaseMinor: journalLines.creditBaseMinor,
          entryDate: journalEntries.entryDate,
          voucherType: journalEntries.voucherType,
          voucherNo: journalEntries.voucherNo,
          reference: journalEntries.reference,
          memo: journalEntries.memo,
        })
        .from(journalLines)
        .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
        .where(and(inArray(journalLines.accountId, bankIds), inArray(journalEntries.status, ['posted', 'reversed'])))
        .orderBy(desc(journalEntries.entryDate), desc(journalEntries.createdAt))
        .limit(50);

      return {
        rows: lines.map((l) => ({
          id: l.lineId,
          entryDate: l.entryDate,
          bankAccountId: l.accountId,
          bankAccountName: bankById.get(l.accountId)?.name ?? 'Bank / Cash',
          voucherType: l.voucherType,
          typeLabel: BANK_VOUCHER_LABELS[l.voucherType] ?? l.voucherType,
          voucherNo: l.voucherNo,
          reference: l.reference ?? '',
          description: l.description || l.memo || '',
          moneyIn: minorToNumber(l.debitBaseMinor),
          moneyOut: minorToNumber(l.creditBaseMinor),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export async function getBankAccountLedger(
  db: TallymaticDb,
  params: { organizationId: string; bankAccountId: string; fromDate?: string; toDate?: string }
) {
  return withTenantTx(
    db,
    params.organizationId,
    async (tx) => {
      const [acct] = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, params.bankAccountId), eq(accounts.organizationId, params.organizationId)))
        .limit(1);

      if (!acct || !acct.isBankOrCash) {
        throw new NotFoundError('Bank or cash account not found');
      }

      const allLines = await tx
        .select({
          id: journalLines.id,
          entryDate: journalEntries.entryDate,
          voucherType: journalEntries.voucherType,
          voucherNo: journalEntries.voucherNo,
          reference: journalEntries.reference,
          description: journalLines.description,
          memo: journalEntries.memo,
          debitBaseMinor: journalLines.debitBaseMinor,
          creditBaseMinor: journalLines.creditBaseMinor,
        })
        .from(journalLines)
        .innerJoin(journalEntries, eq(journalLines.journalEntryId, journalEntries.id))
        .where(and(eq(journalLines.accountId, acct.id), inArray(journalEntries.status, ['posted', 'reversed'])))
        .orderBy(asc(journalEntries.entryDate), asc(journalEntries.createdAt), asc(journalLines.lineNo));

      let openingMinor = 0n;
      let runningMinor = 0n;
      const rows: Array<{
        id: string; entryDate: string; typeLabel: string; voucherNo: string;
        reference: string; description: string; moneyIn: number; moneyOut: number; runningBalance: number;
      }> = [];

      for (const l of allLines) {
        const net = l.debitBaseMinor - l.creditBaseMinor;

        if (params.fromDate && l.entryDate < params.fromDate) {
          openingMinor += net;
          runningMinor += net;
          continue;
        }

        if (params.toDate && l.entryDate > params.toDate) {
          continue;
        }

        runningMinor += net;
        rows.push({
          id: l.id,
          entryDate: l.entryDate,
          typeLabel: BANK_VOUCHER_LABELS[l.voucherType] ?? l.voucherType,
          voucherNo: l.voucherNo,
          reference: l.reference ?? '',
          description: l.description || l.memo || '',
          moneyIn: minorToNumber(l.debitBaseMinor),
          moneyOut: minorToNumber(l.creditBaseMinor),
          runningBalance: minorToNumber(runningMinor),
        });
      }

      const maxVisible = 500;
      const truncated = rows.length > maxVisible;
      const visibleRows = truncated ? rows.slice(-maxVisible) : rows;

      return {
        account: {
          id: acct.id,
          code: acct.code,
          name: acct.name,
          bankName: acct.bankName ?? null,
          bankAccountNo: acct.bankAccountNo ?? null,
          iban: acct.iban ?? null,
        },
        openingBalance: minorToNumber(openingMinor),
        closingBalance: minorToNumber(runningMinor),
        truncated,
        rows: visibleRows,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
