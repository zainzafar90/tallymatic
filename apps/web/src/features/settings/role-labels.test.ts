import { RBAC_PERMISSION_CATALOG } from '@tezaccount/shared';
import { describe, expect, it } from 'vitest';
import { APP_LOCALES } from '../../i18n';
import { LOCALE_RESOURCES } from '../../i18n/locale-catalog';
import { resourceLabelKey } from './role-labels';

describe('rbac resource labels', () => {
  it('translates every rbac-matrix resource key in every locale', () => {
    for (const locale of APP_LOCALES) {
      const resources = LOCALE_RESOURCES[locale].settings.roles.resources as Record<string, string>;

      for (const scope of RBAC_PERMISSION_CATALOG) {
        expect(resourceLabelKey(scope.resourceKey), scope.resourceKey).not.toBeNull();
        expect(resources[scope.resourceKey], `${locale}:${scope.resourceKey}`).toBeTruthy();
      }
    }
  });
});
