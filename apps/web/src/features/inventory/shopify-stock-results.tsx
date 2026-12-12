import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeColor } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { ListSearchInput } from '../../components/ui/list-search-input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import type { ComparisonRow } from './shopify-stock';

const pageSize = 20;
const stockFilters = ['all', 'different', 'review', 'matched'] as const;
const availableFilters = ['all', 'availableOnly', 'review'] as const;
const filterLabels = {
  all: 'shopify.filters.all',
  availableOnly: 'shopify.status.availableOnly',
  different: 'shopify.filters.different',
  review: 'shopify.filters.review',
  matched: 'shopify.filters.matched',
} as const;
const statusLabels = {
  matched: 'shopify.status.matched',
  availableOnly: 'shopify.status.availableOnly',
  notStocked: 'shopify.status.notStocked',
  different: 'shopify.status.different',
  missingSku: 'shopify.status.missingSku',
  missingLocation: 'shopify.status.missingLocation',
  missingQuantity: 'shopify.status.missingQuantity',
  invalidQuantity: 'shopify.status.invalidQuantity',
  duplicateSnapshot: 'shopify.status.duplicateSnapshot',
  duplicateProduct: 'shopify.status.duplicateProduct',
  missingProductSku: 'shopify.status.missingProductSku',
  unmapped: 'shopify.status.unmapped',
  missingSnapshot: 'shopify.status.missingSnapshot',
} as const;
const colors: Record<'different' | 'review' | 'matched' | 'availableOnly', BadgeColor> = {
  different: 'rose', review: 'amber', matched: 'emerald', availableOnly: 'sky',
};

function group(row: ComparisonRow) {
  return row.status === 'different' || row.status === 'matched' || row.status === 'availableOnly' ? row.status : 'review';
}

export function ShopifyStockResults({ rows, capturedAt, availableOnly }: { rows: ComparisonRow[]; capturedAt: string; availableOnly: boolean }) {
  const { t } = useTranslation('inventory');
  const filters = availableOnly ? availableFilters : stockFilters;
  const [filter, setFilter] = useState<typeof filters[number]>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const needle = search.trim().toLowerCase();
  const filtered = rows.filter(row => (filter === 'all' || group(row) === filter) &&
    [row.sku, row.product?.name, row.product?.code].some(value => value?.toLowerCase().includes(needle)));
  const visible = filtered.slice(page * pageSize, (page + 1) * pageSize);

  return (
    <section aria-label={t('shopify.results')} className="space-y-3 border-t border-zinc-950/10 pt-3 dark:border-white/10">
      <p role="status" className="text-xs/5 text-zinc-600 dark:text-zinc-300">
        {t('shopify.asOf', { time: new Date(capturedAt).toLocaleString() })}{' '}
        {availableOnly ? t('shopify.availableWarning') : t('shopify.onHandBasis')}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {filters.map(key => (
            <Button key={key} size="xs" aria-pressed={key === filter} variant={key === filter ? 'dark' : 'outline'}
              onClick={() => {
                setPage(0);
                setFilter(key);
              }}>
              {t(filterLabels[key])} · {key === 'all' ? rows.length : rows.filter(row => group(row) === key).length}
            </Button>
          ))}
        </div>
        <ListSearchInput placeholder={t('shopify.find')} value={search} onChange={value => {
          setPage(0);
          setSearch(value);
        }} />
      </div>
      {!visible.length && <p className="py-4 text-center text-sm text-zinc-500">{t('shopify.empty')}</p>}
      <ul className="divide-y divide-zinc-950/10 dark:divide-white/10">
        {visible.map(row => (
          <li key={row.record ? 'csv-' + row.record : 'product-' + row.product?.code} className="grid gap-2 py-3 text-sm sm:grid-cols-[1fr_1.3fr] sm:items-center">
            <div className="min-w-0 space-y-1 wrap-anywhere">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="font-mono-num whitespace-pre-wrap">{row.sku || '—'}</strong>
                <Badge color={colors[group(row)]}>{t(statusLabels[row.status])}</Badge>
              </div>
              <div className="text-xs/5 text-zinc-600 dark:text-zinc-300">
                {row.record && <span className="me-2">{t('shopify.record', { number: row.record })}</span>}
                {row.product && <span>{row.product.name} · {row.product.code}</span>}
              </div>
            </div>
            <dl className="grid grid-cols-3 gap-2 wrap-anywhere sm:text-end">
              <div>
                <dt className="text-xs text-zinc-500 dark:text-zinc-400">{availableOnly ? t('shopify.availableLabel') : t('shopify.onHandLabel')}</dt>
                <dd className="font-mono-num">{row.quantity || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500 dark:text-zinc-400">{t('history.stock')}</dt>
                <dd className="font-mono-num">{row.product?.onHand ?? '—'} {row.product?.unit}</dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500 dark:text-zinc-400">{t('shopify.difference')}</dt>
                <dd className="font-mono-num font-semibold">{row.difference ?? '—'}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
      <PaginationBar page={page} pageSize={pageSize} total={filtered.length} onPageChange={setPage} />
    </section>
  );
}
