import { calculateDocumentLine, salesOrderOutcome } from '@tezaccount/accounting-core';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { fulfillmentNotes, salesOrderLines, salesOrders, type TezAccountTx } from '@tezaccount/db';
import { minorToDecimalString, toMinor } from '@tezaccount/shared';
import { storedLines } from './sales-dispatch-stock.js';
import { DomainError, StateConflictError } from '../../infra/errors.js';
import { recordSalesOrderProgressTx } from './sales-order-progress.js';

type Line = typeof salesOrderLines.$inferSelect;
type Order = typeof salesOrders.$inferSelect;
type Action = Parameters<typeof salesOrderOutcome>[1];

function invalidQuantities() {
  return new DomainError('Select positive quantities within each Sales Order line’s remaining quantity.', 400, 'INVALID_DISPATCH_QUANTITY');
}

function exactPortion(line: Line, qty: bigint, prior: bigint[]) {
  const ordered = toMinor(line.qtyOrdered, 4);

  if (qty === ordered) {
    return;
  }

  const amounts = (units: bigint) => calculateDocumentLine({
    qty: Number(minorToDecimalString(units, 4)), unitPriceMinor: line.unitPriceMinor,
    explicitLineDiscountBps: line.discountBps, taxRateBps: line.taxBps, itemDiscountBps: 0, customerDiscountBps: 0,
  });
  const remaining = ordered - toMinor(line.qtyInvoiced, 4) - qty;
  const portions = [...prior, qty, remaining].filter(value => value > 0n).map(amounts);
  const whole = amounts(ordered);
  const components = ['grossMinor', 'discountMinor', 'taxMinor'] as const;

  if (components.some(key => portions.reduce((sum, item) => sum + item[key], 0n) !== whole[key])) {
    throw new StateConflictError('Separate invoices would change rounding. Combine the remaining dispatches.', 'ORDER_SPLIT_ROUNDING');
  }
}

export function orderPortion(
  order: Order, lines: Line[], action: Action, quantities: ReadonlyMap<string, bigint>, priorBills: Map<string, bigint[]> = new Map()
) {
  const selected: Line[] = [];
  const revised = lines.map(line => {
    const units = quantities.get(line.id);

    if (units === undefined) {
      return line;
    }

    const ordered = toMinor(line.qtyOrdered, 4);
    const dispatched = toMinor(line.qtyDispatched, 4);
    const billed = toMinor(line.qtyInvoiced, 4);
    const dispatch = action === 'dispatch' || (action === 'invoice' && order.status === 'approved');
    const reverse = action === 'voidInvoice' || action === 'voidDispatch';
    const sent = dispatched + (dispatch ? units : 0n) - (reverse ? units : 0n);
    const invoiced = billed + (action === 'invoice' ? units : 0n) - (action === 'voidInvoice' ? units : 0n);

    if (units <= 0n || units > 9_000_000_000_000_000n || sent > ordered || invoiced < 0n || invoiced > sent) {
      throw invalidQuantities();
    }

    if (action === 'invoice') {
      exactPortion(line, units, priorBills.get(line.id) ?? []);
    }

    selected.push({ ...line, qtyOrdered: minorToDecimalString(units, 4) });

    return { ...line, qtyDispatched: minorToDecimalString(sent, 4), qtyInvoiced: minorToDecimalString(invoiced, 4) };
  });

  if (!selected.length || selected.length !== quantities.size) {
    throw invalidQuantities();
  }

  const next = salesOrderOutcome(order.status, action, lines, revised);

  async function save(tx: TezAccountTx) {
    for (const line of revised) {
      if (quantities.has(line.id)) {
        await tx.update(salesOrderLines).set({ qtyDispatched: line.qtyDispatched, qtyInvoiced: line.qtyInvoiced })
          .where(and(eq(salesOrderLines.organizationId, order.organizationId), eq(salesOrderLines.id, line.id)));
      }
    }

    await recordSalesOrderProgressTx(tx, order, next);
  }

  return { selected, save };
}

export async function lockShipmentsTx(tx: TezAccountTx, order: Order, lines: Line[]) {
  const notes = await tx.select().from(fulfillmentNotes).where(and(
    eq(fulfillmentNotes.organizationId, order.organizationId), eq(fulfillmentNotes.sourceOrderId, order.id),
    eq(fulfillmentNotes.docType, 'GDN'), inArray(fulfillmentNotes.status, ['dispatched', 'invoiced'])
  )).orderBy(asc(fulfillmentNotes.id)).for('update');

  const sent = new Map<string, bigint>();
  const billed = new Map<string, bigint>();
  const parts = new Map<string, Map<string, bigint>>();
  const conflict = () => new StateConflictError('Sales Order and dispatch records disagree', 'ORDER_DISPATCH_CONFLICT');

  for (const note of notes) {
    const stored = storedLines.safeParse(note.linesJson);
    const entries = new Map<string, bigint>();

    if (!stored.success || !stored.data.length || note.partyId !== order.customerId || note.partyType !== 'customer' ||
      note.docDate < order.docDate || Boolean(note.linkedInvoiceId) !== (note.status === 'invoiced')) {
      throw conflict();
    }

    for (const item of stored.data) {
      const matches = lines.filter(line => item.orderLineId ? line.id === item.orderLineId : line.productId === item.productId);
      const line = matches[0];
      const qty = toMinor(item.qty, 4);

      if (!qty || matches.length !== 1 || !line || line.productId !== item.productId || entries.has(line.id)) {
        throw conflict();
      }

      entries.set(line.id, qty);
      sent.set(line.id, (sent.get(line.id) ?? 0n) + qty);

      if (note.linkedInvoiceId) {
        billed.set(line.id, (billed.get(line.id) ?? 0n) + qty);
      }
    }

    parts.set(note.id, entries);
  }

  if (notes.length || order.status !== 'completed') {
    for (const line of lines) {
      if ((sent.get(line.id) ?? 0n) !== toMinor(line.qtyDispatched, 4) || (billed.get(line.id) ?? 0n) !== toMinor(line.qtyInvoiced, 4)) {
        throw conflict();
      }
    }
  }

  function quantities(selected: typeof notes) {
    const result = new Map<string, bigint>();

    for (const note of selected) {
      for (const [id, qty] of parts.get(note.id) ?? []) {
        result.set(id, (result.get(id) ?? 0n) + qty);
      }
    }

    return result;
  }

  const previous = new Map<string, Map<string, bigint>>();

  for (const note of notes) {
    if (note.linkedInvoiceId) {
      for (const [id, qty] of parts.get(note.id) ?? []) {
        const invoices = previous.get(id) ?? new Map<string, bigint>();

        invoices.set(note.linkedInvoiceId, (invoices.get(note.linkedInvoiceId) ?? 0n) + qty);
        previous.set(id, invoices);
      }
    }
  }

  const priorBills = new Map([...previous].map(([id, invoices]) => [id, [...invoices.values()]]));

  return { notes, quantities, priorBills };
}
