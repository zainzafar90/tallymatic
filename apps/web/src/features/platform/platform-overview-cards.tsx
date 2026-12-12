import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DATASET_LABEL_KEYS } from './octal-import-datasets';
import type { PlatformOverviewResponse } from './platform.api';

type PlatformKey = ParseKeys<'platform'>;

const STATUS_KEYS: Record<string, PlatformKey> = {
  active: 'status.active',
  inactive: 'status.inactive',
  configured: 'status.configured',
  pending: 'status.pending',
  imported: 'status.imported',
  validated: 'status.validated',
  dry_run: 'status.dryRun',
  failed: 'status.failed',
  queued: 'status.queued',
  sent: 'status.sent',
  delivered: 'status.delivered',
};

export interface PlatformOverviewCardsProps {
  data: PlatformOverviewResponse;
  currencyPrefix: string;
  onOpenShopify?: () => void;
}

export function PlatformOverviewCards({ data: d, currencyPrefix, onOpenShopify }: PlatformOverviewCardsProps) {
  const { t } = useTranslation('platform');

  function entityLabel(raw: string): string {
    const key = DATASET_LABEL_KEYS[raw];

    return key ? t(key) : raw;
  }

  function statusLabel(raw: string): string {
    const key = STATUS_KEYS[raw];

    return key ? t(key) : raw;
  }

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('integrations.title')}</h3>
          {onOpenShopify && <Button size="xs" variant="outline" onClick={onOpenShopify}>{t('website.overview')}</Button>}
        </div>
        <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
          {d.integrations.length === 0 ? (
            <p className="py-4 text-center text-xs text-zinc-500">{t('integrations.empty')}</p>
          ) : (
            d.integrations.map((i) => (
              <div key={i.id} className="flex items-center justify-between py-2 text-xs">
                <div>
                  <p className="font-semibold">{i.displayName}</p>
                  <p className="text-[11px] text-zinc-500">{i.provider}{i.hasWebhookSecret ? ` · ${t('integrations.hmacReady')}` : ''}</p>
                </div>
                <Badge color={i.enabled ? 'emerald' : 'zinc'}>{statusLabel(i.status)}</Badge>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('history.title')}</h3>
        <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
          {d.importBatches.length === 0 ? (
            <p className="py-4 text-center text-xs text-zinc-500">{t('history.empty')}</p>
          ) : (
            d.importBatches.map((b) => (
              <div key={b.id} className="flex items-center justify-between py-2 text-xs">
                <div>
                  <p className="font-semibold">{entityLabel(b.entityType)}</p>
                  <p className="font-mono-num text-[11px] text-zinc-500">{t('history.rows', { imported: b.importedRows, count: b.totalRows })}</p>
                </div>
                <Badge color={b.status === 'imported' ? 'emerald' : 'sky'}>{statusLabel(b.status)}</Badge>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('portal.title')}</h3>
        <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
          {d.portalPayments.map((p) => (
            <div key={p.id} className="flex items-center justify-between py-2 text-xs">
              <span><strong>{p.customerName}</strong> · {p.referenceNo}</span>
              <Badge color="emerald">{formatDisplayCurrency(p.amount, currencyPrefix)}</Badge>
            </div>
          ))}
          {d.outboundMessages.slice(0, 5).map((m) => (
            <div key={m.id} className="flex items-center justify-between py-2 text-xs">
              <span className="truncate">{m.channel.toUpperCase()} → {m.recipient}</span>
              <Badge color="sky">{statusLabel(m.status)}</Badge>
            </div>
          ))}
          {d.portalPayments.length === 0 && d.outboundMessages.length === 0 && (
            <p className="py-4 text-center text-xs text-zinc-500">{t('portal.empty')}</p>
          )}
        </div>
      </div>
    </div>
  );
}
