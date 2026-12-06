import type {
  AccountCategory,
  JournalStatus,
  LockDateMode,
  MinorUnits,
  VoucherType,
} from '@tallymatic/shared';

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
  exchangeRate?: number;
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
  if (policy.mode === 'fixed_date' && policy.fixedLockDate) {
    if (entryDate <= policy.fixedLockDate) {
      throw new Error(`Entry date ${entryDate} is locked on or before ${policy.fixedLockDate}`);
    }
  }
  if (policy.mode === 'rolling_days' && (policy.rollingUnlockDays ?? 0) > 0) {
    const today = new Date(`${todayIso}T00:00:00Z`);
    const cutoff = new Date(today.getTime() - (policy.rollingUnlockDays ?? 0) * 86_400_000);
    const cutoffIso = cutoff.toISOString().slice(0, 10);
    if (entryDate < cutoffIso) {
      throw new Error(
        `Entry date ${entryDate} falls outside the ${policy.rollingUnlockDays}-day rolling unlock window (cutoff ${cutoffIso})`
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
    throw new Error(`Journal ${input.voucherType}-${input.voucherNo} must have at least 2 lines`);
  }
  if (lockPolicy && todayIso) {
    assertEntryDateUnlocked(input.entryDate, lockPolicy, todayIso);
  }

  let totalDebitBase = 0n;
  let totalCreditBase = 0n;
  let totalDebitTxn = 0n;
  let totalCreditTxn = 0n;

  const normalizedLines: JournalLineInput[] = input.lines.map((line, idx) => {
    const debitTxn = line.debitTxnMinor ?? line.debitBaseMinor;
    const creditTxn = line.creditTxnMinor ?? line.creditBaseMinor;

    if (line.debitBaseMinor < 0n || line.creditBaseMinor < 0n || debitTxn < 0n || creditTxn < 0n) {
      throw new Error(`Negative debit/credit is forbidden on line ${idx + 1}`);
    }
    if (line.debitBaseMinor > 0n && line.creditBaseMinor > 0n) {
      throw new Error(`Line ${idx + 1} cannot carry both debit and credit`);
    }
    if (line.debitBaseMinor === 0n && line.creditBaseMinor === 0n) {
      throw new Error(`Line ${idx + 1} cannot be zero on both sides`);
    }

    totalDebitBase += line.debitBaseMinor;
    totalCreditBase += line.creditBaseMinor;
    totalDebitTxn += debitTxn;
    totalCreditTxn += creditTxn;

    return {
      ...line,
      currencyCode: line.currencyCode ?? 'PKR',
      exchangeRate: line.exchangeRate ?? 1,
      debitTxnMinor: debitTxn,
      creditTxnMinor: creditTxn,
    };
  });

  if (totalDebitBase !== totalCreditBase) {
    throw new Error(
      `Unbalanced journal ${input.voucherType}-${input.voucherNo}: base debits (${totalDebitBase}) !== base credits (${totalCreditBase})`
    );
  }
  if (totalDebitTxn !== totalCreditTxn) {
    throw new Error(
      `Unbalanced journal ${input.voucherType}-${input.voucherNo}: txn debits (${totalDebitTxn}) !== txn credits (${totalCreditTxn})`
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
    throw new Error(`Only posted entries can be reversed (current status: ${original.status})`);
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
