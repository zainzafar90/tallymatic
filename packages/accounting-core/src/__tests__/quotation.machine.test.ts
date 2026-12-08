import { describe, expect, it } from 'vitest';
import { InvalidTransitionError, quotationMachine, transition } from '../index.js';

describe('quotationMachine', () => {
  it('supports editing, approving, converting, rejecting, reopening, and void reopening', () => {
    expect(transition(quotationMachine, 'in_progress', 'EDIT', { lineCount: 2 }).to).toBe('in_progress');
    expect(transition(quotationMachine, 'in_progress', 'CONVERT', { lineCount: 1 }).to).toBe('ordered');
    expect(transition(quotationMachine, 'in_progress', 'APPROVE', { lineCount: 1 }).to).toBe('invoiced');
    expect(transition(quotationMachine, 'in_progress', 'REJECT', {}).to).toBe('rejected');
    expect(transition(quotationMachine, 'rejected', 'REOPEN', {}).to).toBe('in_progress');
    expect(transition(quotationMachine, 'invoiced', 'INVOICE_VOIDED', {}).to).toBe('in_progress');
  });

  it('rejects edits or double-approval once invoiced, ordered, or rejected', () => {
    expect(() => transition(quotationMachine, 'invoiced', 'EDIT', { lineCount: 1 })).toThrow(InvalidTransitionError);
    expect(() => transition(quotationMachine, 'invoiced', 'APPROVE', { lineCount: 1 })).toThrow(InvalidTransitionError);
    expect(() => transition(quotationMachine, 'ordered', 'EDIT', { lineCount: 1 })).toThrow(InvalidTransitionError);
    expect(() => transition(quotationMachine, 'rejected', 'EDIT', { lineCount: 1 })).toThrow(InvalidTransitionError);
    expect(() => transition(quotationMachine, 'rejected', 'APPROVE', { lineCount: 1 })).toThrow(InvalidTransitionError);
    expect(() => transition(quotationMachine, 'in_progress', 'APPROVE', { lineCount: 0 })).toThrow(InvalidTransitionError);
  });
});
