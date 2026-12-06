import { eq } from 'drizzle-orm';
import {
  calculateDocumentLine,
  computeEffectiveSaleWarranty,
  type JournalLineInput,
  type LayerConsumptionSplit,
} from '@tallymatic/accounting-core';
import {
  auditLogs,
  costLayerConsumptions,
  customers,
  invoiceUnitSlices,
  products,
  salesInvoiceLines,
  salesInvoices,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import {
  pctToBps,
  toMinor,
  type CreateCombinedInvoiceInput,
  type MinorUnits,
  type WarrantyCapPolicy,
} from '@tallymatic/shared';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { consumeInventoryTx } from '../inventory/lot-consumption.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { buildInvoiceLineJournalLines } from './invoice-journal.js';

export interface CreateInvoiceCommand extends CreateCombinedInvoiceInput {
  organizationId: string;
  warehouseId?: string;
}

export async function createCombinedInvoice(db: TallymaticDb, input: CreateInvoiceCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
    const branchId = input.branchId && input.branchId !== 'branch-main' ? input.branchId : defaults.branchId;
    const warehouseId = input.warehouseId ?? defaults.mainWarehouseId;

    const [customer] = await tx.select().from(customers).where(eq(customers.id, input.customerId));
    if (!customer) throw new Error(`Customer not found: ${input.customerId}`);

    const invoiceNumber = await nextDocumentNumberTx(tx, input.organizationId, branchId, 'SI');
    let subtotalMinor = 0n;
    let discountMinor = 0n;
    let taxMinor = 0n;
    let totalMinor = 0n;

    const sliceTotals = new Map<string, MinorUnits>();
    const journalLinesToPost: JournalLineInput[] = [];
    const preparedLines: Array<{
      lineNo: number;
      productId: string;
      businessUnitId: string;
      lotId: string | null;
      qty: number;
      unitPriceMinor: MinorUnits;
      discountBps: number;
      discountMinor: MinorUnits;
      taxBps: number;
      taxMinor: MinorUnits;
      lineTotalMinor: MinorUnits;
      claimExpiresAt: string | null;
      lotSupplierWarrantyUntil: string | null;
      splits: LayerConsumptionSplit[];
    }> = [];

    for (let i = 0; i < input.lines.length; i++) {
      const reqLine = input.lines[i]!;
      const [product] = await tx.select().from(products).where(eq(products.id, reqLine.productId));
      if (!product) throw new Error(`Product not found: ${reqLine.productId}`);

      const unitId = reqLine.businessUnitId ?? product.defaultBusinessUnitId;
      if (!unitId) throw new Error(`No business unit assigned to product ${product.name}`);

      const pricing = calculateDocumentLine({
        qty: reqLine.qty,
        unitPriceMinor: toMinor(reqLine.unitPriceMajor),
        itemDiscountBps: product.itemDiscountBps,
        customerDiscountBps: customer.defaultDiscountBps,
        explicitLineDiscountBps:
          reqLine.discountPct !== undefined ? pctToBps(reqLine.discountPct) : undefined,
        taxRateBps: pctToBps(reqLine.taxRatePct ?? 0),
      });

      const method =
        product.trackShelfExpiry || product.warrantyCapPolicy === 'capped_by_supplier' ? 'fefo' : 'fifo';
      const { consumed, chosenLotId, chosenLot } = await consumeInventoryTx(tx, {
        productId: product.id, warehouseId, qty: reqLine.qty, method, pinnedLotId: reqLine.lotId,
      });

      const warranty = computeEffectiveSaleWarranty(
        input.invoiceDate,
        {
          warrantyCapPolicy: product.warrantyCapPolicy as WarrantyCapPolicy,
          defaultCustomerWarrantyDays: product.defaultCustomerWarrantyDays,
          supplierWarrantyBufferDays: product.supplierWarrantyBufferDays,
        },
        chosenLot
          ? {
              lotId: chosenLot.id, lotCode: chosenLot.lotCode, receivedDate: chosenLot.receivedDate,
              shelfExpiryDate: chosenLot.shelfExpiryDate, supplierWarrantyUntil: chosenLot.supplierWarrantyUntil,
            }
          : null,
        reqLine.customerWarrantyDaysOverride
      );

      subtotalMinor += pricing.grossMinor;
      discountMinor += pricing.discountMinor;
      taxMinor += pricing.taxMinor;
      totalMinor += pricing.netTotalMinor;
      sliceTotals.set(unitId, (sliceTotals.get(unitId) ?? 0n) + pricing.netTotalMinor);

      journalLinesToPost.push(
        ...buildInvoiceLineJournalLines({
          invoiceNumber, customerId: customer.id, productId: product.id, productName: product.name,
          businessUnitId: unitId, netTotalMinor: pricing.netTotalMinor, taxableMinor: pricing.taxableMinor,
          taxMinor: pricing.taxMinor, cogsMinor: consumed.totalCostMinor,
        })
      );

      preparedLines.push({
        lineNo: i + 1, productId: product.id, businessUnitId: unitId, lotId: chosenLotId,
        qty: reqLine.qty, unitPriceMinor: toMinor(reqLine.unitPriceMajor),
        discountBps: pricing.appliedDiscountBps, discountMinor: pricing.discountMinor,
        taxBps: pctToBps(reqLine.taxRatePct ?? 0), taxMinor: pricing.taxMinor,
        lineTotalMinor: pricing.netTotalMinor, claimExpiresAt: warranty.claimExpiresAt,
        lotSupplierWarrantyUntil: chosenLot?.supplierWarrantyUntil ?? null, splits: consumed.splits,
      });
    }

    const journal = await postJournalInTx(tx, {
      organizationId: input.organizationId, branchId, voucherType: 'SI', voucherNo: invoiceNumber,
      entryDate: input.invoiceDate, reference: input.reference ?? invoiceNumber,
      memo: `Combined invoice ${invoiceNumber} for ${customer.businessName}`, lines: journalLinesToPost,
    });

    const [invoice] = await tx
      .insert(salesInvoices)
      .values({
        organizationId: input.organizationId, branchId, docType: 'SI', invoiceNumber,
        customerId: customer.id, invoiceDate: input.invoiceDate, dueDate: input.dueDate ?? input.invoiceDate,
        subtotalMinor, discountMinor, taxMinor, totalMinor, paidMinor: 0n, creditedMinor: 0n,
        balanceDueMinor: totalMinor, status: 'approved', journalEntryId: journal.id,
        fiscalStatus: 'disabled', reference: input.reference, notes: input.notes,
      })
      .returning();

    const insertedLines = await tx
      .insert(salesInvoiceLines)
      .values(
        preparedLines.map((line) => ({
          organizationId: input.organizationId, invoiceId: invoice!.id, lineNo: line.lineNo,
          productId: line.productId, businessUnitId: line.businessUnitId, warehouseId, lotId: line.lotId,
          qtyUom: String(line.qty), qtyBase: String(line.qty), unitPriceMinor: line.unitPriceMinor,
          discountBps: line.discountBps, discountMinor: line.discountMinor, taxBps: line.taxBps,
          taxMinor: line.taxMinor, lineTotalMinor: line.lineTotalMinor,
          claimExpiresAt: line.claimExpiresAt, lotSupplierWarrantyUntil: line.lotSupplierWarrantyUntil,
        }))
      )
      .returning();

    const consumptions = preparedLines.flatMap((line) =>
      line.splits.map((split) => ({
        organizationId: input.organizationId, costLayerId: split.layerId,
        consumerType: 'SI' as const, consumerId: invoice!.id, qtyConsumedBase: String(split.qtyConsumed),
        unitTotalCostMinor: split.unitTotalCostMinor, totalCostMinor: split.totalCostMinor, journalEntryId: journal.id,
      }))
    );
    if (consumptions.length > 0) await tx.insert(costLayerConsumptions).values(consumptions);

    await tx.insert(invoiceUnitSlices).values(
      [...sliceTotals.entries()].map(([unitId, amount]) => ({
        organizationId: input.organizationId, documentType: 'SI', documentId: invoice!.id,
        businessUnitId: unitId, originalAmountMinor: amount, creditedAmountMinor: 0n,
        paidAmountMinor: 0n, remainingAmountMinor: amount,
      }))
    );

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId, eventType: 'post', entityType: 'sales_invoice',
      entityId: invoice!.id, diffJson: { invoiceNumber, totalMinor: totalMinor.toString(), units: sliceTotals.size },
    });

    return { invoice: invoice!, lines: insertedLines };
  });
}
