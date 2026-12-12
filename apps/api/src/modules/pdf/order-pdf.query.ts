import { and, asc, eq } from 'drizzle-orm';
import { customers, products, purchaseOrderLines, purchaseOrders, salesOrderLines, salesOrders, suppliers, type TezAccountTx } from '@tezaccount/db';
import { CURRENCY_BY_CODE, formatDisplayDate, formatMinor, minorToDecimalString, mulQtyMinor, toMinor } from '@tezaccount/shared';
import { ForbiddenError, NotFoundError } from '../../infra/errors.js';
import type { AuthenticatedContext } from '../../infra/tenant-context.js';
import type { PrintDocument } from './document-pdf.renderer.js';
import { isCostHiddenForActorTx } from './pdf-access.helper.js';
import { A4_CONTENT_W, type OrgLetterhead } from './pdf-core.helper.js';

interface OrderLine {
  code: string;
  name: string;
  qty: string;
  rate: bigint;
  amount: bigint;
  discountBps?: number;
  taxBps?: number;
}

export function documentAmount(minor: bigint, currency: string) {
  const digits = CURRENCY_BY_CODE.get(currency)?.minorDigits ?? 2;

  return digits === 0 ? minor.toLocaleString('en-US') : formatMinor(minor, '', digits).trim();
}

export function quantityText(units: bigint) {
  return minorToDecimalString(units, 4).replace(/0+$/, '').replace(/\.$/, '');
}

function orderTable(lines: OrderLine[], currency: string, total: bigint): Pick<PrintDocument, 'columns' | 'rows' | 'totals'> {
  const adjustments = lines.some(line => line.discountBps || line.taxBps);
  const money = (value: bigint) => documentAmount(value, currency);
  const pct = (bps?: number) => bps ? String(bps / 100) + '%' : '-';
  const right = (label: string, width: number) => ({ label, width, align: 'right' as const });
  const qty = lines.reduce((sum, line) => sum + toMinor(line.qty, 4), 0n);

  return {
    columns: [
      { label: 'Product', width: A4_CONTENT_W - (adjustments ? 319 : 219) },
      right('Qty', 55), right('Rate', 76),
      ...adjustments ? [right('Discount', 55), right('Tax', 45)] : [],
      right('Amount', 88),
    ],
    rows: lines.map(line => [
      line.code + '   ' + line.name, quantityText(toMinor(line.qty, 4)), money(line.rate),
      ...adjustments ? [pct(line.discountBps), pct(line.taxBps)] : [],
      money(line.amount),
    ]),
    totals: [['Ordered quantity', quantityText(qty)], ['Order total', currency + ' ' + money(total)]],
  };
}

export async function salesOrderPrintTx(
  tx: TezAccountTx, { organizationId }: AuthenticatedContext, id: string, org: OrgLetterhead
): Promise<PrintDocument> {
  const [row] = await tx.select({
    order: salesOrders, name: customers.businessName, account: customers.accountNumber, address: customers.billingAddress,
  }).from(salesOrders)
    .innerJoin(customers, and(eq(customers.organizationId, organizationId), eq(customers.id, salesOrders.customerId)))
    .where(and(eq(salesOrders.organizationId, organizationId), eq(salesOrders.id, id), eq(salesOrders.docType, 'SO')));

  if (!row) {
    throw new NotFoundError('Sales Order not found');
  }

  const { order } = row;
  const lines = await tx.select({
    code: products.code, name: products.name, qty: salesOrderLines.qtyOrdered, rate: salesOrderLines.unitPriceMinor,
    discountBps: salesOrderLines.discountBps, taxBps: salesOrderLines.taxBps, amount: salesOrderLines.lineTotalMinor,
  }).from(salesOrderLines)
    .innerJoin(products, and(eq(products.organizationId, organizationId), eq(products.id, salesOrderLines.productId)))
    .where(and(eq(salesOrderLines.organizationId, organizationId), eq(salesOrderLines.orderId, id)))
    .orderBy(asc(salesOrderLines.lineNo));

  return {
    title: 'SALES ORDER', number: order.docNumber, date: order.docDate, status: order.status,
    subject: 'Customer   /   ' + row.name + '   (' + row.account + ')',
    details: [row.address, order.reference && 'Reference   ' + order.reference, order.dueDate && 'Due   ' + formatDisplayDate(order.dueDate, org.dateFormat)],
    notes: order.notes, signatures: ['Prepared by', 'Customer confirmation'],
    ...orderTable(lines, order.currencyCode, order.totalMinor),
  };
}

export async function purchaseOrderPrintTx(
  tx: TezAccountTx, actor: AuthenticatedContext, id: string, org: OrgLetterhead
): Promise<PrintDocument> {
  const { organizationId, actorId, actorRole, permissions, hideCostAndMargin } = actor;

  if (await isCostHiddenForActorTx(tx, organizationId, actorId, actorRole, permissions, hideCostAndMargin)) {
    throw new ForbiddenError('Purchasing costs are restricted by role or member policy');
  }

  const [row] = await tx.select({
    order: purchaseOrders, name: suppliers.businessName, account: suppliers.accountNumber, address: suppliers.billingAddress,
  }).from(purchaseOrders)
    .innerJoin(suppliers, and(eq(suppliers.organizationId, organizationId), eq(suppliers.id, purchaseOrders.supplierId)))
    .where(and(eq(purchaseOrders.organizationId, organizationId), eq(purchaseOrders.id, id)));

  if (!row) {
    throw new NotFoundError('Purchase Order not found');
  }

  const { order } = row;
  const lines = await tx.select({
    code: products.code, name: products.name, qty: purchaseOrderLines.qtyOrderedBase, rate: purchaseOrderLines.unitCostMinor,
  }).from(purchaseOrderLines)
    .innerJoin(products, and(eq(products.organizationId, organizationId), eq(products.id, purchaseOrderLines.productId)))
    .where(and(eq(purchaseOrderLines.organizationId, organizationId), eq(purchaseOrderLines.purchaseOrderId, id)))
    .orderBy(asc(products.code), asc(purchaseOrderLines.id));

  return {
    title: 'PURCHASE ORDER', number: order.poNumber, date: order.orderDate, status: order.status,
    subject: 'Supplier   /   ' + row.name + '   (' + row.account + ')',
    details: [
      row.address, order.shipmentRef && 'Shipment   ' + order.shipmentRef,
      order.expectedDate && 'Expected   ' + formatDisplayDate(order.expectedDate, org.dateFormat),
    ],
    notes: order.notes, signatures: ['Authorized by', 'Supplier confirmation'],
    ...orderTable(lines.map(l => ({ ...l, amount: mulQtyMinor(Number(l.qty), l.rate) })), order.currencyCode, order.totalMinor),
  };
}
