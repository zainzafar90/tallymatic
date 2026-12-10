import { and, eq, inArray, sql } from 'drizzle-orm';
import type { JournalLineInput } from '@tezaccount/accounting-core';
import { accounts, importBatches, type TezAccountTx } from '@tezaccount/db';
import { DomainError } from '../../infra/errors.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { sanitizeMoneyCsv } from './csv-parser.helper.js';
import type { ImportRowError } from './octal-opening-importer.helper.js';

const BLOCKED_RAW_TB_CONTROLS = new Set<string>([
  NOMINAL_CODES.DEBTORS,
  NOMINAL_CODES.TRADE_CREDITORS,
  NOMINAL_CODES.CUSTOMER_ADVANCE,
  NOMINAL_CODES.STOCK,
  NOMINAL_CODES.QUARANTINE_STOCK,
]);

async function assertNoPriorOpeningImportTx(tx: TezAccountTx, organizationId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${organizationId}:octal-opening`}, 0))`);

  const [prior] = await tx
    .select({ id: importBatches.id })
    .from(importBatches)
    .where(and(eq(importBatches.organizationId, organizationId), eq(importBatches.entityType, 'opening_balances'), eq(importBatches.status, 'imported')))
    .limit(1);

  if (prior) {
    throw new DomainError('Opening balances were already imported; post an adjustment journal instead', 409, 'OPENING_ALREADY_IMPORTED');
  }
}

export async function importOpeningBalancesTx(
  tx: TezAccountTx,
  params: {
    organizationId: string;
    branchId: string;
    actorId?: string;
    entryDate: string;
    dryRun: boolean;
    parsed: Array<Record<string, string>>;
  }
): Promise<{ importedRows: number; skippedRows: number; errors: ImportRowError[] }> {
  await assertNoPriorOpeningImportTx(tx, params.organizationId);

  const codes = [...new Set(params.parsed.map((r) => r.accountcode || r.nominalcode || r.code || '').filter(Boolean))];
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

    if (r.__overflowcols) {
      errors.push({ row: i + 2, reason: 'Row has extra unquoted comma columns; quote amounts containing commas' });
      skippedRows += 1;
      continue;
    }

    const code = r.accountcode || r.nominalcode || r.code || '';
    const acct = activeByCode.get(code);

    if (BLOCKED_RAW_TB_CONTROLS.has(code) || acct?.isControlAccount) {
      errors.push({
        row: i + 2,
        reason: `Control account ${code} cannot be imported as raw TB; use customer_opening_balances, supplier_opening_balances, or products_opening_stock`,
      });
      skippedRows += 1;
      continue;
    }

    if (!acct) {
      errors.push({ row: i + 2, reason: `Unknown or inactive account ${code}` });
      skippedRows += 1;
      continue;
    }

    const dr = sanitizeMoneyCsv(r.debit ?? r.closingdebit ?? r.openingdebit);
    const cr = sanitizeMoneyCsv(r.credit ?? r.closingcredit ?? r.openingcredit);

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
    glLines.push({
      accountCode: code,
      description: r.memo || r.description || r.name || 'Imported Opening Balance',
      debitBaseMinor: dr,
      creditBaseMinor: cr,
    });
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
      memo: `Opening Balance Import (${glLines.length} accounts)`,
      lines: glLines,
    });
  }

  return { importedRows, skippedRows, errors };
}
