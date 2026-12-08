import { describe, expect, it } from 'vitest';
import { i18n } from '../../i18n';
import { filterComboboxOptions } from './combobox-filter';
import { buildYearOptions, parseIsoDate, toIsoDate } from './date-picker-utils';
import { describeMoneyDisplay } from './money';
import { resolveStatusBadge } from './status-badge';

const tCommon = i18n.getFixedT('en', 'common');
const tUi = i18n.getFixedT('en', 'ui');

describe('Shared design system primitives', () => {
  it('formats party and signed money states with neutral zero and customer advance labels', () => {
    expect(describeMoneyDisplay(0, 'PKR', 'party').tone).toBe('neutral');
    const due = describeMoneyDisplay(4500, 'PKR', 'party');
    const advance = describeMoneyDisplay(-4710.4, 'PKR', 'party');

    expect(due.tone).toBe('positive');
    expect(due.suffixKey && tUi(due.suffixKey)).toBe('Due');
    expect(advance.tone).toBe('credit');
    expect(advance.suffixKey && tUi(advance.suffixKey)).toBe('Advance');
    expect(describeMoneyDisplay(-250, 'PKR', 'signed').tone).toBe('negative');
  });

  it('maps raw database status enums into human-readable badges', () => {
    expect(resolveStatusBadge('partially_paid', tCommon)).toEqual({ label: 'Partial', color: 'amber' });
    expect(resolveStatusBadge('approved', tCommon)).toEqual({ label: 'Open', color: 'amber' });
    expect(resolveStatusBadge('voided', tCommon)).toEqual({ label: 'Voided', color: 'rose' });
    expect(resolveStatusBadge('critical_7d', tCommon)).toEqual({ label: 'Critical ≤7d', color: 'rose' });
    expect(resolveStatusBadge('quarantine_claim', tCommon)).toEqual({ label: 'Quarantine', color: 'rose' });
    expect(resolveStatusBadge('some_new_state', tCommon)).toEqual({ label: 'Some New State', color: 'zinc' });
    expect(resolveStatusBadge('', tCommon)).toEqual({ label: 'Unknown', color: 'zinc' });
  });

  it('filters and caps large 3,500-SKU catalogs for instant combobox rendering', () => {
    const options = Array.from({ length: 3500 }, (_, i) => ({
      value: `p-${i}`,
      label: i === 2499 ? 'iPhone 15 Pro OLED GX Screen' : `Mobile Spare Part #${i}`,
      description: `SKU-${String(i).padStart(4, '0')}`,
    }));

    const initial = filterComboboxOptions(options, '', 80);

    expect(initial.visible).toHaveLength(80);
    expect(initial.totalMatches).toBe(3500);

    const narrowed = filterComboboxOptions(options, 'iphone 15 oled', 80);

    expect(narrowed.totalMatches).toBe(1);
    expect(narrowed.visible[0]?.value).toBe('p-2499');

    const pinned = filterComboboxOptions(options, '', 80, 'p-2499');

    expect(pinned.visible[0]?.value).toBe('p-2499');

    const ranked = filterComboboxOptions(
      [
        { value: 'sub', label: 'Cable for PNL-IP13' },
        { value: 'prefix', label: 'PNL-IP13-OLED · iPhone 13 Panel' },
      ],
      'pnl-ip13',
      80
    );

    expect(ranked.visible[0]?.value).toBe('prefix');
  });

  it('parses and formats ISO dates without timezone drift and rejects invalid dates', () => {
    const parsed = parseIsoDate('2026-12-07');

    expect(parsed).toBeDefined();
    expect(parsed ? toIsoDate(parsed) : '').toBe('2026-12-07');
    expect(parseIsoDate('2026-02-31')).toBeUndefined();
    expect(parseIsoDate('')).toBeUndefined();
    expect(buildYearOptions(2026).some((opt) => opt.value === '2026')).toBe(true);
  });
});
