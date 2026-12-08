import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { apiErrorMessage } from '../../../app/api-error-message';
import { formatDisplayCurrency } from '../../../app/format-currency';
import { DateText } from '../../../components/ui/date-text';
import { useProductCostInsight } from './cost-insight.queries';

export interface ProductCostInsightPopoverProps {
  productId: string;
  currencyPrefix: string;
}

function CostInsightBody({ productId, currencyPrefix }: ProductCostInsightPopoverProps) {
  const { t } = useTranslation(['sales', 'common']);
  const query = useProductCostInsight(productId, true);

  if (query.isPending) {
    return <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('costInsight.loading')}</p>;
  }

  if (query.isError || !query.data) {
    return (
      <p className="text-xs text-rose-600 dark:text-rose-400">
        {query.error ? apiErrorMessage(query.error) : t('costInsight.unavailable')}
      </p>
    );
  }

  const d = query.data;

  return (
    <div className="space-y-2 text-xs">
      <div className="rounded-lg bg-emerald-600 px-2.5 py-1.5 font-semibold text-white">
        {t('costInsight.title')}
      </div>

      {d.lastPurchase ? (
        <div className="space-y-1 px-0.5 text-zinc-700 dark:text-zinc-200">
          <div className="flex justify-between gap-3">
            <span className="text-zinc-500 dark:text-zinc-400">{t('costInsight.billNo')}</span>
            <span className="font-mono-num font-medium">{d.lastPurchase.billNumber}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-zinc-500 dark:text-zinc-400">{t('costInsight.billDate')}</span>
            <DateText value={d.lastPurchase.billDate} />
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-zinc-500 dark:text-zinc-400">{t('costInsight.qtyPurchased')}</span>
            <span className="font-mono-num">{d.lastPurchase.qtyPurchased}</span>
          </div>
          <div className="flex justify-between gap-3 font-semibold text-zinc-950 dark:text-white">
            <span>{t('costInsight.lastRate')}</span>
            <span dir="ltr" className="font-mono-num shrink-0 whitespace-nowrap text-emerald-700 dark:text-emerald-400">
              {formatDisplayCurrency(d.lastPurchase.unitPurchaseRate, currencyPrefix)}
            </span>
          </div>
          {d.lastPurchase.landedCostPerUnit > 0 && (
            <div className="flex justify-between gap-3">
              <span className="text-zinc-500 dark:text-zinc-400">{t('costInsight.landedCost')}</span>
              <span dir="ltr" className="font-mono-num shrink-0 whitespace-nowrap">
                +{formatDisplayCurrency(d.lastPurchase.landedCostPerUnit, currencyPrefix)}
              </span>
            </div>
          )}
        </div>
      ) : (
        <p className="px-0.5 text-zinc-500 dark:text-zinc-400">
          {t('costInsight.noBillsYet', {
            cost: formatDisplayCurrency(d.catalogPurchaseCost, currencyPrefix),
          })}
        </p>
      )}

      <div className="border-t border-zinc-950/10 pt-1.5 dark:border-white/10">
        <div className="flex justify-between gap-3 text-zinc-600 dark:text-zinc-300">
          <span>{t('costInsight.avgCostOnHand')}</span>
          <span dir="ltr" className="font-mono-num shrink-0 whitespace-nowrap font-semibold text-zinc-950 dark:text-white">
            {d.avgCostOnHand !== null ? formatDisplayCurrency(d.avgCostOnHand, currencyPrefix) : '—'}
          </span>
        </div>
        <div className="mt-0.5 flex justify-between gap-3 text-[11px] text-zinc-500 dark:text-zinc-400">
          <span>{t('costInsight.inStock')}</span>
          <span className="font-mono-num">{d.stockOnHand}</span>
        </div>
      </div>
    </div>
  );
}

export function ProductCostInsightPopover({ productId, currencyPrefix }: ProductCostInsightPopoverProps) {
  const { t } = useTranslation('sales');

  return (
    <Popover className="relative inline-flex items-center">
      {({ open }) => (
        <>
          <PopoverButton
            type="button"
            title={t('costInsight.buttonLabel')}
            aria-label={t('costInsight.buttonLabel')}
            className="inline-flex size-6 items-center justify-center rounded-md text-emerald-600 transition hover:bg-emerald-500/15 hover:text-emerald-700 focus:outline-none dark:text-emerald-400 dark:hover:text-emerald-300"
          >
            <Info className="size-3.5" />
          </PopoverButton>

          <PopoverPanel
            anchor="bottom end"
            className="z-50 mt-1.5 w-72 rounded-xl border border-zinc-950/10 bg-white p-3 shadow-lg dark:border-white/15 dark:bg-zinc-900"
          >
            {open && <CostInsightBody productId={productId} currencyPrefix={currencyPrefix} />}
          </PopoverPanel>
        </>
      )}
    </Popover>
  );
}
