import { and, eq } from 'drizzle-orm';
import type { JournalLineInput } from '@tallymatic/accounting-core';
import {
  interUnitClearingEntries,
  receiptUnitAllocations,
  salesInvoiceLines,
  type salesInvoices,
  type TallymaticTx,
} from '@tallymatic/db';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { resolveCreditNoteUnitBalanceTx } from './credit-note-units.helper.js';
import { resolveRemainingCreditByUnitTx } from './credit-offset-credit.helper.js';
import { allocateWhtShares } from './tranche-journal.js';

export async function buildCreditOffsetJournalLinesTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    creditDoc: typeof salesInvoices.$inferSelect;
    targetInvoiceNumber: string;
    appliedMinor: bigint;
    targetAllocations: Array<{ businessUnitId: string; allocatedMinor: bigint }>;
  }
): Promise<{
  glLines: JournalLineInput[];
  crossClearings: Array<{ fromUnitId: string | null; toUnitId: string; amountMinor: bigint }>;
  sourceUnitDebits: Record<string, string>;
}> {
  const perDocUnits = await resolveCreditNoteUnitBalanceTx(tx, params.organizationId, params.creditDoc.id);
  let sourceEntries: Array<[string, bigint]>;

  if (perDocUnits !== null) {
    sourceEntries = [...perDocUnits.entries()].filter(([, amt]) => amt > 0n);
  } else {
    const [creditLines, availByUnit] = await Promise.all([
      tx
        .select({ businessUnitId: salesInvoiceLines.businessUnitId, lineTotalMinor: salesInvoiceLines.lineTotalMinor })
        .from(salesInvoiceLines)
        .where(and(eq(salesInvoiceLines.organizationId, params.organizationId), eq(salesInvoiceLines.invoiceId, params.creditDoc.id))),
      resolveRemainingCreditByUnitTx(tx, params.organizationId, params.creditDoc.customerId),
    ]);
    const scUnitTotals = new Map<string, bigint>();

    for (const line of creditLines) {
      scUnitTotals.set(line.businessUnitId, (scUnitTotals.get(line.businessUnitId) ?? 0n) + line.lineTotalMinor);
    }

    const eligible: Array<[string, bigint]> = [];

    for (const [unitId, scAmt] of scUnitTotals.entries()) {
      const avail = availByUnit.get(unitId) ?? 0n;
      const capped = avail < scAmt ? avail : scAmt;

      if (capped > 0n) {
        eligible.push([unitId, capped]);
      }
    }

    sourceEntries = eligible.length > 0 ? eligible : [...availByUnit.entries()].filter(([, amt]) => amt > 0n);
  }

  const glLines: JournalLineInput[] = [];
  const sourceShares: Array<{ unitId: string | null; remaining: bigint }> = [];
  const sourceUnitDebits: Record<string, string> = {};
  const sourceSum = sourceEntries.reduce((s, [, a]) => s + a, 0n);
  const fromUnitsTotal = sourceSum < params.appliedMinor ? sourceSum : params.appliedMinor;

  if (sourceEntries.length > 0 && fromUnitsTotal > 0n) {
    const splits = allocateWhtShares(
      sourceEntries.map(([, amt]) => amt),
      fromUnitsTotal
    );

    sourceEntries.forEach(([unitId], idx) => {
      const amt = splits[idx] ?? 0n;

      if (amt > 0n) {
        sourceShares.push({ unitId, remaining: amt });
        sourceUnitDebits[unitId] = amt.toString();
        glLines.push({
          accountCode: NOMINAL_CODES.DEBTORS,
          description: `Offset ${params.creditDoc.invoiceNumber} to ${params.targetInvoiceNumber}`,
          debitBaseMinor: amt,
          creditBaseMinor: 0n,
          businessUnitId: unitId,
          partyType: 'customer',
          partyId: params.creditDoc.customerId,
        });
      }
    });
  }

  const unallocatedPart = params.appliedMinor - fromUnitsTotal;

  if (unallocatedPart > 0n) {
    sourceShares.push({ unitId: null, remaining: unallocatedPart });
    glLines.push({
      accountCode: NOMINAL_CODES.DEBTORS,
      description: `Offset ${params.creditDoc.invoiceNumber} to ${params.targetInvoiceNumber}`,
      debitBaseMinor: unallocatedPart,
      creditBaseMinor: 0n,
      partyType: 'customer',
      partyId: params.creditDoc.customerId,
    });
  }

  const crossClearings: Array<{ fromUnitId: string | null; toUnitId: string; amountMinor: bigint }> = [];

  for (const target of params.targetAllocations) {
    if (target.allocatedMinor <= 0n) {
      continue;
    }

    glLines.push({
      accountCode: NOMINAL_CODES.DEBTORS,
      description: `Apply ${params.creditDoc.invoiceNumber} on ${params.targetInvoiceNumber}`,
      debitBaseMinor: 0n,
      creditBaseMinor: target.allocatedMinor,
      businessUnitId: target.businessUnitId,
      partyType: 'customer',
      partyId: params.creditDoc.customerId,
    });

    let need = target.allocatedMinor;

    for (const src of sourceShares) {
      if (need <= 0n) {
        break;
      }

      if (src.remaining <= 0n) {
        continue;
      }

      const take = src.remaining < need ? src.remaining : need;

      src.remaining -= take;
      need -= take;

      if (src.unitId !== target.businessUnitId) {
        crossClearings.push({ fromUnitId: src.unitId, toUnitId: target.businessUnitId, amountMinor: take });
      }
    }
  }

  return { glLines, crossClearings, sourceUnitDebits };
}

export async function persistCreditOffsetLinksTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    offsetDate: string;
    creditId: string;
    creditNumber: string;
    targetInvoiceId: string;
    targetInvoiceNumber: string;
    journalId: string;
    targetAllocations: Array<{ businessUnitId: string; allocatedMinor: bigint }>;
    crossClearings: Array<{ fromUnitId: string | null; toUnitId: string; amountMinor: bigint }>;
  }
): Promise<void> {
  for (const alloc of params.targetAllocations) {
    if (alloc.allocatedMinor <= 0n) {
      continue;
    }

    await tx.insert(receiptUnitAllocations).values({
      organizationId: params.organizationId,
      settlementType: 'SC_OFFSET',
      settlementId: params.journalId,
      documentId: params.targetInvoiceId,
      businessUnitId: alloc.businessUnitId,
      allocationMode: 'pro_rata',
      allocatedAmountMinor: alloc.allocatedMinor,
      cashAmountMinor: 0n,
      cashAccountId: null,
    });
  }

  for (const clr of params.crossClearings) {
    await tx.insert(interUnitClearingEntries).values({
      organizationId: params.organizationId,
      entryDate: params.offsetDate,
      reason: 'credit_offset_reclass',
      fromUnitId: clr.fromUnitId,
      toUnitId: clr.toUnitId,
      amountMinor: clr.amountMinor,
      sourceEntityType: 'sales_credit_offset',
      sourceEntityId: params.creditId,
      journalEntryId: params.journalId,
      notes: `${params.creditNumber} -> ${params.targetInvoiceNumber}`,
    });
  }
}
