import { describe, expect, it } from 'vitest';
import { i18n } from './index';
import { LOCALE_RESOURCES } from './locale-catalog';

type Tree = { [key: string]: string | Tree };

function collectBadValues(tree: Tree, path: string, out: string[]): void {
  for (const [key, value] of Object.entries(tree)) {
    const here = `${path}.${key}`;

    if (typeof value === 'string') {
      if (/\(e?s\)/.test(value)) {
        out.push(here);
      }
    } else {
      collectBadValues(value, here, out);
    }
  }
}

describe('i18n plurals', () => {
  it('has no (s) or (es) constructions in en or roman', () => {
    const bad: string[] = [];

    for (const locale of ['en', 'roman'] as const) {
      for (const [ns, tree] of Object.entries(LOCALE_RESOURCES[locale])) {
        collectBadValues(tree as Tree, `${locale}.${ns}`, bad);
      }
    }

    expect(bad).toEqual([]);
  });

  it('pluralizes the sales pipeline summary', () => {
    for (const [lng, one, other] of [
      ['en', '1 order · 1 dispatch note', '2 orders · 2 dispatch notes'],
      ['ur-Latn', '1 order · 1 dispatch note', '2 orders · 2 dispatch notes'],
    ] as const) {
      const t = i18n.getFixedT(lng, 'sales');
      const summary = (n: number): string =>
        t('pipeline.orderCount', {
          orders: t('pipeline.orders', { count: n }),
          dispatches: t('pipeline.dispatches', { count: n }),
        });

      expect(summary(1)).toBe(one);
      expect(summary(2)).toBe(other);
    }
  });

  it('pluralizes the warehouse summary', () => {
    const summary = (lng: string, n: number): string => {
      const t = i18n.getFixedT(lng, 'inventory');

      return t('warehouses.summary', {
        locations: t('warehouses.locationCount', { count: n }),
        adjustments: t('warehouses.adjustmentCount', { count: n }),
        labels: t('warehouses.labelCount', { count: n }),
      });
    };

    expect(summary('en', 1)).toBe('1 location · 1 adjustment · 1 label');
    expect(summary('en', 2)).toBe('2 locations · 2 adjustments · 2 labels');
    expect(summary('ur-Latn', 1)).toBe('1 jagah · 1 adjustment · 1 label');
    expect(summary('ur-Latn', 2)).toBe('2 jaghein · 2 adjustments · 2 labels');
  });

  it('pluralizes import row counts', () => {
    const tEn = i18n.getFixedT('en', 'platform');
    const tRo = i18n.getFixedT('ur-Latn', 'platform');

    expect(tEn('toast.imported', { count: 1 })).toBe('Imported 1 row');
    expect(tEn('toast.imported', { count: 3 })).toBe('Imported 3 rows');
    expect(tRo('toast.imported', { count: 1 })).toBe('1 row import ho gayi');
    expect(tRo('toast.imported', { count: 3 })).toBe('3 rows import ho gayin');
  });
});
