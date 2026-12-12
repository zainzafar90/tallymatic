import { and, asc, eq, inArray } from 'drizzle-orm';
import { computeDocumentLinePricing, quotationMachine, transition, type QuotationDocStatus } from '@tezaccount/accounting-core';
import {
  auditLogs, businessUnits, customers, employees, products,
  salesOrderLines, salesOrders, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber, pctToBps, toMinor, type UpdateQuotationInput } from '@tezaccount/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { lookupCustomerPriceOverridesTx } from '../inventory/price-lists-helpers.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';
import { assertActorInvoiceGuardrailsTx, type InvoicePriceActor } from './invoice-guard.helper.js';

export async function updateSalesQuotation(
  db: TezAccountDb,
  input: UpdateQuotationInput & InvoicePriceActor & { organizationId: string; quoteId: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [quote] = await tx
      .select()
      .from(salesOrders)
      .where(and(eq(salesOrders.organizationId, input.organizationId), eq(salesOrders.id, input.quoteId), eq(salesOrders.docType, 'SQ')))
      .for('update');

    if (!quote) {
      throw new NotFoundError(`Sales quotation not found: ${input.quoteId}`);
    }

    const nextStatus = transition(quotationMachine, quote.status as QuotationDocStatus, 'EDIT', { lineCount: input.lines.length }).to;

    if (quote.version !== input.expectedVersion) {
      throw new StateConflictError('Quotation was modified by another action; reload and retry', 'STALE_VERSION');
    }

    await assertDateNotLockedTx(tx, input.organizationId, input.actorId, input.docDate);

    const [[customer], unitRows, priceOverrides] = await Promise.all([
      tx.select().from(customers).where(and(eq(customers.id, input.customerId), eq(customers.organizationId, input.organizationId))).limit(1),
      tx.select().from(businessUnits).where(eq(businessUnits.organizationId, input.organizationId)).orderBy(asc(businessUnits.priorityRank)),
      lookupCustomerPriceOverridesTx(tx, input.organizationId, input.customerId),
    ]);

    if (!customer) {
      throw new NotFoundError('Customer not found');
    }

    if (input.salespersonId) {
      const [emp] = await tx
        .select({ id: employees.id })
        .from(employees)
        .where(and(eq(employees.id, input.salespersonId), eq(employees.organizationId, input.organizationId)))
        .limit(1);

      if (!emp) {
        throw new NotFoundError('Salesperson not found in organization');
      }
    }

    const prodIds = [...new Set(input.lines.map((l) => l.productId))];
    const prodRows = await tx
      .select()
      .from(products)
      .where(and(eq(products.organizationId, input.organizationId), inArray(products.id, prodIds)));
    const prodById = new Map(prodRows.map((p) => [p.id, p]));
    const fallbackUnitId = unitRows[0]?.id;

    if (!fallbackUnitId) {
      throw new DomainError('Organization requires at least one business unit', 400, 'NO_BUSINESS_UNIT');
    }

    let totalMinor = 0n;
    const prepared = input.lines.map((line, idx) => {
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
        itemDiscountBps: pctToBps(line.discountPct),
        customerDiscountBps: customer.defaultDiscountBps,
        taxBps: pctToBps(line.taxRatePct),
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
        taxBps: pctToBps(line.taxRatePct),
        lineTotalMinor: priced.lineTotalMinor,
      };
    });

    await assertActorInvoiceGuardrailsTx(tx, {
      organizationId: input.organizationId,
      actorId: input.actorId, isOrgAdmin: input.isOrgAdmin, permissions: input.permissions,
      lines: input.lines.map((l, idx) => ({
        unitPriceMajor: l.unitPriceMajor,
        discountPct: l.discountPct,
        resolvedUnitPriceMinor: prepared[idx]?.unitPriceMinor,
        permittedUnitPriceMinor: prepared[idx]?.permittedPrice,
        appliedDiscountBps: prepared[idx]?.discountBps,
        permittedDiscountBps: customer.defaultDiscountBps,
      })),
    });

    await tx.delete(salesOrderLines).where(and(eq(salesOrderLines.organizationId, input.organizationId), eq(salesOrderLines.orderId, quote.id)));
    await tx.insert(salesOrderLines).values(
      prepared.map((p) => ({
        organizationId: input.organizationId,
        orderId: quote.id,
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

    const nextVersion = quote.version + 1;
    const reference = input.reference?.trim() || null;

    await tx
      .update(salesOrders)
      .set({
        customerId: customer.id,
        salespersonId: input.salespersonId ?? null,
        docDate: input.docDate,
        dueDate: input.dueDate ?? null,
        reference,
        totalMinor,
        status: nextStatus,
        notes: input.notes ?? null,
        version: nextVersion,
        updatedAt: new Date(),
      })
      .where(and(eq(salesOrders.organizationId, input.organizationId), eq(salesOrders.id, quote.id)));

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'edit',
      entityType: 'sales_quotation',
      entityId: quote.id,
      diffJson: { docNumber: quote.docNumber, version: nextVersion, totalMinor: totalMinor.toString(), lineCount: prepared.length },
    });

    return {
      quotation: {
        id: quote.id,
        docNumber: quote.docNumber,
        reference: reference ?? '',
        status: nextStatus,
        version: nextVersion,
        total: minorToNumber(totalMinor),
      },
    };
  });
}

export async function transitionSalesQuotationStatus(
  db: TezAccountDb,
  params: { organizationId: string; quoteId: string; action: 'reject' | 'reopen'; actorId?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const [quote] = await tx
      .select()
      .from(salesOrders)
      .where(and(eq(salesOrders.organizationId, params.organizationId), eq(salesOrders.id, params.quoteId), eq(salesOrders.docType, 'SQ')))
      .for('update');

    if (!quote) {
      throw new NotFoundError(`Sales quotation not found: ${params.quoteId}`);
    }

    const event = params.action === 'reject' ? 'REJECT' : 'REOPEN';
    const nextStatus = transition(quotationMachine, quote.status as QuotationDocStatus, event, {}).to;
    const nextVersion = quote.version + 1;

    await tx
      .update(salesOrders)
      .set({ status: nextStatus, version: nextVersion, updatedAt: new Date() })
      .where(and(eq(salesOrders.organizationId, params.organizationId), eq(salesOrders.id, quote.id)));

    await tx.insert(auditLogs).values({
      organizationId: params.organizationId,
      actorId: params.actorId,
      eventType: params.action,
      entityType: 'sales_quotation',
      entityId: quote.id,
      diffJson: { docNumber: quote.docNumber, from: quote.status, to: nextStatus, version: nextVersion },
    });

    return { quotation: { id: quote.id, docNumber: quote.docNumber, status: nextStatus, version: nextVersion } };
  });
}
