import { describe, expect, it } from 'vitest';
import { toggleOption } from './async-multi-select';
import { summarizeSelection } from './multi-select';

const OPTIONS = [
  { value: 'a', label: 'Batteries' },
  { value: 'b', label: 'Panels' },
];
const count = (n: number) => `${n} categories`;

describe('summarizeSelection', () => {
  it('shows all, one name, or a count', () => {
    expect(summarizeSelection([], OPTIONS, 'All Categories', count)).toBe('All Categories');
    expect(summarizeSelection(['b'], OPTIONS, 'All Categories', count)).toBe('Panels');
    expect(summarizeSelection(['a', 'b'], OPTIONS, 'All Categories', count)).toBe('2 categories');
  });
});

describe('toggleOption', () => {
  it('adds a missing option and removes a present one', () => {
    const a = { value: 'a', label: 'A' };
    const b = { value: 'b', label: 'B' };

    expect(toggleOption([a], b)).toEqual([a, b]);
    expect(toggleOption([a, b], a)).toEqual([b]);
  });
});
