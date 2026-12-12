import { and, asc, eq } from 'drizzle-orm';
import { accounts, businessUnits, journalEntries, journalLines, withTenantTx, type TezAccountDb, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { NotFoundError } from '../../infra/errors.js';
import { hasActorPermission } from '../../infra/tenant-context.js';
import { canActorViewBankDetails, isCostHiddenForActorTx, type CostActorContext } from '../pdf/pdf-access.helper.js';
import { COST_SENSITIVE_NOMINAL_CODES, isCostOnlyJournalEntry } from './cost-mask.helper.js';

export async function journalDetailTx(tx: TezAccountTx, organizationId: string, id: string, actor: CostActorContext) {
  const [entry] = await tx.select().from(journalEntries)
    .where(and(eq(journalEntries.id, id), eq(journalEntries.organizationId, organizationId)));

  if (!entry) {
    throw new NotFoundError('Journal entry not found');
  }

  const hideCost = await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin);
  const canViewBanks = canActorViewBankDetails(actor);
  const [original] = hideCost && entry.reversalOfEntryId ? await tx.select({ voucherType: journalEntries.voucherType }).from(journalEntries)
    .where(and(eq(journalEntries.id, entry.reversalOfEntryId), eq(journalEntries.organizationId, organizationId))) : [];
  const lines = await tx.select({
    id: journalLines.id, lineNo: journalLines.lineNo, accountCode: accounts.code, accountName: accounts.name,
    bank: accounts.isBankOrCash, unit: businessUnits.name, description: journalLines.description,
    debitMinor: journalLines.debitBaseMinor, creditMinor: journalLines.creditBaseMinor,
  }).from(journalLines)
    .innerJoin(accounts, and(eq(accounts.id, journalLines.accountId), eq(accounts.organizationId, organizationId)))
    .leftJoin(businessUnits, and(eq(businessUnits.id, journalLines.businessUnitId), eq(businessUnits.organizationId, organizationId)))
    .where(and(eq(journalLines.journalEntryId, entry.id), eq(journalLines.organizationId, organizationId)))
    .orderBy(asc(journalLines.lineNo));
  const maskWholeEntry = hideCost && isCostOnlyJournalEntry(original?.voucherType ?? entry.voucherType, lines.map(l => l.accountCode));
  const visible = maskWholeEntry ? [] : lines.filter(l =>
    (canViewBanks || !l.bank) && (!hideCost || !COST_SENSITIVE_NOMINAL_CODES.has(l.accountCode))
  );
  const allowed = (scope: string) => hasActorPermission(actor, scope, 'view') && hasActorPermission(actor, scope, 'print');
  const canPrint = visible.length > 0 && visible.length === lines.length &&
    (allowed('gl_daybook') || (entry.voucherType === 'JN' && allowed('manual_journals')));

  return {
    hideCostAndMargin: hideCost, canPrint,
    entry: {
      id: entry.id, voucherType: entry.voucherType, voucherNo: entry.voucherNo, entryDate: entry.entryDate,
      reference: entry.reference ?? '', memo: entry.memo ?? '', status: entry.status,
      reversalOfEntryId: entry.reversalOfEntryId, reversedByEntryId: entry.reversedByEntryId,
    },
    lines: visible.map(line => ({
      id: line.id, lineNo: line.lineNo, accountCode: line.accountCode, accountName: line.accountName,
      divisionName: line.unit ?? 'General', description: line.description ?? '',
      debitMinor: line.debitMinor, creditMinor: line.creditMinor,
    })),
  };
}

export async function getJournalEntryDetail(db: TezAccountDb, organizationId: string, id: string, actor: CostActorContext) {
  const { lines, ...detail } = await withTenantTx(db, organizationId, tx => journalDetailTx(tx, organizationId, id, actor),
    { isolationLevel: 'repeatable read', accessMode: 'read only' });

  return {
    ...detail,
    lines: lines.map(({ debitMinor, creditMinor, ...line }) => ({
      ...line, debit: minorToNumber(debitMinor), credit: minorToNumber(creditMinor),
    })),
  };
}
