import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import {
  validateAndBuildJournalEntry,
  type JournalLineInput,
  type LockDatePolicy,
} from '@tezaccount/accounting-core';
import { accounts, businessUnits, journalEntries, journalLines, orgMemberPolicies, organizations, projects, type TezAccountTx } from '@tezaccount/db';
import { normalizeExchangeRateString, type LockDateMode, type VoucherType } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { assertAccountsAndCashGuardTx } from './cash-overdraft-guard.js';
import { nextDocumentNumberTx } from './document-sequence.js';
import { ensureDefaultCoaAccountsTx } from './ensure-extended-coa.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PostJournalInput {
  organizationId: string;
  branchId: string;
  actorId?: string;
  voucherType: VoucherType;
  voucherNo?: string;
  entryDate: string;
  reference?: string;
  memo?: string;
  sourceEntityType?: string;
  sourceEntityId?: string;
  reversalOfEntryId?: string;
  lockPolicy?: LockDatePolicy;
  accountIdMap?: Map<string, string>;
  lines: JournalLineInput[];
}

export async function resolveActorLockPolicyTx(
  tx: TezAccountTx,
  organizationId: string,
  actorId?: string
): Promise<LockDatePolicy | undefined> {
  if (!actorId || !UUID_RE.test(actorId)) {
    return undefined;
  }

  const [policy] = await tx
    .select({
      lockMode: orgMemberPolicies.lockMode,
      fixedLockDate: orgMemberPolicies.fixedLockDate,
      rollingUnlockDays: orgMemberPolicies.rollingUnlockDays,
    })
    .from(orgMemberPolicies)
    .where(and(eq(orgMemberPolicies.organizationId, organizationId), eq(orgMemberPolicies.userId, actorId)))
    .limit(1)
    .for('share');

  if (!policy || policy.lockMode === 'none') {
    return undefined;
  }

  return {
    mode: policy.lockMode as LockDateMode,
    fixedLockDate: policy.fixedLockDate ?? undefined,
    rollingUnlockDays: policy.rollingUnlockDays,
  };
}

export async function getAccountIdMapTx(
  tx: TezAccountTx,
  organizationId: string
): Promise<Map<string, string>> {
  const rows = await tx
    .select({ id: accounts.id, code: accounts.code })
    .from(accounts)
    .where(eq(accounts.organizationId, organizationId));

  return new Map(rows.map((row) => [row.code, row.id]));
}

export async function postJournalInTx(
  tx: TezAccountTx,
  input: PostJournalInput
): Promise<{ id: string; voucherNo: string }> {
  const [orgRow] = await tx.select({ baseCurrency: organizations.baseCurrency }).from(organizations).where(eq(organizations.id, input.organizationId)).limit(1);
  const baseCurrency = (orgRow?.baseCurrency ?? 'PKR').toUpperCase();
  const normalizedInputLines: JournalLineInput[] = input.lines.map((line) => ({ ...line, currencyCode: (line.currencyCode ?? baseCurrency).toUpperCase() }));
  const voucherNo = input.voucherNo ?? (await nextDocumentNumberTx(tx, input.organizationId, input.branchId, input.voucherType));
  const lockPolicy = input.lockPolicy ?? (await resolveActorLockPolicyTx(tx, input.organizationId, input.actorId));

  const validated = validateAndBuildJournalEntry(
    {
      id: randomUUID(),
      organizationId: input.organizationId,
      voucherType: input.voucherType,
      voucherNo,
      entryDate: input.entryDate,
      reference: input.reference,
      memo: input.memo,
      sourceEntityType: input.sourceEntityType,
      sourceEntityId: input.sourceEntityId,
      lines: normalizedInputLines,
    },
    lockPolicy,
    todayIsoDate()
  );

  const unitIds = [...new Set(validated.lines.map((line) => line.businessUnitId).filter(Boolean))] as string[];
  const projectIds = [...new Set(validated.lines.map((line) => line.projectId).filter(Boolean))] as string[];

  if (unitIds.length > 0) {
    const validUnits = await tx
      .select({ id: businessUnits.id })
      .from(businessUnits)
      .where(and(eq(businessUnits.organizationId, input.organizationId), inArray(businessUnits.id, unitIds)));

    if (validUnits.length !== unitIds.length) {
      throw new DomainError('Journal line references an unknown business unit', 400, 'INVALID_BUSINESS_UNIT');
    }
  }

  if (projectIds.length > 0) {
    const validProjects = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.organizationId, input.organizationId), inArray(projects.id, projectIds)));

    if (validProjects.length !== projectIds.length) {
      throw new DomainError('Journal line references an unknown project', 400, 'INVALID_PROJECT');
    }
  }

  const neededCodes = [...new Set(validated.lines.map((line) => line.accountCode))];
  let accountIds = input.accountIdMap ?? (await getAccountIdMapTx(tx, input.organizationId));

  if (neededCodes.some((code) => !accountIds.has(code))) {
    accountIds = await ensureDefaultCoaAccountsTx(tx, input.organizationId, neededCodes);
  }

  await assertAccountsAndCashGuardTx(tx, {
    organizationId: input.organizationId,
    baseCurrency,
    entryDate: validated.entryDate,
    sourceEntityType: validated.sourceEntityType,
    lines: validated.lines,
    accountIdMap: accountIds,
    isReversal: Boolean(input.reversalOfEntryId),
  });

  const actorUuid = input.actorId && UUID_RE.test(input.actorId) ? input.actorId : undefined;

  /* Insert draft, add lines, then finalize atomically */
  const [entry] = await tx
    .insert(journalEntries)
    .values({
      organizationId: input.organizationId,
      branchId: input.branchId,
      voucherType: validated.voucherType,
      voucherNo: validated.voucherNo,
      entryDate: validated.entryDate,
      reference: validated.reference,
      memo: validated.memo,
      sourceEntityType: validated.sourceEntityType,
      sourceEntityId: validated.sourceEntityId,
      reversalOfEntryId: input.reversalOfEntryId,
      createdBy: actorUuid,
      status: 'draft',
    })
    .returning();

  if (!entry) {
    throw new DomainError('Failed to create journal header', 500, 'JOURNAL_INSERT_FAILED');
  }

  await tx.insert(journalLines).values(
    validated.lines.map((line, index) => {
      const accountId = accountIds.get(line.accountCode);

      if (!accountId) {
        throw new DomainError(`Unknown COA account code: ${line.accountCode}`, 400, 'UNKNOWN_NOMINAL');
      }

      return {
        organizationId: input.organizationId,
        journalEntryId: entry.id,
        lineNo: index + 1,
        accountId,
        description: line.description,
        currencyCode: (line.currencyCode ?? baseCurrency).toUpperCase(),
        exchangeRate: normalizeExchangeRateString(line.exchangeRate ?? '1.00000000'),
        debitTxnMinor: line.debitTxnMinor ?? line.debitBaseMinor,
        creditTxnMinor: line.creditTxnMinor ?? line.creditBaseMinor,
        debitBaseMinor: line.debitBaseMinor,
        creditBaseMinor: line.creditBaseMinor,
        branchId: input.branchId,
        businessUnitId: line.businessUnitId,
        projectId: line.projectId,
        partyType: line.partyType,
        partyId: line.partyId,
        productId: line.productId,
        cashSettledAt: line.cashSettledAt ? new Date(line.cashSettledAt) : undefined,
      };
    })
  );

  await tx
    .update(journalEntries)
    .set({ status: 'posted', postedBy: actorUuid, postedAt: new Date() })
    .where(eq(journalEntries.id, entry.id));

  return { id: entry.id, voucherNo: entry.voucherNo };
}
