import { and, eq, inArray } from 'drizzle-orm';
import { addDaysIso } from '@tallymatic/accounting-core';
import {
  auditLogs,
  businessUnits,
  invoiceUnitSlices,
  products,
  supplierBills,
  suppliers,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import type { CreateSupplierBillInput } from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import {
  persistSupplierBillExpenseLinesTx,
  prepareSupplierBillExpenseLinesTx,
} from './supplier-bill-expense.helper.js';
import {
  appendCreditorJournalLines,
  createDualClockLotsAndLayersTx,
  prepareSupplierBillLines,
} from './supplier-bill-helpers.js';
import { reconcileLinkedPurchaseOrderTx } from './supplier-bill-reconcile.js';
import { recordSupplierPaymentInTx } from './supplier-payment.service.js';

export interface CreateSupplierBillCommand extends CreateSupplierBillInput {
  organizationId: string;
  actorId?: string;
  idempotencyKey?: string;
}

export async function createSupplierBill(db: TallymaticDb, input: CreateSupplierBillCommand) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/purchases/bills',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        const defaults = await resolveTenantDefaultsTx(tx, organizationId);
        const [supplier] = await tx
          .select()
          .from(suppliers)
          .where(and(eq(suppliers.id, payload.supplierId), eq(suppliers.organizationId, organizationId)))
          .for('no key update');

        if (!supplier) {
          throw new NotFoundError('Supplier not found');
        }

        const productIds = [...new Set(payload.lines.map((l) => l.productId))];
        const [prodRows, unitRows] = await Promise.all([
          productIds.length > 0
            ? tx
                .select()
                .from(products)
                .where(and(eq(products.organizationId, organizationId), inArray(products.id, productIds)))
            : Promise.resolve([]),
          tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)),
        ]);
        const fallbackUnit = unitRows.find((u) => u.isDefault) ?? unitRows[0];

        if (!fallbackUnit) {
          throw new DomainError('No active business unit configured', 400, 'NO_BUSINESS_UNIT');
        }

        const billNumber = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'VI', payload.billDate);
        const dueDate = payload.dueDate ?? addDaysIso(payload.billDate, supplier.termDays);
        const productRes = prepareSupplierBillLines({
          billNumber,
          billDate: payload.billDate,
          supplier,
          lines: payload.lines,
          prodById: new Map(prodRows.map((p) => [p.id, p])),
          fallbackUnitId: fallbackUnit.id,
        });
        const expRes = await prepareSupplierBillExpenseLinesTx(tx, {
          organizationId,
          billNumber,
          expenseLines: payload.expenseLines ?? [],
          fallbackUnitId: fallbackUnit.id,
          unitTotals: productRes.unitTotals,
          journalLines: productRes.journalLines,
        });

        appendCreditorJournalLines({
          billNumber,
          supplierId: supplier.id,
          unitTotals: productRes.unitTotals,
          journalLines: productRes.journalLines,
        });

        const { prepared, unitTotals, journalLines } = productRes;
        const subtotalMinor = productRes.subtotalMinor + expRes.subtotalMinor;
        const taxMinor = productRes.taxMinor + expRes.taxMinor;

        if (payload.sourcePoId) {
          await reconcileLinkedPurchaseOrderTx(tx, {
            sourcePoId: payload.sourcePoId,
            supplierId: supplier.id,
            allowOverbilling: payload.allowOverbilling,
            lines: prepared,
          });
        }

        const totalMinor = subtotalMinor + taxMinor;
        const journal = await postJournalInTx(tx, {
          organizationId,
          branchId: defaults.branchId,
          actorId,
          voucherType: 'VI',
          voucherNo: billNumber,
          entryDate: payload.billDate,
          reference: payload.reference ?? billNumber,
          memo: `Supplier Bill ${billNumber} - ${supplier.businessName}`,
          lines: journalLines,
        });

        const [bill] = await tx
          .insert(supplierBills)
          .values({
            organizationId,
            branchId: defaults.branchId,
            docType: 'VI',
            billNumber,
            sourcePoId: payload.sourcePoId ?? null,
            supplierId: supplier.id,
            billDate: payload.billDate,
            dueDate,
            subtotalMinor,
            taxMinor,
            totalMinor,
            paidMinor: 0n,
            balanceDueMinor: totalMinor,
            status: 'approved',
            journalEntryId: journal.id,
          })
          .returning();

        if (!bill) {
          throw new DomainError('Failed to persist supplier bill', 500, 'BILL_INSERT_FAILED');
        }

        for (const [unitId, amountMinor] of unitTotals) {
          await tx.insert(invoiceUnitSlices).values({
            organizationId,
            documentType: 'VI',
            documentId: bill.id,
            businessUnitId: unitId,
            originalAmountMinor: amountMinor,
            creditedAmountMinor: 0n,
            paidAmountMinor: 0n,
            remainingAmountMinor: amountMinor,
          });
        }

        await persistSupplierBillExpenseLinesTx(tx, {
          organizationId,
          billId: bill.id,
          expenses: expRes.preparedExpenses,
        });
        await createDualClockLotsAndLayersTx(tx, {
          organizationId,
          warehouseId: defaults.mainWarehouseId,
          supplierId: supplier.id,
          billId: bill.id,
          billDate: payload.billDate,
          lines: prepared,
        });

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'post',
          entityType: 'supplier_bill',
          entityId: bill.id,
          diffJson: {
            billNumber,
            totalMinor: totalMinor.toString(),
            lotsCreated: prepared.length,
            expenseLines: expRes.preparedExpenses.length,
          },
        });

        if (payload.inlinePayment) {
          await recordSupplierPaymentInTx(tx, {
            organizationId,
            actorId,
            supplierId: supplier.id,
            billId: bill.id,
            paymentDate: payload.billDate,
            amountMajor: payload.inlinePayment.amountMajor,
            whtMajor: payload.inlinePayment.whtMajor,
            paymentMode: payload.inlinePayment.paymentMode,
            bankAccountCode: payload.inlinePayment.bankAccountCode,
            allocationMode: 'pro_rata',
            reference: payload.inlinePayment.reference ?? `Inline ${billNumber}`,
          });
        }

        return {
          id: bill.id,
          billNumber,
          totalMinor: totalMinor.toString(),
          lotsCreated: prepared.length,
          expenseLines: expRes.preparedExpenses.length,
        };
      },
    });

    return { bill: result, replayed };
  });
}
