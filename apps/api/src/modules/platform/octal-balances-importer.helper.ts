import { and, eq, inArray } from 'drizzle-orm';
import type { JournalLineInput } from '@tallymatic/accounting-core';
import { accounts, type TallymaticTx } from '@tallymatic/db';
import { toMinor } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import type { ImportRowError } from './octal-opening-importer.helper.js';

function parseNonNegMinor(raw: string | number | undefined): bigint | null {
  try {
    const val = toMinor(raw === undefined || raw === '' ? 0 : raw);

    return val >= 0n ? val : null;
  } catch {
    return null;
  }
}

export async function importOpeningBalancesTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    branchId: string;
    actorId?: string;
    entryDate: string;
    dryRun: boolean;
    parsed: Array<Record<string, string>>;
  }
): Promise<{ importedRows: number; skippedRows: number; errors: ImportRowError[] }> {
  const codes = [...new Set(params.parsed.map((r) => r.accountcode || r.code || '').filter(Boolean))];
  const acctRows =
    codes.length > 0
      ? await tx.select().from(accounts).where(and(eq(accounts.organizationId, params.organizationId), inArray(accounts.code, codes)))
      : [];
  const activeByCode = new Map(acctRows.filter((a) => a.status === 'active').map((a) => [a.code, a]));
  const glLines: JournalLineInput[] = [];
  const errors: ImportRowError[] = [];
  let importedRows = 0;
  let skippedRows = 0;
  let totalDr = 0n;
  let totalCr = 0n;

  for (let i = 0; i < params.parsed.length; i++) {
    const r = params.parsed[i] ?? {};
    const code = r.accountcode || r.code || '';

    if (!activeByCode.has(code)) {
      errors.push({ row: i + 2, reason: `Unknown or inactive account ${code}` });
      skippedRows += 1;
      continue;
    }

    const dr = parseNonNegMinor(r.debit);
    const cr = parseNonNegMinor(r.credit);

    if (dr === null || cr === null) {
      errors.push({ row: i + 2, reason: 'Debit and credit amounts must be non-negative numbers' });
      skippedRows += 1;
      continue;
    }

    if ((dr > 0n && cr > 0n) || (dr === 0n && cr === 0n)) {
      errors.push({ row: i + 2, reason: 'Row must have strictly debit OR credit' });
      skippedRows += 1;
      continue;
    }

    totalDr += dr;
    totalCr += cr;
    glLines.push({ accountCode: code, description: r.memo || 'Imported Opening Balance', debitBaseMinor: dr, creditBaseMinor: cr });
    importedRows += 1;
  }

  if (!params.dryRun && errors.length > 0) {
    throw new DomainError(
      `Opening balance import rejected: ${errors.length} invalid row(s) (${errors[0]?.reason ?? 'validation failed'})`,
      400,
      'INVALID_OPENING_BALANCES'
    );
  }

  if (totalDr !== totalCr) {
    throw new DomainError(`Opening balance trial balance mismatch (Dr ${totalDr} != Cr ${totalCr})`, 400, 'UNBALANCED_IMPORT');
  }

  if (!params.dryRun && glLines.length < 2) {
    throw new DomainError('Opening balance import requires at least 2 valid balanced rows', 400, 'EMPTY_OPENING_BALANCES');
  }

  if (!params.dryRun && glLines.length >= 2) {
    const voucherNo = await nextDocumentNumberTx(tx, params.organizationId, params.branchId, 'JN');

    await postJournalInTx(tx, {
      organizationId: params.organizationId,
      branchId: params.branchId,
      actorId: params.actorId,
      voucherType: 'JN',
      voucherNo,
      entryDate: params.entryDate,
      memo: `Octal Opening Balance Import (${glLines.length} accounts)`,
      lines: glLines,
    });
  }

  return { importedRows, skippedRows, errors };
}
