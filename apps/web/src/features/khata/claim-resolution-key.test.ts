import { CLAIM_RESOLUTIONS } from '@tallymatic/shared';
import { describe, expect, it } from 'vitest';
import { APP_LOCALES } from '../../i18n';
import { LOCALE_RESOURCES } from '../../i18n/locale-catalog';
import { claimResolutionKey } from './claim-resolution-key';

describe('claimResolutionKey', () => {
  it('never maps non-swap resolutions to direct_swap', () => {
    for (const value of ['supplier_credit', 'supplier_replacement', 'written_off', 'cash_refund']) {
      expect(claimResolutionKey(value)).not.toBe('resolution.direct_swap');
    }
  });

  it('falls back to neutral label for unknown values', () => {
    expect(claimResolutionKey('mystery')).toBe('resolution.unknown');
  });

  it('has a translation in every locale for every resolution', () => {
    const keys = [...CLAIM_RESOLUTIONS.map(claimResolutionKey), claimResolutionKey('x')];

    for (const locale of APP_LOCALES) {
      const ledger = LOCALE_RESOURCES[locale].ledger as unknown as Record<string, Record<string, string>>;

      for (const key of keys) {
        const [group, name] = key.split('.');

        expect(ledger[group ?? '']?.[name ?? ''], `${locale}:${key}`).toBeTruthy();
      }
    }
  });
});
