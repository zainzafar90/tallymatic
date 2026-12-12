import { EXPENSE_HEAD_KEYS } from '../features/banking/quick-expense-heads';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ACCOUNTING_BASES, ANALYTICAL_MEASURES, PAYMENT_MODES,
  RBAC_PERMISSION_CATALOG, TRADE_KINDS, TRADE_SORTS,
  REPORT_CATALOGS, REPORT_ENGINES, REPORT_HINT_CODES, REPORT_PRINT_PRESETS,
  reportPaperSchema, reportValueCatalogKeys,
  runReportSchema,
  slugifyColumnLabel,
  TRANCHE_ALLOCATION_MODES,
  updateOrgPlanSchema,
  WARRANTY_CAP_POLICIES,
} from '@tezaccount/shared';
import { BANKING_TABS, VALID_VIEWS } from '../features/banking/banking-view-config';
import { MASTER_TABS } from '../features/masters/masters-directory-rows';
import { LOCALE_RESOURCES } from './locale-catalog';

type Tree = { [key: string]: string | Tree };
type KeySets = Map<string, Set<string>>;

const WEB_SRC = fileURLToPath(new URL('..', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SHARED_REPORT_I18N = join(REPO_ROOT, 'packages/shared/src/report-i18n');
const API_REPORT_SOURCES = [join(REPO_ROOT, 'apps/api/src/modules/reports'), join(REPO_ROOT, 'apps/api/src/modules/tax')];
const NAMESPACES = Object.keys(LOCALE_RESOURCES.en);
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);

    if (entry.isDirectory()) {
      return path.includes('locales') ? [] : sourceFiles(path);
    }

    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : [];
  });
}

function apiReportSource(): string {
  return API_REPORT_SOURCES.flatMap(sourceFiles).map((file) => readFileSync(file, 'utf8')).join('\n');
}

function producedColumnSlugs(source: string): string[] {
  const labels = [...source.matchAll(/label: '([^']+)'/g)];

  return labels.map((match) => slugifyColumnLabel(match[1] ?? ''));
}

function producedTotalKeys(source: string): string[] {
  return [...source.matchAll(/(?:\btotals\s*[:=]|\breportTable\(req,[^;]*?\],\s*\w+,)\s*\{([^{}]*)\}/g)].flatMap((match) =>
    [...(match[1] ?? '').matchAll(/(?:^|[,{]|\s)(\w+)\s*(?::|,|$)/g)].map((key) => key[1] ?? '')
  );
}

const withTails = (values: Iterable<string>, ...tails: string[]) => [...values].flatMap((v) => tails.map((tail) => `${v}${tail}`));
const reportSource = apiReportSource();
const masterTabs = MASTER_TABS.map((tab) => tab.id);
const reportVariants = REPORT_ENGINES.flatMap((engine) => engine.presets.map((preset) => preset.variant));

/* Every dynamic key head maps to its finite producer */
const DYNAMIC_KEY_PRODUCERS: Record<string, readonly string[]> = {
  'trade.': [...Object.keys(TRADE_KINDS), ...Object.values(TRADE_KINDS).flat(), ...TRADE_SORTS],
  'page.': ACCOUNTING_BASES,
  'sales:paymentModes.': PAYMENT_MODES,
  'banking:': [],
  'banking:quickExpense.heads.': [...EXPENSE_HEAD_KEYS],
  'banking:drawer.titles.': ['pdc', 'transfer', 'expense', 'receipt', 'contra'],
  'primary.': [...VALID_VIEWS],
  'views.': [...VALID_VIEWS],
  'tabs.': BANKING_TABS,
  'approvals.entities.': ['org_member_policy', 'task', 'role'],
  'approvals.status.': ['pending', 'approved', 'rejected'],
  'allocation.': TRANCHE_ALLOCATION_MODES,
  'common:status.': ['active', 'inactive'],
  'masters:titles.create.': masterTabs,
  'masters:titles.edit.': masterTabs,
  'masters:form.name.': masterTabs,
  'masters:addButton.': masterTabs,
  'masters:tabs.': masterTabs,
  'masters:form.capPolicy.': WARRANTY_CAP_POLICIES,
  'masters:form.types.': ['stock', 'service', 'assembly'],
  'member.controls.': withTails(['hideCost', 'lockPrice', 'lockDiscount', 'strictCredit'], '.title', '.desc'),
  'roles.resources.': RBAC_PERMISSION_CATALOG.map((resource) => resource.resourceKey),
  'features.items.': withTails(
    ['workforce', 'priceLists', 'chequePrinting', 'pos', 'projects', 'manufacturing', 'fixedAssets', 'fx', 'divisions', 'warranty',
     'quotations', 'orders', 'purchaseOrders', 'pdc'],
    '.label', '.desc', '.hint'
  ),
  'patterns.': ['daily', 'weekly', 'monthly', 'ordinal', 'yearly'],
  'templateTypesLong.': ['EP', 'ER', 'SI', 'JN'],
  'categories.': REPORT_ENGINES.map((engine) => engine.category),
  'engines.': withTails(REPORT_ENGINES.map((engine) => engine.id), '.name', '.description'),
  'plans.': [...updateOrgPlanSchema.shape.planCode.options, ...REPORT_ENGINES.map((engine) => engine.planRequired)],
  'presets.': reportVariants,
  'reports:presets.': REPORT_PRINT_PRESETS.map(preset => preset.variant),
  'features.defaults.reportPaper.': reportPaperSchema.options,
  'titles.': reportVariants,
  'runner.': ACCOUNTING_BASES,
  'runner.datasets.': runReportSchema.shape.dataset.unwrap().options,
  'columns.': [...producedColumnSlugs(reportSource), ...ANALYTICAL_MEASURES.map(m => slugifyColumnLabel(REPORT_CATALOGS.en.measures[m]))],
  'measures.': ANALYTICAL_MEASURES,
  'totals.': producedTotalKeys(reportSource),
  'hints.': REPORT_HINT_CODES,
  'months.': MONTHS,
  'values.': reportValueCatalogKeys(),
};

function leafKeys(tree: Tree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;

    return typeof value === 'string' ? [path] : leafKeys(value, path);
  });
}

function splitNamespace(value: string): [string, string] | null {
  const index = value.indexOf(':');

  if (index > 0 && NAMESPACES.includes(value.slice(0, index))) {
    return [value.slice(0, index), value.slice(index + 1)];
  }

  return null;
}

function fileScope(file: string, text: string): string[] {
  if (file.startsWith(SHARED_REPORT_I18N)) {
    return ['reports'];
  }

  const named = NAMESPACES.filter((ns) => text.includes(`'${ns}'`) || (ns === 'nav' && text.includes('NavKey')));

  return named.length > 0 ? named : NAMESPACES;
}

function collectReferences(producers: Record<string, readonly string[]>) {
  const used: KeySets = new Map(NAMESPACES.map((ns) => [ns, new Set<string>()]));
  const unregistered = new Set<string>();
  const add = (ns: string, key: string) => used.get(ns)?.add(key);

  for (const file of [...sourceFiles(WEB_SRC), ...sourceFiles(SHARED_REPORT_I18N)]) {
    const text = readFileSync(file, 'utf8');
    const scope = fileScope(file, text);

    for (const [, literal = ''] of text.matchAll(/['"`]([\w.:-]+)['"`]/g)) {
      const qualified = splitNamespace(literal);

      if (qualified) {
        add(...qualified);
      } else {
        scope.forEach((ns) => add(ns, literal));
      }
    }

    for (const [, head = ''] of text.matchAll(/`([\w.:-]+)\$\{/g)) {
      const qualified = splitNamespace(head);

      if (!qualified && !head.includes('.')) {
        continue;
      }

      const suffixes = producers[head];

      if (!suffixes) {
        unregistered.add(head);
        continue;
      }

      const targets: Array<[string, string]> = qualified ? [qualified] : scope.map((ns) => [ns, head]);

      targets.forEach(([ns, path]) => suffixes.forEach((suffix) => add(ns, `${path}${suffix}`)));
    }
  }

  return { used, unregistered: [...unregistered] };
}

function findOrphanKeys(catalog: Record<string, Tree>, used: KeySets): string[] {
  return Object.entries(catalog).flatMap(([ns, tree]) =>
    leafKeys(tree)
      .map((key) => key.replace(PLURAL_SUFFIX, ''))
      .filter((key) => !used.get(ns)?.has(key))
      .map((key) => `${ns}:${key}`)
  );
}

const catalog = LOCALE_RESOURCES.en as unknown as Record<string, Tree>;

describe('i18n catalog has no orphan keys', () => {
  const { used, unregistered } = collectReferences(DYNAMIC_KEY_PRODUCERS);

  it('registers a finite producer for every dynamic key head', () => {
    expect(unregistered).toEqual([]);
  });

  it('references every en key from source or a dynamic producer', () => {
    expect(findOrphanKeys(catalog, used)).toEqual([]);
  });

  it('flags an unused key under a dynamic prefix', () => {
    const reports = catalog.reports as Tree;
    const columns = reports.columns as Tree;
    const poisoned = { ...catalog, reports: { ...reports, columns: { ...columns, unused_test_key: 'Unused' } } };

    expect(findOrphanKeys(poisoned, used)).toEqual(['reports:columns.unused_test_key']);
  });

  it('has a catalog entry for every produced report column and total', () => {
    const missing = ['columns.', 'totals.'].flatMap((head) =>
      (DYNAMIC_KEY_PRODUCERS[head] ?? []).map((suffix) => `${head}${suffix}`).filter((key) => !leafKeys(catalog.reports as Tree).includes(key))
    );

    expect([...new Set(missing)]).toEqual([]);
  });
});
