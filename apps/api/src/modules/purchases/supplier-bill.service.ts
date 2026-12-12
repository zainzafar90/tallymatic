import { and, asc, eq, inArray } from 'drizzle-orm';
import { addDaysIso } from '@tezaccount/accounting-core';
import {
  auditLogs, businessUnits, invoiceUnitSlices, products, purchaseBillAllocations, supplierBills, suppliers, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import type { DocumentDraftRef, CreateSupplierBillInput } from '@tezaccount/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { consumeDocumentDraftTx, draftFingerprint, draftPostingKey } from '../drafts/document-draft.service.js';
import { persistBillFixedAssetsTx } from '../fixed-assets/bill-asset-persist.helper.js';
import { resolveEffectiveExchangeRateTx } from '../fx/fx-context.helper.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { persistSupplierBillExpenseLinesTx, prepareSupplierBillExpenseLinesTx } from './supplier-bill-expense.helper.js';
import { appendCreditorJournalLines, prepareSupplierBillLines } from './supplier-bill-helpers.js';
import { prepareOrderBillTx } from './goods-receipt-billing.js';
import { createDualClockLotsAndLayersTx } from './purchase-stock.js';
import { recordSupplierPaymentInTx } from './supplier-payment.service.js';

export interface CreateSupplierBillCommand extends CreateSupplierBillInput {
  organizationId: string;
  actorId?: string;
  idempotencyKey?: string;
}

export async function createSupplierBill(db: TezAccountDb, input: CreateSupplierBillCommand & { draft?: DocumentDraftRef }) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId, scope: 'POST:/api/purchases/bills', idempotencyKey: draftPostingKey(input),
      requestPayload: { ...payload, idempotencyKey: undefined, draft: draftFingerprint(input) }, statusCode: 201,
      execute: async () => {
        const draft = await consumeDocumentDraftTx(tx, input, 'bill');

        if (draft?.kind === 'bill') {
          const received = draft.receipt;
          const stale = received && payload.lines.some(line => !received.lines.some(saved =>
            saved.id === line.receiptLineId && saved.expectedBilled === line.expectedBilled));

          if (draft.sourcePoId !== (payload.sourcePoId ?? '') || received?.id !== payload.sourceReceiptId || stale) {
            throw new StateConflictError('The draft source has changed. Save the updated draft before posting.');
          }
        }

        const defaults = await resolveTenantDefaultsTx(tx, organizationId);
        const [supplier] = await tx.select().from(suppliers)
          .where(and(eq(suppliers.id, payload.supplierId), eq(suppliers.organizationId, organizationId)))
          .for('no key update');

        if (!supplier) {
          throw new NotFoundError('Supplier not found');
        }

        if (supplier.status !== 'active') {
          throw new DomainError(`Cannot post bill for archived supplier: ${supplier.businessName}`, 400, 'ARCHIVED_SUPPLIER');
        }

        const fx = await resolveEffectiveExchangeRateTx(tx, {
          organizationId, currencyCode: payload.currencyCode, asOfDate: payload.billDate, explicitRate: payload.exchangeRate,
        });
        const { lines, allocations } = await prepareOrderBillTx(tx, payload, defaults.branchId, fx);
        const productIds = [...new Set(payload.lines.map((l) => l.productId))];
        const [prodRows, unitRows] = await Promise.all([
          productIds.length > 0
            ? tx.select().from(products).where(and(eq(products.organizationId, organizationId), inArray(products.id, productIds))).orderBy(asc(products.id)).for('no key update')
            : Promise.resolve([]),
          tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)),
        ]);
        const archivedProd = prodRows.find((p) => p.status !== 'active');

        if (archivedProd) {
          throw new DomainError(`Cannot purchase archived product: ${archivedProd.name}`, 400, 'ARCHIVED_PRODUCT');
        }

        const fallbackUnit = unitRows.find((u) => u.isDefault) ?? unitRows[0];

        if (!fallbackUnit) {
          throw new DomainError('No active business unit configured', 400, 'NO_BUSINESS_UNIT');
        }

        const billNumber = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'VI', payload.billDate);
        const dueDate = payload.dueDate ?? addDaysIso(payload.billDate, supplier.termDays);
        const productRes = prepareSupplierBillLines({
          billNumber, billDate: payload.billDate, fx, supplier, lines,
          prodById: new Map(prodRows.map((p) => [p.id, p])), fallbackUnitId: fallbackUnit.id,
        });
        const expRes = await prepareSupplierBillExpenseLinesTx(tx, {
          organizationId, billNumber, shipmentRef: payload.shipmentRef ?? null, fx,
          expenseLines: payload.expenseLines ?? [], fallbackUnitId: fallbackUnit.id,
          unitTotalsTxn: productRes.unitTotalsTxn, unitTotalsBase: productRes.unitTotalsBase, journalLines: productRes.journalLines,
        });

        appendCreditorJournalLines({
          billNumber, supplierId: supplier.id, fx,
          unitTotalsTxn: productRes.unitTotalsTxn, unitTotalsBase: productRes.unitTotalsBase, journalLines: productRes.journalLines,
        });

        const { prepared, unitTotalsTxn, unitTotalsBase, journalLines } = productRes;
        const subtotalTxnMinor = productRes.subtotalTxnMinor + expRes.subtotalTxnMinor;
        const taxTxnMinor = productRes.taxTxnMinor + expRes.taxTxnMinor;
        const totalTxnMinor = subtotalTxnMinor + taxTxnMinor;
        const subtotalMinor = productRes.subtotalMinor + expRes.subtotalMinor;
        const taxMinor = productRes.taxMinor + expRes.taxMinor;
        const totalMinor = subtotalMinor + taxMinor;

        const journal = await postJournalInTx(tx, {
          organizationId, branchId: defaults.branchId, actorId, voucherType: 'VI', voucherNo: billNumber,
          entryDate: payload.billDate, reference: payload.reference ?? billNumber, memo: `Supplier Bill ${billNumber} - ${supplier.businessName}`, lines: journalLines,
        });
        const [bill] = await tx.insert(supplierBills).values({
          organizationId, branchId: defaults.branchId, docType: 'VI', billNumber, sourcePoId: payload.sourcePoId ?? null,
          supplierId: supplier.id, billDate: payload.billDate, dueDate, currencyCode: fx.currencyCode, exchangeRate: fx.rateStr,
          shipmentRef: payload.shipmentRef?.trim() || null, reference: payload.reference?.trim() || null, notes: payload.notes?.trim() || null,
          subtotalTxnMinor, taxTxnMinor, totalTxnMinor, paidTxnMinor: 0n,
          balanceDueTxnMinor: totalTxnMinor, subtotalMinor, taxMinor, totalMinor, paidMinor: 0n, balanceDueMinor: totalMinor,
          status: 'approved', journalEntryId: journal.id,
        }).returning();

        if (!bill) {
          throw new DomainError('Failed to persist supplier bill', 500, 'BILL_INSERT_FAILED');
        }

        for (const [unitId, amountBaseMinor] of unitTotalsBase) {
          const amountTxnMinor = unitTotalsTxn.get(unitId) ?? amountBaseMinor;

          await tx.insert(invoiceUnitSlices).values({
            organizationId, documentType: 'VI', documentId: bill.id, businessUnitId: unitId, currencyCode: fx.currencyCode,
            originalTxnMinor: amountTxnMinor, creditedTxnMinor: 0n, paidTxnMinor: 0n, remainingTxnMinor: amountTxnMinor,
            originalAmountMinor: amountBaseMinor, creditedAmountMinor: 0n, paidAmountMinor: 0n, remainingAmountMinor: amountBaseMinor,
          });
        }

        await persistSupplierBillExpenseLinesTx(tx, { organizationId, billId: bill.id, expenses: expRes.preparedExpenses });
        const assetsCreated = await persistBillFixedAssetsTx(tx, {
          organizationId, branchId: defaults.branchId, billId: bill.id, billDate: payload.billDate,
          journalEntryId: journal.id, actorId, pendingAssets: expRes.pendingAssets,
        });

        if (allocations.length) {
          await tx.insert(purchaseBillAllocations).values(allocations.map(a => ({ ...a, organizationId, billId: bill.id })));
        }

        const lots = payload.sourceReceiptId ? [] : await createDualClockLotsAndLayersTx(tx, {
          organizationId, warehouseId: defaults.mainWarehouseId, supplierId: supplier.id, sourceType: 'VI',
          sourceId: bill.id, receivedDate: payload.billDate, lines: prepared,
        });

        const stockLines = prepared.filter(row => row.isStock);
        const lotBusinessUnits = Object.fromEntries(lots.map((id, index) => [id, stockLines[index]?.businessUnitId]));

        await tx.insert(auditLogs).values({
          organizationId, actorId, eventType: 'post', entityType: 'supplier_bill', entityId: bill.id,
          diffJson: { billNumber, lotBusinessUnits, receiptId: payload.sourceReceiptId, currencyCode: fx.currencyCode, exchangeRate: fx.rateStr, totalTxnMinor: totalTxnMinor.toString(), totalMinor: totalMinor.toString(), lotsCreated: lots.length, expenseLines: expRes.preparedExpenses.length, assetsCreated },
        });

        if (payload.inlinePayment) {
          await recordSupplierPaymentInTx(tx, {
            organizationId, actorId, supplierId: supplier.id, billId: bill.id, paymentDate: payload.billDate,
            currencyCode: fx.currencyCode, exchangeRate: payload.inlinePayment.exchangeRate ?? fx.rateStr,
            amountMajor: payload.inlinePayment.amountMajor, whtMajor: payload.inlinePayment.whtMajor,
            paymentMode: payload.inlinePayment.paymentMode, bankAccountCode: payload.inlinePayment.bankAccountCode,
            allocationMode: 'pro_rata', reference: payload.inlinePayment.reference ?? `Inline ${billNumber}`,
            notes: payload.inlinePayment.notes ?? payload.notes,
          });
        }

        return {
          id: bill.id, billNumber, currencyCode: fx.currencyCode, exchangeRate: fx.rateStr,
          totalTxnMinor: totalTxnMinor.toString(), totalMinor: totalMinor.toString(),
          lotsCreated: lots.length, expenseLines: expRes.preparedExpenses.length, assetsCreated,
        };
      },
    });

    return { bill: result, replayed };
  });
}
