import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { requestJson } from '../../app/http-client';
import { queryKeys } from '../../app/query-keys';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { maxSnapshotBytes, parseShopifySnapshot, SnapshotError, type ShopifySnapshot } from './shopify-snapshot';
import { compareShopifyStock, type LocalStock } from './shopify-stock';
import { ShopifyStockResults } from './shopify-stock-results';
import type { WarehousesOverviewDto } from './warehouses.api';

interface ShopifyStockDialogProps {
  warehouses: WarehousesOverviewDto['warehouses'];
  onClose: () => void;
}

interface WarehouseStock {
  capturedAt: string;
  products: LocalStock[];
}

export function ShopifyStockDialog({ warehouses, onClose }: ShopifyStockDialogProps) {
  const { t } = useTranslation('inventory');
  const [snapshot, setSnapshot] = useState<ShopifySnapshot>();
  const [filename, setFilename] = useState('');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<SnapshotError['key']>();
  const [location, setLocation] = useState('');
  const [warehouse, setWarehouse] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const query = useQuery({
    queryKey: [...queryKeys.warehousesOverview, 'shopify-stock', warehouse],
    queryFn: ({ signal }) => requestJson<WarehouseStock>('/api/inventory/shopify-stock?warehouseId=' + encodeURIComponent(warehouse), { signal }),
    enabled: false, gcTime: 0, retry: false,
  });
  const locations = snapshot?.locations ?? [];
  const rows = useMemo(() => location ? snapshot?.select(location) : undefined, [snapshot, location]);
  const options = warehouses.filter(w => w.status === 'active' && ['standard', 'pos_counter'].includes(w.warehouseType));
  const excluded = snapshot && rows ? snapshot.total - rows.length : 0;
  const busy = reading || query.isFetching;
  const canCompare = !!rows && options.some(w => w.id === warehouse) && !busy;
  const stock = submitted && canCompare && !query.isError ? query.data : undefined;
  const results = useMemo(() => stock && rows && compareShopifyStock(rows, stock.products), [rows, stock]);

  async function readFile(file?: File) {
    setSubmitted(false);
    setSnapshot(undefined);
    setFilename(file?.name ?? '');
    setLocation('');
    setError(undefined);

    if (!file) {
      return;
    }

    if (file.size > maxSnapshotBytes) {
      setError('shopify.tooLarge');

      return;
    }

    setReading(true);

    try {
      setSnapshot(parseShopifySnapshot(new Uint8Array(await file.arrayBuffer())));
    } catch (reason) {
      setError(reason instanceof SnapshotError ? reason.key : 'shopify.invalid');
    } finally {
      setReading(false);
    }
  }

  function compare() {
    setSubmitted(true);
    void query.refetch({ cancelRefetch: false });
  }

  return (
    <SheetDialog isOpen onClose={onClose} title={t('shopify.title')} subtitle={t('shopify.summary')} size="xl">
      <div className="space-y-4">
        {stock && (
          <div className="flex items-center justify-between gap-2">
            <strong className="min-w-0 truncate text-sm">{filename}</strong>
            <Button size="xs" className="shrink-0" onClick={() => setSubmitted(false)}>{t('shopify.change')}</Button>
          </div>
        )}
        <div hidden={Boolean(stock)} className="space-y-1.5">
          <Input type="file" accept=".csv,text/csv" label={t('shopify.file')} disabled={busy}
            className="min-w-0 text-sm file:me-3 file:cursor-pointer file:font-semibold file:text-emerald-700 dark:file:text-emerald-300"
            onChange={event => void readFile(event.currentTarget.files?.[0])} />
          <p className="text-xs/5 text-zinc-600 dark:text-zinc-300">{t('shopify.format')}</p>
          {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{t(error)}</p>}
          {snapshot?.basis === 'available' && <p className="text-sm text-amber-800 dark:text-amber-300">{t('shopify.availableWarning')}</p>}
          {snapshot && !locations.length && (
            <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{t('shopify.status.missingLocation')}</p>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label={t('shopify.location')} value={location} disabled={!locations.length || busy}
            options={locations.map(value => ({ value, label: value.trim() === value ? value : JSON.stringify(value) }))}
            onChange={value => {
              setSubmitted(false);
              setLocation(value);
            }} />
          <Select label={t('shopify.warehouse')} value={warehouse} disabled={busy || !options.length}
            options={options.map(w => ({ value: w.id, label: w.name, description: w.code }))}
            onChange={value => {
              setSubmitted(false);
              setWarehouse(value);
            }} />
        </div>
        {rows === null && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{t('shopify.locationLimit')}</p>}
        {!options.length && <p role="alert" className="text-sm">{t('shopify.noWarehouse')}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" disabled={!canCompare} onClick={compare}>{t('shopify.compare')}</Button>
          {busy && <p role="status" className="text-xs">{t('shopify.loading')}</p>}
          {snapshot && rows && !busy && <p className="text-xs text-zinc-500">{t('shopify.excluded', { excluded, total: snapshot.total })}</p>}
        </div>
        {submitted && query.isError && <QueryErrorState title={t('shopify.failed')} error={query.error} onRetry={compare} />}
        {snapshot && stock && results && <ShopifyStockResults availableOnly={snapshot.basis === 'available'} rows={results} capturedAt={stock.capturedAt} />}
      </div>
    </SheetDialog>
  );
}
