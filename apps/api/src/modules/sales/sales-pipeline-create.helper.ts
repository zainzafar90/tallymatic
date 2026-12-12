import { and, asc, eq, inArray } from 'drizzle-orm';
import { computeDocumentLinePricing, quotationMachine, salesOrderMachine, transition } from '@tezaccount/accounting-core';
import {
  auditLogs,
  businessUnits,
  customers,
  employees,
  products,
  salesOrderLines,
  salesOrders,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber, pctToBps, toMinor, type CreateSalesPipelineDocInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { requestDocumentReviewTx } from '../governance/document-review.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';
import { lookupCustomerPriceOverridesTx } from '../inventory/price-lists-helpers.js';
import { assertActorInvoiceGuardrailsTx, type InvoicePriceActor } from './invoice-guard.helper.js';

export async function createSalesPipelineDocTx(
  tx: TezAccountTx,
  input: CreateSalesPipelineDocInput & InvoicePriceActor & { organizationId: string }
) {
  const { organizationId, actorId, isOrgAdmin, permissions, ...payload } = input;

  await assertDateNotLockedTx(tx, organizationId, actorId, payload.docDate);

  const [defaults, [customer], unitRows, priceOverrides] = await Promise.all([
    resolveTenantDefaultsTx(tx, organizationId),
    tx.select().from(customers).where(and(eq(customers.id, payload.customerId), eq(customers.organizationId, organizationId))).limit(1),
    tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)),
    lookupCustomerPriceOverridesTx(tx, organizationId, payload.customerId),
  ]);

  if (!customer) {
    throw new NotFoundError('Customer not found');
  }

  if (payload.salespersonId) {
    const [emp] = await tx
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.id, payload.salespersonId), eq(employees.organizationId, organizationId)))
      .limit(1);

    if (!emp) {
      throw new NotFoundError('Salesperson not found in organization');
    }
  }

  const prodIds = [...new Set(payload.lines.map((l) => l.productId))];
  const prodRows = await tx
    .select()
    .from(products)
    .where(and(eq(products.organizationId, organizationId), inArray(products.id, prodIds)));
  const prodById = new Map(prodRows.map((p) => [p.id, p]));
  const fallbackUnitId = unitRows[0]?.id;

  if (!fallbackUnitId) {
    throw new DomainError('Organization requires at least one business unit', 400, 'NO_BUSINESS_UNIT');
  }

  let totalMinor = 0n;
  const prepared = payload.lines.map((line, idx) => {
    const prod = prodById.get(line.productId);

    if (!prod) {
      throw new NotFoundError(`Product ${line.productId} not found`);
    }

    const tierRate = priceOverrides.get(prod.id);
    const permittedPrice = tierRate ? tierRate.customPriceMinor : prod.salePriceMinor;
    const unitPriceMinor = line.unitPriceMajor !== undefined ? toMinor(line.unitPriceMajor) : permittedPrice;
    const priced = computeDocumentLinePricing({
      qty: line.qty,
      unitPriceMinor,
      itemDiscountBps: pctToBps(line.itemDiscountPct),
      customerDiscountBps: customer.defaultDiscountBps,
      taxBps: pctToBps(line.taxPct),
    });

    totalMinor += priced.lineTotalMinor;

    return {
      lineNo: idx + 1,
      productId: prod.id,
      businessUnitId: line.businessUnitId ?? prod.defaultBusinessUnitId ?? fallbackUnitId,
      qtyOrdered: line.qty.toFixed(4),
      unitPriceMinor,
      permittedPrice,
      discountBps: priced.appliedDiscountBps,
      taxBps: pctToBps(line.taxPct),
      lineTotalMinor: priced.lineTotalMinor,
    };
  });

  await assertActorInvoiceGuardrailsTx(tx, {
    organizationId,
    actorId, isOrgAdmin, permissions,
    lines: payload.lines.map((l, idx) => ({
      unitPriceMajor: l.unitPriceMajor,
      discountPct: l.itemDiscountPct,
      resolvedUnitPriceMinor: prepared[idx]?.unitPriceMinor,
      permittedUnitPriceMinor: prepared[idx]?.permittedPrice,
      appliedDiscountBps: pctToBps(l.itemDiscountPct ?? 0),
      permittedDiscountBps: 0,
    })),
  });

  const docNumber = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, payload.docType, payload.docDate);
  let initialStatus = payload.docType === 'SQ' ? quotationMachine.initial : 'approved';

  if (payload.requestApproval) {
    initialStatus = payload.docType === 'SQ'
      ? transition(quotationMachine, quotationMachine.initial, 'SUBMIT', { lineCount: prepared.length }).to
      : salesOrderMachine.initial;
  }

  const [doc] = await tx
    .insert(salesOrders)
    .values({
      organizationId,
      branchId: defaults.branchId,
      docType: payload.docType,
      docNumber,
      customerId: customer.id,
      salespersonId: payload.salespersonId ?? null,
      docDate: payload.docDate,
      dueDate: payload.dueDate ?? null,
      reference: payload.reference?.trim() || null,
      totalMinor,
      status: initialStatus,
      notes: payload.notes ?? null,
    })
    .returning();

  if (!doc) {
    throw new DomainError('Failed to create sales document', 500, 'SALES_DOC_FAILED');
  }

  await tx.insert(salesOrderLines).values(
    prepared.map((p) => ({
      organizationId,
      orderId: doc.id,
      lineNo: p.lineNo,
      productId: p.productId,
      businessUnitId: p.businessUnitId,
      qtyOrdered: p.qtyOrdered,
      unitPriceMinor: p.unitPriceMinor,
      discountBps: p.discountBps,
      taxBps: p.taxBps,
      lineTotalMinor: p.lineTotalMinor,
    }))
  );

  if (payload.requestApproval) {
    await requestDocumentReviewTx(tx, organizationId, actorId, { type: payload.docType, id: doc.id });
  }

  await tx.insert(auditLogs).values({
    organizationId,
    actorId,
    eventType: 'create',
    entityType: payload.docType === 'SQ' ? 'sales_quotation' : 'sales_order',
    entityId: doc.id,
    diffJson: { docNumber, reference: doc.reference, totalMinor: totalMinor.toString(), lineCount: prepared.length, priceValidated: true },
  });

  return {
    id: doc.id,
    docType: doc.docType,
    docNumber,
    reference: doc.reference ?? null,
    total: minorToNumber(totalMinor),
    status: doc.status,
    version: doc.version,
  };
}
