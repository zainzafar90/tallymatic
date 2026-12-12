import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import {
  auditLogs,
  businessUnits,
  customers,
  invoiceUnitSlices,
  salesInvoices,
  supplierBills,
  suppliers,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { AccountingValidationError } from '@tezaccount/accounting-core';
import type { PostContraPaymentInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { buildSupplierPaymentPlan } from '../purchases/supplier-payment-plan.js';
import { buildTranchePlan, resolveMoneyMinor } from '../tranches/tranche-plan.js';
import {
  applyContraDocumentUpdatesTx,
  buildContraJournalLines,
  computeContraClearingPairs,
} from './contra-helpers.js';
import { groupSlicesByDocument } from './pdc-settlement-ap.js';

export async function postContraPayment(
  db: TezAccountDb,
  input: PostContraPaymentInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/banking/contra',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        const amountMinor = resolveMoneyMinor(payload.amountMinor, payload.amountMajor, 'contra');

        if (amountMinor <= 0n) {
          throw new DomainError('Contra amount must be positive', 400, 'INVALID_AMOUNT');
        }

        const [defaults, { baseCurrency }] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          resolveOrgBaseCurrencyTx(tx, organizationId),
        ]);
        /* Lock customer then supplier sequentially before documents */
        const [customer] = await tx
          .select()
          .from(customers)
          .where(and(eq(customers.id, payload.customerId), eq(customers.organizationId, organizationId)))
          .for('no key update');
        const [supplier] = await tx
          .select()
          .from(suppliers)
          .where(and(eq(suppliers.id, payload.supplierId), eq(suppliers.organizationId, organizationId)))
          .for('no key update');
        const unitRows = await tx.select().from(businessUnits);

        if (!customer || !supplier) {
          throw new NotFoundError('Customer or supplier not found for contra settlement');
        }

        if (customer.linkedSupplierId !== supplier.id && supplier.linkedCustomerId !== customer.id) {
          throw new AccountingValidationError(
            'Customer and supplier are not linked as the same counterparty',
            'CONTRA_PARTIES_NOT_LINKED'
          );
        }

        const unitById = new Map(unitRows.map((u) => [u.id, u]));
        const openInvoices = payload.invoiceId
          ? await tx
              .select()
              .from(salesInvoices)
              .where(and(eq(salesInvoices.id, payload.invoiceId), eq(salesInvoices.customerId, customer.id)))
              .for('update')
          : await tx
              .select()
              .from(salesInvoices)
              .where(and(eq(salesInvoices.customerId, customer.id), gt(salesInvoices.balanceDueMinor, 0n)))
              .orderBy(asc(salesInvoices.invoiceDate), asc(salesInvoices.id))
              .for('update');
        const openBills = payload.billId
          ? await tx
              .select()
              .from(supplierBills)
              .where(and(eq(supplierBills.id, payload.billId), eq(supplierBills.supplierId, supplier.id)))
              .for('update')
          : await tx
              .select()
              .from(supplierBills)
              .where(
                and(
                  eq(supplierBills.supplierId, supplier.id),
                  eq(supplierBills.docType, 'VI'),
                  eq(supplierBills.currencyCode, baseCurrency),
                  gt(supplierBills.balanceDueMinor, 0n)
                )
              )
              .orderBy(asc(supplierBills.billDate), asc(supplierBills.id))
              .for('update');

        if (openBills.some((b) => b.currencyCode.toUpperCase() !== baseCurrency)) {
          throw new DomainError(
            `Cross-currency contra payments are not supported; only ${baseCurrency} bills can be offset`,
            400,
            'CROSS_CURRENCY_CONTRA_FORBIDDEN'
          );
        }

        const openAr = openInvoices.reduce((sum, i) => sum + i.balanceDueMinor, 0n);
        const openAp = openBills.reduce((sum, b) => sum + b.balanceDueMinor, 0n);

        if (amountMinor > openAr || amountMinor > openAp) {
          throw new DomainError(
            'Contra amount cannot exceed open receivable or open payable balance',
            400,
            'CONTRA_EXCEEDS_OPEN_BALANCE'
          );
        }

        const siSlices = await tx
          .select()
          .from(invoiceUnitSlices)
          .where(and(eq(invoiceUnitSlices.documentType, 'SI'), inArray(invoiceUnitSlices.documentId, openInvoices.map((i) => i.id))))
          .orderBy(asc(invoiceUnitSlices.id))
          .for('update');
        const viSlices = await tx
          .select()
          .from(invoiceUnitSlices)
          .where(and(eq(invoiceUnitSlices.documentType, 'VI'), inArray(invoiceUnitSlices.documentId, openBills.map((b) => b.id))))
          .orderBy(asc(invoiceUnitSlices.id))
          .for('update');
        const siSliceMap = groupSlicesByDocument(siSlices);
        const viSliceMap = groupSlicesByDocument(viSlices);

        const arPlan = await buildTranchePlan(tx, payload.contraDate, {
          targetInvoices: openInvoices,
          invoiceSlicesMap: siSliceMap,
          unitById,
          totalSettledMinor: amountMinor,
          allocationMode: 'pro_rata',
          explicitInvoiceId: payload.invoiceId,
        });
        const apPlan = await buildSupplierPaymentPlan(tx, payload.contraDate, {
          targetBills: openBills,
          slicesByBill: viSliceMap,
          unitById,
          totalSettledMinor: amountMinor,
          allocationMode: 'pro_rata',
          explicitBillId: payload.billId,
        });

        const clearingPairs = computeContraClearingPairs(arPlan.plans, apPlan.planned);
        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'CN');
        const journal = await postJournalInTx(tx, {
          organizationId,
          branchId: defaults.branchId,
          actorId,
          voucherType: 'CN',
          voucherNo,
          entryDate: payload.contraDate,
          reference: payload.reference ?? voucherNo,
          memo: payload.memo ?? `Contra ${customer.businessName} <-> ${supplier.businessName}`,
          lines: buildContraJournalLines({
            voucherNo,
            contraDate: payload.contraDate,
            customerId: customer.id,
            supplierId: supplier.id,
            arPlans: arPlan.plans,
            apPlans: apPlan.planned,
            clearingPairs,
          }),
        });

        await applyContraDocumentUpdatesTx(tx, {
          organizationId,
          contraDate: payload.contraDate,
          journalId: journal.id,
          voucherNo,
          arPlans: arPlan.plans,
          apPlans: apPlan.planned,
          clearingPairs,
          siSliceMap,
          viSliceMap,
        });

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'post',
          entityType: 'contra_payment',
          entityId: journal.id,
          diffJson: { voucherNo, amountMinor: amountMinor.toString(), customerId: customer.id, supplierId: supplier.id },
        });

        return { id: journal.id, voucherNo, amountMinor: amountMinor.toString() };
      },
    });

    return { contra: result, replayed };
  });
}
