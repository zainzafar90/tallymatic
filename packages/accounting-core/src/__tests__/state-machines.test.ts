import { describe, expect, it } from 'vitest';
import {
  checkStatechart,
  claimMachine,
  deriveThreeWayOrderStatus,
  getAllowedEvents,
  InvalidTransitionError,
  journalMachine,
  orderMachine,
  pdcMachine,
  settlementMachine,
  toMermaidStatechart,
  transition,
  transitionInvoiceSettlement,
  type StateMachineDef,
} from '../state-machines/index.js';

function assertExhaustiveMatrix<S extends string, E extends string, C, Effect extends string>(
  machine: StateMachineDef<S, E, C, Effect>,
  passingCtx: C
) {
  for (const state of machine.states) {
    const allowed = new Set(getAllowedEvents(machine, state, passingCtx));
    for (const event of machine.events) {
      const def = machine.transitions[state]?.[event];
      if (def) {
        expect(allowed.has(event)).toBe(true);
        const res = transition(machine, state, event, passingCtx);
        expect(res.from).toBe(state);
        expect(res.to).toBe(def.to);
        expect(res.event).toBe(event);
      } else {
        expect(allowed.has(event)).toBe(false);
        expect(() => transition(machine, state, event, passingCtx)).toThrow(InvalidTransitionError);
      }
    }
  }
}

describe('Deterministic Statechart Machines — BFS Model Checker & Exhaustive Matrices', () => {
  it('verifies all 5 core machines with BFS reachability, terminal absorption, and zero deadlocks', () => {
    const reports = [
      checkStatechart(journalMachine),
      checkStatechart(settlementMachine),
      checkStatechart(orderMachine),
      checkStatechart(pdcMachine),
      checkStatechart(claimMachine),
    ];

    for (const report of reports) {
      expect(report.ok).toBe(true);
      expect(report.unreachableStates).toEqual([]);
      expect(report.terminalViolations).toEqual([]);
      expect(report.deadlockStates).toEqual([]);
      expect(report.invariantViolations).toEqual([]);
    }
  });

  it('produces shortest counterexample trace when a statechart invariant fails', () => {
    const report = checkStatechart(pdcMachine, [
      { name: 'never_cleared_probe', check: (state) => state !== 'cleared' },
    ]);
    expect(report.ok).toBe(false);
    expect(report.invariantViolations).toHaveLength(1);
    expect(report.invariantViolations[0]?.shortestTrace).toEqual([
      'received',
      '--PRESENT--> presented',
      '--CLEAR--> cleared',
    ]);
  });

  it('exports valid Mermaid stateDiagram-v2 directly from transition definitions', () => {
    const chart = toMermaidStatechart(pdcMachine);
    expect(chart).toContain('stateDiagram-v2');
    expect(chart).toContain('[*] --> received');
    expect(chart).toContain('presented --> cleared : CLEAR');
    expect(chart).toContain('returned --> presented : PRESENT');
    expect(chart).toContain('cleared --> [*]');
  });

  it('proves exhaustive (state x event) matrix on Journal, PDC, and Claim machines', () => {
    assertExhaustiveMatrix(journalMachine, {
      isBalanced: true,
      lockDatePassed: true,
      hasReversalEntryId: true,
    });
    assertExhaustiveMatrix(pdcMachine, { clearedSettlementId: 'sr-001' });
    assertExhaustiveMatrix(claimMachine, {
      warrantyEligible: true,
      hasRmaOutcome: true,
    });
  });

  it('rejects unbalanced journals, lock-date violations, and missing PDC settlement links', () => {
    expect(() =>
      transition(journalMachine, 'draft', 'POST_DIRECT', { isBalanced: false, lockDatePassed: true })
    ).toThrow(/balance/i);

    expect(() =>
      transition(journalMachine, 'posted', 'REVERSE', {
        isBalanced: true,
        lockDatePassed: false,
        hasReversalEntryId: true,
      })
    ).toThrow(/lock date/i);

    expect(() => transition(pdcMachine, 'presented', 'CLEAR', {})).toThrow(/clearedSettlementId/i);

    expect(() =>
      transition(claimMachine, 'logged', 'APPROVE', { warrantyEligible: false, managerOverride: false })
    ).toThrow(/override/i);
  });

  it('enforces 3-way PO/SO fulfillment so partial billing never prematurely closes an order', () => {
    const partialLines = [{ lineNo: 1, qtyOrdered: 10, qtyReceived: 10, qtyBilled: 4 }];
    expect(deriveThreeWayOrderStatus({ lines: partialLines })).toBe('partially_fulfilled');

    expect(() =>
      transition(orderMachine, 'approved', 'COMPLETE', { lines: partialLines })
    ).toThrow(InvalidTransitionError);

    const progress = transition(orderMachine, 'approved', 'RECORD_PARTIAL', { lines: partialLines });
    expect(progress.to).toBe('partially_fulfilled');

    expect(() =>
      transition(orderMachine, 'partially_fulfilled', 'COMPLETE', {
        lines: [{ lineNo: 1, qtyOrdered: 10, qtyReceived: 10, qtyBilled: 12 }],
      })
    ).toThrow(/overbilled/i);

    const done = transition(orderMachine, 'partially_fulfilled', 'COMPLETE', {
      lines: [{ lineNo: 1, qtyOrdered: 10, qtyReceived: 10, qtyBilled: 10 }],
    });
    expect(done.to).toBe('fulfilled');
    expect(() =>
      transition(orderMachine, 'fulfilled', 'VOID', {
        lines: [{ lineNo: 1, qtyOrdered: 10, qtyReceived: 10, qtyBilled: 10 }],
      })
    ).toThrow(InvalidTransitionError);
  });

  it('requires every received unit to be billed after an approved overdelivery', () => {
    const context = (qtyBilled: number) => ({
      lines: [{ lineNo: 1, qtyOrdered: 10, qtyReceived: 12, qtyBilled }], allowOverbilling: true,
    });

    expect(deriveThreeWayOrderStatus(context(10))).toBe('partially_fulfilled');
    expect(getAllowedEvents(orderMachine, 'partially_fulfilled', context(11))).toEqual(['RECORD_PARTIAL']);
    expect(getAllowedEvents(orderMachine, 'partially_fulfilled', context(12))).toEqual(['COMPLETE']);
  });

  it('fuzz-tests 200 deterministic invoice settlement sequences preserving balance/status invariant', () => {
    for (let trial = 1; trial <= 200; trial += 1) {
      const total = BigInt(trial * 5000);
      let paid = 0n;
      let credited = 0n;
      let status: 'approved' | 'partially_paid' | 'paid' = 'approved';

      while (paid + credited < total) {
        const remaining = total - paid - credited;
        const step = remaining > 1300n ? BigInt(((trial * 37) % 1200) + 100) : remaining;
        if (step % 2n === 0n) {
paid += step;
} else {
credited += step;
}
        const balance = total - paid - credited;
        status = transitionInvoiceSettlement(status, {
          balanceDueMinor: balance,
          paidMinor: paid,
          creditedMinor: credited,
        }) as 'approved' | 'partially_paid' | 'paid';

        if (balance === 0n) {
expect(status).toBe('paid');
} else {
expect(status).toBe('partially_paid');
}
      }

      expect(() =>
        transitionInvoiceSettlement(status, { balanceDueMinor: 0n, paidMinor: paid, creditedMinor: credited })
      ).toThrow(InvalidTransitionError);
    }
  });
});
