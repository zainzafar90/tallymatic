import { describe, expect, it } from 'vitest';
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
