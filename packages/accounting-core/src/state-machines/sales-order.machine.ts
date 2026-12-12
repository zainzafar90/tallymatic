import { toMinor } from '@tezaccount/shared';
import { getAllowedEvents, transition, type StateMachineDef } from './machine.js';

type SalesOrderStatus = 'pending_approval' | 'rejected' | 'approved' | 'dispatched' | 'completed' | 'fulfilled';
type SalesOrderEvent = 'APPROVE' | 'REJECT' | 'DISPATCH' | 'VOID_DISPATCH' | 'INVOICE' | 'FULFILL' | 'INVOICE_VOIDED';

interface LineProgress {
  qtyOrdered: string;
  qtyDispatched: string;
  qtyInvoiced: string;
}

interface SalesOrderFacts {
  lines: readonly LineProgress[];
}

function matches(lines: readonly LineProgress[], dispatched: boolean, invoiced: boolean) {
  return lines.length > 0 && lines.every(line => {
    if (![line.qtyOrdered, line.qtyDispatched, line.qtyInvoiced].every(value => /^\d+(\.\d{1,4})?$/.test(value))) {
      return false;
    }

    const ordered = toMinor(line.qtyOrdered, 4);

    return ordered > 0n &&
      toMinor(line.qtyDispatched, 4) === (dispatched ? ordered : 0n) &&
      toMinor(line.qtyInvoiced, 4) === (invoiced ? ordered : 0n);
  });
}

function untouched({ lines }: SalesOrderFacts) {
  return matches(lines, false, false) || 'expected undispatched and uninvoiced lines';
}

function fullyDelivered({ lines }: SalesOrderFacts) {
  return matches(lines, true, true) || 'every line must be fully dispatched and invoiced';
}

function awaitingInvoice({ lines }: SalesOrderFacts) {
  return matches(lines, true, false) || 'expected fully dispatched and uninvoiced lines';
}

export const salesOrderMachine: StateMachineDef<SalesOrderStatus, SalesOrderEvent, SalesOrderFacts> = {
  name: 'SalesOrder',
  initial: 'pending_approval',
  states: ['pending_approval', 'rejected', 'approved', 'dispatched', 'completed', 'fulfilled'],
  events: ['APPROVE', 'REJECT', 'DISPATCH', 'VOID_DISPATCH', 'INVOICE', 'FULFILL', 'INVOICE_VOIDED'],
  terminalStates: ['rejected', 'fulfilled'],
  transitions: {
    pending_approval: {
      APPROVE: { to: 'approved', guard: untouched },
      REJECT: { to: 'rejected', guard: untouched },
    },
    approved: {
      DISPATCH: { to: 'dispatched', guard: untouched },
      INVOICE: { to: 'completed', guard: untouched },
      FULFILL: { to: 'fulfilled', guard: fullyDelivered },
    },
    dispatched: {
      INVOICE: { to: 'completed', guard: awaitingInvoice },
      VOID_DISPATCH: { to: 'approved', guard: awaitingInvoice },
      FULFILL: { to: 'fulfilled', guard: fullyDelivered },
    },
    completed: { INVOICE_VOIDED: { to: 'approved' } },
  },
};

export function salesOrderActions(status: string, lines: readonly LineProgress[]) {
  const allowed = getAllowedEvents(salesOrderMachine, status as SalesOrderStatus, { lines });

  return { canDispatch: allowed.includes('DISPATCH'), canInvoice: allowed.includes('INVOICE') };
}

export function advanceSalesOrder(status: string, event: SalesOrderEvent, lines: readonly LineProgress[]) {
  return transition(salesOrderMachine, status as SalesOrderStatus, event, { lines }).to;
}

export function canVoidDispatch(status: string, lines: readonly LineProgress[]) {
  return getAllowedEvents(salesOrderMachine, status as SalesOrderStatus, { lines }).includes('VOID_DISPATCH');
}
