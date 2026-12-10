import {
  normalizeExchangeRateString,
  type AccountCategory,
  type ExchangeRateInput,
  type JournalStatus,
  type LockDateMode,
  type MinorUnits,
  type VoucherType,
} from '@tallymatic/shared';
import { AccountingValidationError } from './errors.js';

export interface LedgerAccount {
  code: string;
  name: string;
  category: AccountCategory;
  sectionName?: string;
}

export interface JournalLineInput {
  accountCode: string;
  description?: string;
  currencyCode?: string;
  exchangeRate?: ExchangeRateInput;
  debitTxnMinor?: MinorUnits;
  creditTxnMinor?: MinorUnits;
  debitBaseMinor: MinorUnits;
  creditBaseMinor: MinorUnits;
  branchId?: string;
  businessUnitId?: string;
  projectId?: string;
  partyType?: 'customer' | 'supplier' | 'employee';
  partyId?: string;
  productId?: string;
  cashSettledAt?: string;
}

export interface JournalEntryRecord {
  id: string;
  organizationId: string;
  voucherType: VoucherType;
  voucherNo: string;
  entryDate: string;
  reference?: string;
  memo?: string;
  sourceEntityType?: string;
  sourceEntityId?: string;
  status: JournalStatus;
  reversalOfEntryId?: string;
  reversedByEntryId?: string;
  createdBy?: string;
  approvedBy?: string;
  postedBy?: string;
  postedAt?: string;
  lines: JournalLineInput[];
}

export interface LockDatePolicy {
  mode: LockDateMode;
  fixedLockDate?: string;
  rollingUnlockDays?: number;
}

export function assertEntryDateUnlocked(
  entryDate: string,
  policy: LockDatePolicy,
  todayIso: string
): void {
  if (policy.mode === 'none') {
    return;
  }

  if (policy.mode === 'fixed_date') {
    if (!policy.fixedLockDate) {
      throw new AccountingValidationError('Fixed lock mode requires fixedLockDate', 'INVALID_LOCK_POLICY');
    }

    if (entryDate <= policy.fixedLockDate) {
      throw new AccountingValidationError(
        `Entry date ${entryDate} is locked on or before ${policy.fixedLockDate}`,
        'PERIOD_LOCKED'
      );
    }
  }

  if (policy.mode === 'rolling_days' && policy.rollingUnlockDays !== undefined && policy.rollingUnlockDays >= 0) {
    const today = new Date(`${todayIso}T00:00:00Z`);
    const cutoff = new Date(today.getTime() - policy.rollingUnlockDays * 86_400_000);
    const cutoffIso = cutoff.toISOString().slice(0, 10);

    if (entryDate < cutoffIso) {
      throw new AccountingValidationError(
        `Entry date ${entryDate} falls outside the ${policy.rollingUnlockDays}-day rolling unlock window (cutoff ${cutoffIso})`,
        'PERIOD_LOCKED'
      );
    }
  }
}

export function validateAndBuildJournalEntry(
  input: Omit<JournalEntryRecord, 'status'> & { status?: JournalStatus },
  lockPolicy?: LockDatePolicy,
  todayIso?: string
): JournalEntryRecord {
  if (input.lines.length < 2) {
    throw new AccountingValidationError(
      `Journal ${input.voucherType}-${input.voucherNo} must have at least 2 lines`,
      'JOURNAL_TOO_FEW_LINES'
    );
  }

  if (lockPolicy && todayIso) {
    assertEntryDateUnlocked(input.entryDate, lockPolicy, todayIso);
  }

  let totalDebitBase = 0n;
  let totalCreditBase = 0n;
  let totalDebitTxn = 0n;
  let totalCreditTxn = 0n;
  const lineCurrencies = new Set<string>();
  let hasBaseOnlyFxLine = false;

  const normalizedLines: JournalLineInput[] = input.lines.map((line, idx) => {
    const currencyCode = (line.currencyCode ?? 'PKR').toUpperCase();
    const debitTxn = line.debitTxnMinor ?? line.debitBaseMinor;
    const creditTxn = line.creditTxnMinor ?? line.creditBaseMinor;
    let exchangeRateStr: string;

    try {
      exchangeRateStr = normalizeExchangeRateString(line.exchangeRate ?? '1.00000000');
    } catch {
      throw new AccountingValidationError(`Invalid exchange rate on line ${idx + 1}`, 'INVALID_FX_RATE');
    }

    if (line.debitBaseMinor < 0n || line.creditBaseMinor < 0n || debitTxn < 0n || creditTxn < 0n) {
      throw new AccountingValidationError(`Negative debit/credit is forbidden on line ${idx + 1}`, 'JOURNAL_NEGATIVE_LINE');
    }

    if ((line.debitBaseMinor > 0n && line.creditBaseMinor > 0n) || (debitTxn > 0n && creditTxn > 0n)) {
      throw new AccountingValidationError(`Line ${idx + 1} cannot carry both debit and credit`, 'JOURNAL_BOTH_SIDES');
    }

    if (line.debitBaseMinor === 0n && line.creditBaseMinor === 0n) {
      throw new AccountingValidationError(`Line ${idx + 1} cannot be zero on both sides`, 'JOURNAL_ZERO_LINE');
    }

    if (debitTxn === 0n && creditTxn === 0n) {
      hasBaseOnlyFxLine = true;
    }

    lineCurrencies.add(currencyCode);
    totalDebitBase += line.debitBaseMinor;
    totalCreditBase += line.creditBaseMinor;
    totalDebitTxn += debitTxn;
    totalCreditTxn += creditTxn;

    return { ...line, currencyCode, exchangeRate: exchangeRateStr, debitTxnMinor: debitTxn, creditTxnMinor: creditTxn };
  });

  if (totalDebitBase !== totalCreditBase) {
    throw new AccountingValidationError(
      `Unbalanced journal ${input.voucherType}-${input.voucherNo}: base debits (${totalDebitBase}) !== base credits (${totalCreditBase})`,
      'JOURNAL_UNBALANCED'
    );
  }

  /* Single-currency non-FXR entries must balance in txn currency too */
  if (lineCurrencies.size === 1 && !hasBaseOnlyFxLine && input.voucherType !== 'FXR' && totalDebitTxn !== totalCreditTxn) {
    throw new AccountingValidationError(
      `Unbalanced journal ${input.voucherType}-${input.voucherNo}: txn debits (${totalDebitTxn}) !== txn credits (${totalCreditTxn})`,
      'JOURNAL_UNBALANCED'
    );
  }

  return {
    ...input,
    status: input.status ?? 'posted',
    lines: normalizedLines,
  };
}

export function buildReversalEntry(
  original: JournalEntryRecord,
  reversalId: string,
  reversalVoucherNo: string,
  reversalDate: string,
  actorId?: string,
  reason?: string
): JournalEntryRecord {
  if (original.status !== 'posted') {
    throw new AccountingValidationError(
      `Only posted entries can be reversed (current status: ${original.status})`,
      'JOURNAL_NOT_POSTED'
    );
  }

  return validateAndBuildJournalEntry({
    id: reversalId,
    organizationId: original.organizationId,
    voucherType: original.voucherType,
    voucherNo: reversalVoucherNo,
    entryDate: reversalDate,
    reference: original.reference ? `REV:${original.reference}` : `REV:${original.voucherNo}`,
    memo: reason ?? `Reversal of ${original.voucherType} ${original.voucherNo}`,
    sourceEntityType: original.sourceEntityType,
    sourceEntityId: original.sourceEntityId,
    reversalOfEntryId: original.id,
    createdBy: actorId,
    postedBy: actorId,
    postedAt: new Date().toISOString(),
    lines: original.lines.map((line) => ({
      ...line,
      debitBaseMinor: line.creditBaseMinor,
      creditBaseMinor: line.debitBaseMinor,
      debitTxnMinor: line.creditTxnMinor ?? line.creditBaseMinor,
      creditTxnMinor: line.debitTxnMinor ?? line.debitBaseMinor,
    })),
  });
}
