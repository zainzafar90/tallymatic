import { useTranslation } from 'react-i18next';
import { minorToNumber } from '@tezaccount/shared';
import { formatDisplayCurrency } from '../../app/format-currency';
import { formatDisplayDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import { useDateFormat } from '../../components/ui/date-text';
import type { ReceivePlan } from './receive-payment-plan';

export interface ReceivePaymentSummaryProps {
  plan: ReceivePlan;
  isPdc: boolean;
  chequeDate: string;
  hasPicks: boolean;
  keepAdvance: boolean;
  onKeepAdvance: (value: boolean) => void;
}

const NOTE = 'rounded-lg px-3 py-2 text-xs';

export function ReceivePaymentSummary({ plan, isPdc, chequeDate, hasPicks, keepAdvance, onKeepAdvance }: ReceivePaymentSummaryProps) {
  const { t } = useTranslation('ledger');
  const { currencyPrefix } = useLocale();
  const dateFormat = useDateFormat();
  const money = (minor: bigint) => formatDisplayCurrency(minorToNumber(minor), currencyPrefix);
  const divisionLine = plan.divisions.map((d) => `${d.name} ${formatDisplayCurrency(minorToNumber(d.minor), '')}`).join(' · ');

  if (isPdc) {
    return (
      <p className={`${NOTE} bg-sky-50 text-sky-800 dark:bg-sky-500/10 dark:text-sky-300`}>
        {t('receive.chequeLater', { date: formatDisplayDate(chequeDate, dateFormat) })}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        {hasPicks ? t('receive.pickedBills') : t('receive.oldestFirst')}
      </p>

      {plan.divisions.length > 1 && (
        <p className="font-mono-num text-xs font-medium text-zinc-800 dark:text-zinc-200">{divisionLine}</p>
      )}

      {plan.picksExceedAmount && (
        <p role="alert" className={`${NOTE} bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300`}>
          {t('receive.overPicked')}
        </p>
      )}

      {plan.surplusMinor > 0n && (
        <label className={`${NOTE} flex items-start gap-2 bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200`}>
          <input
            type="checkbox"
            className="mt-0.5"
            checked={keepAdvance}
            onChange={(e) => onKeepAdvance(e.target.checked)}
          />
          <span>
            {plan.allocations.length === 0
              ? t('receive.advanceAll', { amount: money(plan.surplusMinor) })
              : t('receive.keepAdvance', { amount: money(plan.surplusMinor) })}
          </span>
        </label>
      )}
    </div>
  );
}
