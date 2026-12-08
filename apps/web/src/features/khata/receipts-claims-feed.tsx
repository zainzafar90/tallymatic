import { Sparkles } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { claimResolutionKey } from './claim-resolution-key';
import type { CustomerClaimSummary, ReceiptView } from './khata.types';

export interface ReceiptsClaimsFeedProps {
  receipts: ReceiptView[];
  claims: CustomerClaimSummary[];
}

const ALLOC_KEYS: Record<string, ParseKeys<'ledger'>> = {
  pro_rata: 'allocation.pro_rata',
  priority_waterfall: 'allocation.priority_waterfall',
  manual: 'allocation.manual',
};

export function ReceiptsClaimsFeed({ receipts, claims }: ReceiptsClaimsFeedProps) {
  const { t } = useTranslation('ledger');
  const { currencyPrefix } = useLocale();

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          {t('trancheReceiptsTitle')} ({receipts.length})
        </h4>
        <div className="mt-3 space-y-2.5">
          {receipts.length === 0 ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">{t('receipts.empty')}</p>
          ) : (
            receipts.map((receipt) => (
              <div
                key={receipt.id}
                className="rounded-lg border border-zinc-950/5 bg-zinc-50 p-3 text-xs dark:border-white/5 dark:bg-white/[4%]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
                    {receipt.voucherNo} · +{formatDisplayCurrency(receipt.totalSettled, currencyPrefix)}
                  </span>
                  <Badge color="zinc">{t(ALLOC_KEYS[receipt.allocationMode] ?? 'allocation.manual')}</Badge>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {receipt.allocations.map((alloc) => (
                    <span
                      key={`${receipt.id}-${alloc.invoiceId}-${alloc.businessUnitId}`}
                      className="rounded bg-white px-2 py-0.5 font-mono-num text-xs text-zinc-800 ring-1 ring-zinc-950/5 dark:bg-zinc-900 dark:text-zinc-200 dark:ring-white/10"
                    >
                      {alloc.businessUnitName}: {alloc.allocated.toLocaleString()}
                    </span>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          {t('claimsClearingTitle')} ({claims.length})
        </h4>
        <div className="mt-3 space-y-2.5">
          {claims.length === 0 ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              <Trans
                t={t}
                i18nKey="receipts.noClaims"
                values={{ action: t('logClaim') }}
                components={{ bold: <strong /> }}
              />
            </p>
          ) : (
            claims.map((claim) => (
              <div
                key={claim.id}
                className="rounded-lg border border-rose-500/20 bg-rose-500/8 p-3 text-xs dark:border-rose-400/20 dark:bg-rose-500/10"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-num font-semibold text-rose-700 dark:text-rose-300">
                    {claim.claimNumber} · {t(claimResolutionKey(claim.resolution))}
                  </span>
                  <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">
                    {claim.approvedAmount > 0
                      ? formatDisplayCurrency(claim.approvedAmount, currencyPrefix)
                      : '—'}
                  </span>
                </div>
                <p className="mt-1 text-zinc-800 dark:text-zinc-200">
                  {claim.productName} ({claim.businessUnitName}) — {claim.reason}
                </p>
                {claim.interUnitClearings.length > 0 && (
                  <div className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <Sparkles className="size-3.5 shrink-0" />
                    {t('receipts.autoClearing', {
                      items: claim.interUnitClearings
                        .map((item) => `${item.fromUnitName} → ${item.toUnitName} ${formatDisplayCurrency(item.amount, currencyPrefix)}`)
                        .join(' · '),
                    })}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
