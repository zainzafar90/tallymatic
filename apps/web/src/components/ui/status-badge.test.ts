import { describe, expect, it } from 'vitest';
import { i18n, APP_LOCALES } from '../../i18n';
import { LOCALE_RESOURCES } from '../../i18n/locale-catalog';
import { resolveStatusBadge } from './status-badge';
import { STATUS_MAP } from './status-badge-map';

const tUr = i18n.getFixedT('ur-Latn', 'common');

describe('StatusBadge localization', () => {
  it.each(['partially_fulfilled', 'fulfilled', 'standard', 'in_transit'])('translates %s to Roman Urdu', (status) => {
    const label = resolveStatusBadge(status, tUr).label;

    expect(label).toBe(tUr(STATUS_MAP[status]?.key ?? 'status.unknown'));
    expect(label).not.toMatch(/[؀-ۿ]/);
  });

  it('humanizes unknown values', () => {
    expect(resolveStatusBadge('some_new_state', tUr).label).toBe('Some New State');
  });

  it('has every mapped key in all catalogs', () => {
    for (const locale of APP_LOCALES) {
      const status = LOCALE_RESOURCES[locale].common.status as Record<string, string>;

      for (const { key } of Object.values(STATUS_MAP)) {
        expect(status[key.replace('status.', '')], `${locale}:${key}`).toBeTruthy();
      }
    }
  });
});
