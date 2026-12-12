import { describe, expect, it } from 'vitest';
import {
  advanceSalesOrder, checkStatechart, claimMachine, getAllowedEvents, InvalidTransitionError,
  quotationMachine, salesOrderActions, salesOrderMachine, salesOrderOutcome, toMermaidStatechart, transition,
} from '../state-machines/index.js';

describe('Sales fulfillment and Customer remedies', () => {
  const fresh = { qtyOrdered: '2', qtyDispatched: '0', qtyInvoiced: '0' };
  const shipped = { ...fresh, qtyDispatched: '2' };
  const complete = { ...shipped, qtyInvoiced: '2' };

  it('uses every real line and allows direct invoicing, dispatch then invoice and reversal', () => {
    expect(salesOrderActions('approved', [fresh])).toEqual({ canInvoice: true, canDispatch: true });
    expect(advanceSalesOrder('approved', 'INVOICE', [fresh])).toBe('completed');
    expect(advanceSalesOrder('approved', 'DISPATCH', [fresh])).toBe('dispatched');
    expect(advanceSalesOrder('dispatched', 'INVOICE', [shipped])).toBe('completed');
    expect(advanceSalesOrder('dispatched', 'VOID_DISPATCH', [shipped])).toBe('approved');
    expect(() => advanceSalesOrder('dispatched', 'VOID_DISPATCH', [complete])).toThrow(InvalidTransitionError);
    expect(advanceSalesOrder('completed', 'INVOICE_VOIDED', [])).toBe('approved');
    expect(advanceSalesOrder('dispatched', 'FULFILL', [complete])).toBe('fulfilled');

    for (const lines of [[], [fresh], [shipped], [complete, shipped], [complete, fresh]]) {
      expect(() => advanceSalesOrder('approved', 'FULFILL', lines)).toThrow(InvalidTransitionError);
    }

    const almost = { qtyOrdered: '10000000000000.0001', qtyDispatched: '10000000000000.0000', qtyInvoiced: '0' };

    expect(salesOrderActions('dispatched', [almost]).canInvoice).toBe(false);
    expect(salesOrderActions('approved', [{ ...fresh, qtyOrdered: 'invalid' }]).canInvoice).toBe(false);

    for (const state of ['completed', 'fulfilled', 'cancelled']) {
      expect(salesOrderActions(state, [fresh])).toEqual({ canInvoice: false, canDispatch: false });
    }
  });

  it('derives partial progress exactly and rejects mismatched lines', () => {
    const part = { ...fresh, qtyDispatched: '1.0001' };
    const partBilled = { ...part, qtyInvoiced: '1.0001' };

    expect(salesOrderOutcome('approved', 'dispatch', [fresh], [part])).toBe('partially_dispatched');
    expect(salesOrderActions('partially_dispatched', [part])).toEqual({ canInvoice: true, canDispatch: true });
    expect(salesOrderOutcome('partially_dispatched', 'invoice', [part], [partBilled])).toBe('partially_invoiced');
    expect(salesOrderActions('partially_invoiced', [partBilled])).toEqual({ canInvoice: false, canDispatch: true });
    expect(salesOrderOutcome('partially_invoiced', 'voidInvoice', [partBilled], [fresh])).toBe('approved');
    expect(() => salesOrderOutcome('approved', 'dispatch', [part], [shipped])).toThrow(InvalidTransitionError);
    expect(() => salesOrderOutcome('approved', 'dispatch', [fresh], [{ ...part, qtyDispatched: '2.0001' }]))
      .toThrow(InvalidTransitionError);
    expect(advanceSalesOrder('completed', 'FULFILL', [complete])).toBe('fulfilled');
  });

  it('checks all sales-order events against the permitted actions and rejects legacy Quotation edits', () => {
    expect(checkStatechart(salesOrderMachine).ok).toBe(true);
    expect(checkStatechart(quotationMachine).ok).toBe(true);
    expect(toMermaidStatechart(salesOrderMachine)).toContain('dispatched --> completed');

    for (const state of salesOrderMachine.states) {
      for (const lines of [[], [fresh], [shipped], [complete], [fresh, shipped]]) {
        const allowed = getAllowedEvents(salesOrderMachine, state, { lines });

        for (const event of salesOrderMachine.events) {
          const run = () => transition(salesOrderMachine, state, event, { lines });

          if (allowed.includes(event)) {
            expect(run().to).toBe(salesOrderMachine.transitions[state]?.[event]?.to);
          } else {
            expect(run).toThrow(InvalidTransitionError);
          }
        }
      }
    }

    for (const event of quotationMachine.events) {
      expect(() => transition(quotationMachine, 'cancelled', event, { lineCount: 1 })).toThrow(InvalidTransitionError);
    }
  });

  it('does not fabricate Supplier settlement to complete a Customer-only remedy', () => {
    const result = transition(claimMachine, 'logged', 'RESOLVE_CUSTOMER', { managerOverride: true });

    expect(result.to).toBe('settled');
    expect(result.effects).toEqual(['RECORD_AUDIT']);
    expect(() => transition(claimMachine, 'logged', 'SETTLE_RMA', { hasRmaOutcome: true })).toThrow(InvalidTransitionError);
  });
});
