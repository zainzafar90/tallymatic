import { and, eq } from 'drizzle-orm';
import { branches, documentSequences, type TezAccountTx } from '@tezaccount/db';
import type { VoucherType } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { currentFiscalYear } from '../../infra/tenant-context.js';

function formatFiscalYearTag(fiscalYear: string): string {
  const match = fiscalYear.match(/(\d{4})-(\d{2})/);

  if (match && match[1] && match[2]) {
    return `${match[1].slice(-2)}${match[2]}`;
  }

  return fiscalYear.replace(/[^A-Za-z0-9]/g, '').slice(-4) || '0000';
}

function resolveFiscalYear(fiscalYearOrDate?: string): string {
  if (!fiscalYearOrDate) {
    return currentFiscalYear();
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(fiscalYearOrDate)) {
    return currentFiscalYear(fiscalYearOrDate);
  }

  return fiscalYearOrDate;
}

function formatBranchTag(code: string | undefined, branchId: string): string {
  const raw = (code ?? 'MAIN').trim();

  if (/^[A-Z0-9]{1,8}$/.test(raw)) {
    return raw;
  }

  const base = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || 'BR';
  const idTail = branchId.replace(/[^A-Za-z0-9]/g, '').slice(-3).toUpperCase();

  return `${base}${idTail}`;
}

export async function nextDocumentNumberTx(
  tx: TezAccountTx,
  organizationId: string,
  branchId: string,
  docType: VoucherType | 'TRF' | 'OB',
  fiscalYearOrDate?: string
): Promise<string> {
  const fiscalYear = resolveFiscalYear(fiscalYearOrDate);
  const [branchRow] = await tx
    .select({ code: branches.code })
    .from(branches)
    .where(and(eq(branches.id, branchId), eq(branches.organizationId, organizationId)))
    .limit(1);
  const branchTag = formatBranchTag(branchRow?.code, branchId);
  /* Include branch code and FY tag so multi-branch sequences never collide */
  const prefix = `${docType}-${branchTag}-${formatFiscalYearTag(fiscalYear)}-`;

  await tx
    .insert(documentSequences)
    .values({
      organizationId,
      branchId,
      docType,
      fiscalYear,
      prefix,
      nextNumber: 1,
    })
    .onConflictDoNothing();

  const [row] = await tx
    .select()
    .from(documentSequences)
    .where(
      and(
        eq(documentSequences.organizationId, organizationId),
        eq(documentSequences.branchId, branchId),
        eq(documentSequences.docType, docType),
        eq(documentSequences.fiscalYear, fiscalYear)
      )
    )
    .for('update');

  if (!row) {
    throw new DomainError(`Unable to lock document sequence for ${docType}`, 500, 'SEQUENCE_LOCK_FAILED');
  }

  const seq = row.nextNumber;

  await tx
    .update(documentSequences)
    .set({ nextNumber: seq + 1 })
    .where(eq(documentSequences.id, row.id));

  return `${row.prefix || prefix}${String(seq).padStart(4, '0')}`;
}

export async function nextMasterCodeTx(
  tx: TezAccountTx,
  organizationId: string,
  entityCode: 'CUST' | 'SUP' | 'SKU'
): Promise<string> {
  const prefix = `${entityCode}-`;
  const scope = 'MASTER';
  const [defaultBranch] = await tx
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.organizationId, organizationId), eq(branches.isDefault, true)))
    .limit(1);

  if (!defaultBranch) {
    throw new DomainError('Default branch is required for master codes', 400, 'TENANT_INCOMPLETE');
  }

  const branchId = defaultBranch.id;

  await tx
    .insert(documentSequences)
    .values({
      organizationId,
      branchId,
      docType: entityCode,
      fiscalYear: scope,
      prefix,
      nextNumber: 1,
    })
    .onConflictDoNothing();

  const [row] = await tx
    .select()
    .from(documentSequences)
    .where(
      and(
        eq(documentSequences.organizationId, organizationId),
        eq(documentSequences.branchId, branchId),
        eq(documentSequences.docType, entityCode),
        eq(documentSequences.fiscalYear, scope)
      )
    )
    .for('update');

  if (!row) {
    throw new DomainError(`Unable to lock master sequence for ${entityCode}`, 500, 'SEQUENCE_LOCK_FAILED');
  }

  const seq = row.nextNumber;

  await tx
    .update(documentSequences)
    .set({ nextNumber: seq + 1 })
    .where(eq(documentSequences.id, row.id));

  return `${row.prefix || prefix}${String(seq).padStart(4, '0')}`;
}
