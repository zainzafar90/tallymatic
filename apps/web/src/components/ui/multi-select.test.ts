import { describe, expect, it } from 'vitest';
import { toggleOption } from './async-multi-select';
import { stepActiveIndex, summarizeSelection, toggleValue } from './multi-select';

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

describe('toggleValue', () => {
  it('adds a missing value and removes a present one', () => {
    expect(toggleValue(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleValue(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('stepActiveIndex', () => {
  it('wraps both ways and stays at zero when empty', () => {
    expect(stepActiveIndex(2, 3, 1)).toBe(0);
    expect(stepActiveIndex(0, 3, -1)).toBe(2);
    expect(stepActiveIndex(0, 0, 1)).toBe(0);
  });
});
