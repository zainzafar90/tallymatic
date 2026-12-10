import { and, eq, inArray } from 'drizzle-orm';
import { validateAndBuildJournalEntry, type JournalLineInput } from '@tezaccount/accounting-core';
import { accounts, businessUnits, journalEntries, journalLines, projects, type TezAccountTx } from '@tezaccount/db';
import { toMinor, type CreateRecurringTemplateInput } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { ensureDefaultCoaAccountsTx } from '../ledger/ensure-extended-coa.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export type TemplatePayload = CreateRecurringTemplateInput['payload'];

export function buildRecurringLines(
  templateType: string,
  payload: TemplatePayload,
  scheduledDate: string,
  name: string
): JournalLineInput[] {
  const settledIso = `${scheduledDate}T00:00:00.000Z`;

  if (templateType === 'JN') {
    return (payload.journalLines ?? []).map((l) => ({
      accountCode: l.accountCode,
      description: l.description ?? name,
      debitBaseMinor: toMinor(l.debitMajor),
      creditBaseMinor: toMinor(l.creditMajor),
      businessUnitId: payload.businessUnitId,
      projectId: payload.projectId,
    }));
  }

  const amountMinor = payload.amountMajor !== undefined ? toMinor(payload.amountMajor) : 0n;
  const bankCode = payload.bankAccountCode ?? NOMINAL_CODES.CURRENT_BANK;
  const offsetCode = payload.offsetAccountCode ?? NOMINAL_CODES.OFFICE_MAINTENANCE;

  if (templateType === 'EP') {
    return [
      { accountCode: offsetCode, description: payload.memo ?? name, debitBaseMinor: amountMinor, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, projectId: payload.projectId, cashSettledAt: settledIso },
      { accountCode: bankCode, description: payload.memo ?? name, debitBaseMinor: 0n, creditBaseMinor: amountMinor, businessUnitId: payload.businessUnitId, projectId: payload.projectId, cashSettledAt: settledIso },
    ];
  }

  return [
    { accountCode: bankCode, description: payload.memo ?? name, debitBaseMinor: amountMinor, creditBaseMinor: 0n, businessUnitId: payload.businessUnitId, projectId: payload.projectId, cashSettledAt: settledIso },
    { accountCode: offsetCode, description: payload.memo ?? name, debitBaseMinor: 0n, creditBaseMinor: amountMinor, businessUnitId: payload.businessUnitId, projectId: payload.projectId, cashSettledAt: settledIso },
  ];
}

export async function assertRecurringAccountsValidTx(
  tx: TezAccountTx,
  organizationId: string,
  templateType: string,
  payload: TemplatePayload,
  lines: JournalLineInput[]
): Promise<void> {
  const codes = [...new Set(lines.map((l) => l.accountCode))];

  await ensureDefaultCoaAccountsTx(tx, organizationId, codes);
  const rows = await tx
    .select()
    .from(accounts)
    .where(and(eq(accounts.organizationId, organizationId), inArray(accounts.code, codes)));
  const byCode = new Map(rows.map((a) => [a.code, a]));

  for (const code of codes) {
    const acct = byCode.get(code);

    if (!acct || acct.status !== 'active' || acct.isControlAccount) {
      throw new DomainError(
        `Recurring account ${code} must be an active non-control nominal`,
        400,
        'INVALID_RECURRING_NOMINAL'
      );
    }
  }

  if (templateType === 'EP' || templateType === 'ER') {
    const bankCode = payload.bankAccountCode ?? NOMINAL_CODES.CURRENT_BANK;
    const bank = byCode.get(bankCode);

    if (!bank || !bank.isBankOrCash || !bank.allowPaymentReceipt) {
      throw new DomainError(`Account ${bankCode} is not a payment-enabled bank/cash nominal`, 400, 'INVALID_BANK_NOMINAL');
    }
  }
}

export async function createDraftJournalTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    branchId: string;
    voucherType: 'JN' | 'EP' | 'ER';
    entryDate: string;
    memo: string;
    lines: JournalLineInput[];
  }
) {
  const unitIds = [...new Set(params.lines.map((l) => l.businessUnitId).filter(Boolean))] as string[];
  const projIds = [...new Set(params.lines.map((l) => l.projectId).filter(Boolean))] as string[];

  if (unitIds.length > 0) {
    const valid = await tx.select({ id: businessUnits.id }).from(businessUnits).where(and(eq(businessUnits.organizationId, params.organizationId), inArray(businessUnits.id, unitIds)));

    if (valid.length !== unitIds.length) {
      throw new DomainError('Recurring line references an unknown business unit', 400, 'INVALID_BUSINESS_UNIT');
    }
  }

  if (projIds.length > 0) {
    const valid = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.organizationId, params.organizationId), inArray(projects.id, projIds)));

    if (valid.length !== projIds.length) {
      throw new DomainError('Recurring line references an unknown project', 400, 'INVALID_PROJECT');
    }
  }

  const voucherNo = await nextDocumentNumberTx(tx, params.organizationId, params.branchId, params.voucherType);
  const validated = validateAndBuildJournalEntry({
    id: 'draft-preview',
    organizationId: params.organizationId,
    voucherType: params.voucherType,
    voucherNo,
    entryDate: params.entryDate,
    memo: params.memo,
    status: 'draft',
    lines: params.lines,
  });
  const accountMap = await ensureDefaultCoaAccountsTx(tx, params.organizationId, validated.lines.map((l) => l.accountCode));
  const [entry] = await tx
    .insert(journalEntries)
    .values({
      organizationId: params.organizationId,
      branchId: params.branchId,
      voucherType: params.voucherType,
      voucherNo,
      entryDate: params.entryDate,
      memo: params.memo,
      status: 'draft',
    })
    .returning();

  if (!entry) {
    throw new DomainError('Failed to create recurring draft journal', 500, 'RECURRING_DRAFT_FAILED');
  }

  await tx.insert(journalLines).values(
    validated.lines.map((line, idx) => {
      const accountId = accountMap.get(line.accountCode);

      if (!accountId) {
        throw new DomainError(`Unknown account code: ${line.accountCode}`, 400, 'UNKNOWN_NOMINAL');
      }

      return {
        organizationId: params.organizationId,
        journalEntryId: entry.id,
        lineNo: idx + 1,
        accountId,
        description: line.description,
        currencyCode: 'PKR',
        exchangeRate: '1.00000000',
        debitTxnMinor: line.debitBaseMinor,
        creditTxnMinor: line.creditBaseMinor,
        debitBaseMinor: line.debitBaseMinor,
        creditBaseMinor: line.creditBaseMinor,
        branchId: params.branchId,
        businessUnitId: line.businessUnitId,
        projectId: line.projectId,
        cashSettledAt: line.cashSettledAt ? new Date(line.cashSettledAt) : undefined,
      };
    })
  );

  return { id: entry.id, voucherNo };
}
