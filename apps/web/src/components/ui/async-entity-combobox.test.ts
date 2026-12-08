import { describe, expect, it } from 'vitest';
import { buildAsyncOptions } from './async-entity-combobox';

describe('buildAsyncOptions', () => {
  const item = { id: 'p1', name: 'Pump' };

  it('re-maps the pinned item so descriptions follow the language', () => {
    const en = buildAsyncOptions([], 'p1', item, undefined, (it) => ({ value: it.id, label: it.name, description: 'Stock' }));
    const ur = buildAsyncOptions([], 'p1', item, undefined, (it) => ({ value: it.id, label: it.name, description: 'اسٹاک' }));

    expect(en[0]?.description).toBe('Stock');
    expect(ur[0]?.description).toBe('اسٹاک');
  });

  it('falls back and skips pinning when selected is in results', () => {
    const map = (it: typeof item) => ({ value: it.id, label: it.name });

    expect(buildAsyncOptions([item], 'p1', item, undefined, map)).toHaveLength(1);
    expect(buildAsyncOptions([], 'x', null, { value: 'x', label: 'X' }, map)[0]?.value).toBe('x');
  });
});
