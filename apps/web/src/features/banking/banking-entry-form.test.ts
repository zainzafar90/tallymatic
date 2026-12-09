import { describe, expect, it } from 'vitest';
import { buildInitialEntryForm, isEntryFormComplete } from './banking-entry-form';

describe('banking entry form', () => {
  it('starts with no party or account chosen', () => {
    const form = buildInitialEntryForm({ today: '2026-12-09' });

    expect([form.customerId, form.supplierId, form.fromCode, form.toCode, form.offsetCode]).toEqual(['', '', '', '', '']);
  });

  it('contra needs both parties and an amount', () => {
    const base = { ...buildInitialEntryForm({ today: '2026-12-09' }), amount: '10' };

    expect(isEntryFormComplete('contra', base)).toBe(false);
    expect(isEntryFormComplete('contra', { ...base, customerId: 'c', supplierId: 's' })).toBe(true);
  });

  it('transfer rejects the same account on both sides', () => {
    const base = { ...buildInitialEntryForm({ today: '2026-12-09' }), amount: '10', fromCode: 'A', toCode: 'A' };

    expect(isEntryFormComplete('transfer', base)).toBe(false);
    expect(isEntryFormComplete('transfer', { ...base, toCode: 'B' })).toBe(true);
  });

  it('expense needs a bank and a category', () => {
    const base = { ...buildInitialEntryForm({ today: '2026-12-09' }), amount: '10', fromCode: 'A' };

    expect(isEntryFormComplete('expense', base)).toBe(false);
    expect(isEntryFormComplete('expense', { ...base, offsetCode: 'X' })).toBe(true);
  });
});
