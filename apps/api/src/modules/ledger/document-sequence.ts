import { and, eq } from 'drizzle-orm';
import { documentSequences, type TallymaticTx } from '@tallymatic/db';
import type { VoucherType } from '@tallymatic/shared';

/* Row-locked FOR UPDATE sequence guarantees gapless concurrent numbers */
export async function nextDocumentNumberTx(
  tx: TallymaticTx,
  organizationId: string,
  branchId: string,
  docType: VoucherType,
  fiscalYear = 'FY2026-27'
): Promise<string> {
  const existing = await tx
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

  const row = existing[0];
  if (row) {
    const seq = row.nextNumber;
    await tx
      .update(documentSequences)
      .set({ nextNumber: seq + 1 })
      .where(eq(documentSequences.id, row.id));
    return `${row.prefix || `${docType}-`}${String(seq).padStart(4, '0')}`;
  }

  const prefix = `${docType}-`;
  await tx.insert(documentSequences).values({
    organizationId,
    branchId,
    docType,
    fiscalYear,
    prefix,
    nextNumber: 2,
  });
  return `${prefix}0001`;
}
