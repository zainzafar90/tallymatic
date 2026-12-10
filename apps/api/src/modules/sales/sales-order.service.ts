import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { orderMachine, transition, type OrderDocStatus } from '@tallymatic/accounting-core';
import {
  auditLogs,
  businessUnits,
  customers,
  products,
  salesOrderLines,
  salesOrders,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import {
  minorStringToBigInt,
  minorToNumber,
  mulQtyMinor,
  toMinor,
  type CreateSalesOrderInput,
} from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { lookupCustomerPriceOverridesTx } from '../inventory/price-lists-helpers.js';
import { assertActorInvoiceGuardrailsTx } from './invoice-guard.helper.js';

export async function listSalesOrders(db: TallymaticDb, organizationId: string) {
  return withTenantTx(db, organizationId, async (tx) => {
    const [orders, custRows] = await Promise.all([
      tx.select().from(salesOrders).where(and(eq(salesOrders.organizationId, organizationId), eq(salesOrders.docType, 'SO'))).orderBy(desc(salesOrders.docDate), desc(salesOrders.createdAt)),
      tx.select().from(customers),
    ]);
    const custById = new Map(custRows.map((c) => [c.id, c.businessName]));

    return {
      orders: orders.map((order) => ({
        id: order.id,
        docNumber: order.docNumber,
        customerId: order.customerId,
        customerName: custById.get(order.customerId) ?? 'Customer',
        docDate: order.docDate,
        dueDate: order.dueDate,
        total: minorToNumber(order.totalMinor),
        totalMinor: order.totalMinor.toString(),
        status: order.status,
        notes: order.notes,
      })),
    };
  });
}

export async function createSalesOrder(
  db: TallymaticDb,
  input: CreateSalesOrderInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/sales/orders',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        const defaults = await resolveTenantDefaultsTx(tx, organizationId);
        const [customer] = await tx
          .select()
          .from(customers)
          .where(and(eq(customers.id, payload.customerId), eq(customers.organizationId, organizationId)))
          .limit(1);

        if (!customer) {
          throw new NotFoundError('Customer not found');
        }

        const prodIds = [...new Set(payload.lines.map((l) => l.productId))];
        const [prodRows, priceOverrides, unitRows] = await Promise.all([
          tx
            .select()
            .from(products)
            .where(and(eq(products.organizationId, organizationId), inArray(products.id, prodIds))),
          lookupCustomerPriceOverridesTx(tx, organizationId, customer.id),
          tx.select({ id: businessUnits.id }).from(businessUnits).where(eq(businessUnits.organizationId, organizationId)).orderBy(asc(businessUnits.priorityRank)).limit(1),
        ]);
        const fallbackUnitId = unitRows[0]?.id;

        if (!fallbackUnitId) {
          throw new DomainError('Organization requires at least one business unit', 400, 'NO_BUSINESS_UNIT');
        }

        const prodById = new Map(prodRows.map((p) => [p.id, p]));

        let totalMinor = 0n;
        const guardLines: Array<{
          unitPriceMinor?: string;
          unitPriceMajor?: string | number;
          resolvedUnitPriceMinor: bigint;
          permittedUnitPriceMinor: bigint;
        }> = [];
        const resolved = payload.lines.map((line, idx) => {
          const product = prodById.get(line.productId);

          if (!product) {
            throw new NotFoundError(`Product ${line.productId} not found`);
          }

          const tierRate = priceOverrides.get(product.id);
          const permittedPrice = tierRate ? tierRate.customPriceMinor : product.salePriceMinor;
          let unitPriceMinor = permittedPrice;

          if (line.unitPriceMinor !== undefined) {
            unitPriceMinor = minorStringToBigInt(line.unitPriceMinor);
          } else if (line.unitPriceMajor !== undefined) {
            unitPriceMinor = toMinor(line.unitPriceMajor);
          }

          if (unitPriceMinor < 0n) {
            throw new DomainError(`Unit price cannot be negative for ${product.name}`, 400, 'INVALID_UNIT_PRICE');
          }

          const lineTotalMinor = mulQtyMinor(line.qty, unitPriceMinor);

          guardLines.push({
            unitPriceMinor: line.unitPriceMinor,
            unitPriceMajor: line.unitPriceMajor,
            resolvedUnitPriceMinor: unitPriceMinor,
            permittedUnitPriceMinor: permittedPrice,
          });
          totalMinor += lineTotalMinor;

          return {
            lineNo: idx + 1,
            productId: product.id,
            businessUnitId: product.defaultBusinessUnitId ?? fallbackUnitId,
            qtyOrdered: line.qty,
            qtyReceived: 0,
            qtyBilled: 0,
            unitPriceMinor,
            lineTotalMinor,
          };
        });

        await assertActorInvoiceGuardrailsTx(tx, { organizationId, actorId, lines: guardLines });

        const approvedStatus = transition(orderMachine, 'draft', 'APPROVE', { lines: resolved }).to;
        const docNumber = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'SO', payload.docDate);
        const [order] = await tx
          .insert(salesOrders)
          .values({
            organizationId, branchId: defaults.branchId, docType: 'SO', docNumber, customerId: customer.id,
            docDate: payload.docDate, dueDate: payload.dueDate ?? null, totalMinor,
            status: approvedStatus, notes: payload.notes ?? null,
          })
          .returning();

        if (!order) {
          throw new DomainError('Failed to create sales order', 500, 'SO_INSERT_FAILED');
        }

        await tx.insert(salesOrderLines).values(
          resolved.map((line) => ({
            organizationId,
            orderId: order.id,
            lineNo: line.lineNo,
            productId: line.productId,
            businessUnitId: line.businessUnitId,
            qtyOrdered: line.qtyOrdered.toFixed(4),
            unitPriceMinor: line.unitPriceMinor,
            discountBps: 0,
            taxBps: 0,
            lineTotalMinor: line.lineTotalMinor,
          }))
        );

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'post',
          entityType: 'sales_order',
          entityId: order.id,
          diffJson: { docNumber, totalMinor: totalMinor.toString(), status: approvedStatus, priceValidated: true },
        });

        return { id: order.id, docNumber, status: approvedStatus, totalMinor: totalMinor.toString() };
      },
    });

    return { order: result, replayed };
  });
}

export async function markSalesOrderFulfilled(
  db: TallymaticDb,
  params: { organizationId: string; orderId: string; actorId?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const [order] = await tx
      .select()
      .from(salesOrders)
      .where(and(eq(salesOrders.id, params.orderId), eq(salesOrders.organizationId, params.organizationId)))
      .for('update');

    if (!order) {
      throw new NotFoundError('Sales order not found');
    }

    const nextStatus = transition(orderMachine, order.status as OrderDocStatus, 'COMPLETE', {
      lines: [{ lineNo: 1, qtyOrdered: 1, qtyReceived: 1, qtyBilled: 1 }],
    }).to;

    await tx.update(salesOrders).set({ status: nextStatus }).where(eq(salesOrders.id, order.id));

    return { id: order.id, docNumber: order.docNumber, status: nextStatus };
  });
}
