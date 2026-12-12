import { toMinor } from '@tezaccount/shared';
import { getAllowedEvents, InvalidTransitionError, transition, type StateMachineDef } from './machine.js';

type SalesOrderStatus = 'pending_approval' | 'rejected' | 'approved' | 'dispatched' | 'partially_dispatched' | 'partially_invoiced' | 'completed' | 'fulfilled';
type SalesOrderEvent = 'APPROVE' | 'REJECT' | 'DISPATCH' | 'VOID_DISPATCH' | 'INVOICE' | 'FULFILL' | 'INVOICE_VOIDED'
  | 'SHIP_PART' | 'SHIP_AFTER_INVOICE' | 'BILL_PART' | 'VOID_PART' | 'VOID_UNBILLED' | 'REOPEN_DISPATCH' | 'REOPEN_INVOICE';

interface LineProgress {
  qtyOrdered: string;
  qtyDispatched: string;
  qtyInvoiced: string;
}

interface SalesOrderFacts {
  lines: readonly LineProgress[];
}

function progress(lines: readonly LineProgress[]) {
  if (!lines.length) {
    return;
  }

  let shipped = false;
  let billed = false;
  let pending = false;
  let unbilled = false;

  for (const line of lines) {
    if (![line.qtyOrdered, line.qtyDispatched, line.qtyInvoiced].every(value => /^\d+(\.\d{1,4})?$/.test(value))) {
      return;
    }

    const qty = toMinor(line.qtyOrdered, 4);
    const sent = toMinor(line.qtyDispatched, 4);
    const invoiced = toMinor(line.qtyInvoiced, 4);

    if (!qty || sent > qty || invoiced > sent) {
      return;
    }

    shipped ||= sent > 0n;
    billed ||= invoiced > 0n;
    pending ||= sent < qty;
    unbilled ||= sent > invoiced;
  }

  if (billed) {
    return { status: pending || unbilled ? 'partially_invoiced' : 'completed', pending, unbilled };
  }

  if (shipped) {
    return { status: pending ? 'partially_dispatched' : 'dispatched', pending, unbilled };
  }

  return { status: 'approved', pending, unbilled };
}

function inProgress(status: SalesOrderStatus, need?: 'pending' | 'unbilled') {
  return ({ lines }: SalesOrderFacts) => {
    const state = progress(lines);

    return (state?.status === status && (!need || state[need])) || 'line quantities disagree with order status';
  };
}

const untouched = inProgress('approved');
const fullyDelivered = inProgress('completed');
const awaitingInvoice = inProgress('dispatched');
const partlySent = inProgress('partially_dispatched');
const openDispatch = inProgress('partially_invoiced', 'unbilled');
const reopen = {
  INVOICE_VOIDED: { to: 'approved' },
  REOPEN_INVOICE: { to: 'partially_invoiced' },
  REOPEN_DISPATCH: { to: 'partially_dispatched' },
} as const;

export const salesOrderMachine: StateMachineDef<SalesOrderStatus, SalesOrderEvent, SalesOrderFacts> = {
  name: 'SalesOrder',
  initial: 'pending_approval',
  states: ['pending_approval', 'rejected', 'approved', 'dispatched', 'partially_dispatched', 'partially_invoiced', 'completed', 'fulfilled'],
  events: ['APPROVE', 'REJECT', 'DISPATCH', 'VOID_DISPATCH', 'INVOICE', 'FULFILL', 'INVOICE_VOIDED', 'SHIP_PART', 'SHIP_AFTER_INVOICE',
    'BILL_PART', 'VOID_PART', 'VOID_UNBILLED', 'REOPEN_DISPATCH', 'REOPEN_INVOICE'],
  terminalStates: ['rejected', 'fulfilled'],
  transitions: {
    pending_approval: {
      APPROVE: { to: 'approved', guard: untouched },
      REJECT: { to: 'rejected', guard: untouched },
    },
    approved: {
      DISPATCH: { to: 'dispatched', guard: untouched },
      SHIP_PART: { to: 'partially_dispatched', guard: untouched },
      INVOICE: { to: 'completed', guard: untouched },
      FULFILL: { to: 'fulfilled', guard: fullyDelivered },
    },
    partially_dispatched: {
      DISPATCH: { to: 'dispatched', guard: partlySent },
      SHIP_PART: { to: 'partially_dispatched', guard: partlySent },
      BILL_PART: { to: 'partially_invoiced', guard: partlySent },
      VOID_PART: { to: 'partially_dispatched', guard: partlySent },
      VOID_DISPATCH: { to: 'approved', guard: partlySent },
    },
    dispatched: {
      INVOICE: { to: 'completed', guard: awaitingInvoice },
      BILL_PART: { to: 'partially_invoiced', guard: awaitingInvoice },
      VOID_DISPATCH: { to: 'approved', guard: awaitingInvoice },
      VOID_PART: { to: 'partially_dispatched', guard: awaitingInvoice },
      FULFILL: { to: 'fulfilled', guard: fullyDelivered },
    },
    partially_invoiced: {
      SHIP_AFTER_INVOICE: { to: 'partially_invoiced', guard: inProgress('partially_invoiced', 'pending') },
      INVOICE: { to: 'completed', guard: openDispatch },
      BILL_PART: { to: 'partially_invoiced', guard: openDispatch },
      VOID_UNBILLED: { to: 'partially_invoiced', guard: openDispatch },
      ...reopen,
    },
    completed: {
      INVOICE_VOIDED: reopen.INVOICE_VOIDED, REOPEN_INVOICE: reopen.REOPEN_INVOICE,
      FULFILL: { to: 'fulfilled', guard: fullyDelivered },
    },
  },
};

export function salesOrderActions(status: string, lines: readonly LineProgress[]) {
  const allowed = getAllowedEvents(salesOrderMachine, status as SalesOrderStatus, { lines });

  return {
    canDispatch: allowed.includes('DISPATCH') || allowed.includes('SHIP_AFTER_INVOICE'),
    canInvoice: allowed.includes('INVOICE') || allowed.includes('BILL_PART'),
  };
}

export function advanceSalesOrder(status: string, event: SalesOrderEvent, lines: readonly LineProgress[]) {
  return transition(salesOrderMachine, status as SalesOrderStatus, event, { lines }).to;
}

const outcomes: Record<string, Partial<Record<string, SalesOrderEvent>>> = {
  dispatch: { dispatched: 'DISPATCH', partially_dispatched: 'SHIP_PART', partially_invoiced: 'SHIP_AFTER_INVOICE' },
  invoice: { completed: 'INVOICE', partially_invoiced: 'BILL_PART' },
  voidDispatch: { approved: 'VOID_DISPATCH', partially_dispatched: 'VOID_PART', partially_invoiced: 'VOID_UNBILLED' },
  voidInvoice: { approved: 'INVOICE_VOIDED', partially_dispatched: 'REOPEN_DISPATCH', partially_invoiced: 'REOPEN_INVOICE' },
};

export function salesOrderOutcome(
  status: string, action: 'dispatch' | 'invoice' | 'voidDispatch' | 'voidInvoice',
  lines: readonly LineProgress[], updated: readonly LineProgress[]
) {
  const next = progress(updated);
  const event = next && outcomes[action]?.[next.status];

  if (!event || progress(lines)?.status !== status) {
    throw new InvalidTransitionError('SalesOrder', status, action, 'inconsistent order quantities');
  }

  return advanceSalesOrder(status, event, lines);
}

export function canVoidDispatch(status: string, lines: readonly LineProgress[]) {
  const allowed = getAllowedEvents(salesOrderMachine, status as SalesOrderStatus, { lines });

  return allowed.includes('VOID_DISPATCH') || allowed.includes('VOID_UNBILLED');
}
