import { and, eq } from 'drizzle-orm';
import { addDaysIso, claimMachine, transition } from '@tallymatic/accounting-core';
import {
  auditLogs,
  claims,
  inventoryCostLayers,
  products,
  stockLots,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import type { ClaimStatus, SettleSupplierRmaInput } from '@tallymatic/shared';
import { StateConflictError } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { postJournalInTx } from '../ledger/journal-writer.js';

export interface SettleRmaCommand extends SettleSupplierRmaInput {
  organizationId: string;
}

export async function settleSupplierRma(db: TallymaticDb, input: SettleRmaCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
    const [claim] = await tx.select().from(claims).where(eq(claims.id, input.claimId)).for('update');
    if (!claim) throw new Error(`Claim not found: ${input.claimId}`);
    const nextTransition = transition(claimMachine, claim.claimStatus as ClaimStatus, 'SETTLE_RMA', {
      warrantyEligible: true,
      hasRmaOutcome: true,
    });

    const [product] = await tx.select().from(products).where(eq(products.id, claim.productId));
    if (!product) throw new Error(`Product not found: ${claim.productId}`);

    const qty = Number(claim.qtyBase);
    const totalCostMinor = product.purchaseCostMinor * BigInt(Math.max(1, Math.round(qty)));

    const debitAccount =
      input.outcome === 'supplier_replacement'
        ? '230101'
        : input.outcome === 'supplier_credit'
          ? '120101'
          : '510301';

    const journal = await postJournalInTx(tx, {
      organizationId: input.organizationId,
      branchId: defaults.branchId,
      voucherType: 'CLM',
      entryDate: input.settledDate,
      reference: claim.claimNumber,
      memo: `Supplier RMA ${input.outcome} for ${claim.claimNumber}`,
      lines: [
        {
          accountCode: debitAccount,
          description: `${claim.claimNumber} RMA ${input.outcome}`,
          debitBaseMinor: totalCostMinor,
          creditBaseMinor: 0n,
          businessUnitId: claim.businessUnitId,
          partyType: claim.supplierId ? 'supplier' : undefined,
          partyId: claim.supplierId ?? undefined,
          productId: product.id,
        },
        {
          accountCode: '230102',
          description: `${claim.claimNumber} clear quarantine stock`,
          debitBaseMinor: 0n,
          creditBaseMinor: totalCostMinor,
          businessUnitId: claim.businessUnitId,
          productId: product.id,
        },
      ],
    });

    if (input.outcome === 'supplier_replacement') {
      const freshWarrantyDays = product.defaultSupplierWarrantyDays ?? 90;
      const [newLot] = await tx
        .insert(stockLots)
        .values({
          organizationId: input.organizationId,
          productId: product.id,
          warehouseId: defaults.mainWarehouseId,
          supplierId: claim.supplierId,
          lotCode: `RMA-REPL-${claim.claimNumber}`,
          receivedDate: input.settledDate,
          supplierWarrantyUntil: addDaysIso(input.settledDate, freshWarrantyDays),
          sourceDocType: 'CLM',
          sourceDocId: claim.id,
          qtyReceivedBase: String(qty),
          qtyRemainingBase: String(qty),
        })
        .returning();

      await tx.insert(inventoryCostLayers).values({
        organizationId: input.organizationId,
        productId: product.id,
        warehouseId: defaults.mainWarehouseId,
        lotId: newLot!.id,
        layerDate: input.settledDate,
        sourceType: 'CLM',
        sourceId: claim.id,
        qtyInBase: String(qty),
        qtyRemainingBase: String(qty),
        unitCostMinor: product.purchaseCostMinor,
      });
    }

    const updated = await tx
      .update(claims)
      .set({ claimStatus: nextTransition.to, resolution: input.outcome })
      .where(and(eq(claims.id, claim.id), eq(claims.claimStatus, nextTransition.from)))
      .returning({ id: claims.id });
    if (updated.length === 0) {
      throw new StateConflictError(`Concurrent state update on claim ${claim.claimNumber}`);
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      eventType: 'post',
      entityType: 'supplier_rma',
      entityId: claim.id,
      diffJson: { claimNumber: claim.claimNumber, outcome: input.outcome, journalId: journal.id },
    });

    return {
      claimNumber: claim.claimNumber,
      supplierRmaStatus: input.outcome,
    };
  });
}
