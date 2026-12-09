import { describe, expect, it } from 'vitest';
import { JOURNAL_STATUSES } from '@tallymatic/shared';
import { i18n } from '../../i18n';
import { journalStatusLabel, type AccountingTFunction } from './accounting-labels';

describe('journalStatusLabel', () => {
  const tUr = i18n.getFixedT('ur-Latn', ['accounting', 'common']) as unknown as AccountingTFunction;

  it('translates every journal status', () => {
    for (const status of JOURNAL_STATUSES) {
      expect(journalStatusLabel(tUr, status)).not.toBe(status);
    }

    expect(journalStatusLabel(tUr, 'reversed')).toBe('Ulta gaya');
    expect(journalStatusLabel(tUr, 'pending_approval')).toBe('Manzoori baqi');
  });

  it('passes unknown statuses through', () => {
    expect(journalStatusLabel(tUr, 'archived')).toBe('archived');
  });
});
