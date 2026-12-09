import { useTranslation } from 'react-i18next';
import { minorToNumber } from '@tallymatic/shared';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';

export interface ReceivePaymentAmountProps {
  amount: string;
  paymentDate: string;
  maxDate: string;
  showPaymentDate: boolean;
  fullMinor: bigint;
  creditMinor: bigint;
  onAmount: (amount: string) => void;
  onPaymentDate: (paymentDate: string) => void;
  onFull: () => void;
}

export function ReceivePaymentAmount({
  amount,
  paymentDate,
  maxDate,
  showPaymentDate,
  fullMinor,
  creditMinor,
  onAmount,
  onPaymentDate,
  onFull,
}: ReceivePaymentAmountProps) {
  const { t } = useTranslation('ledger');
  const { currencyPrefix } = useLocale();

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-36 flex-1">
          <Input label={t('receive.amount')} inputMode="decimal" isMono placeholder="0.00" value={amount} onChange={(e) => onAmount(e.target.value)} />
        </div>
        {showPaymentDate && (
          <div className="w-40">
            <Input
              type="date"
              label={t('receive.paymentDate')}
              value={paymentDate}
              max={maxDate || undefined}
              required
              onChange={(e) => onPaymentDate(e.target.value)}
            />
          </div>
        )}
        <Button type="button" variant="outline" disabled={fullMinor <= 0n} onClick={onFull}>
          {t('receive.fullBalance')}
          {fullMinor > 0n && <span className="font-mono-num ms-1.5 text-zinc-500">{formatDisplayCurrency(minorToNumber(fullMinor), '')}</span>}
        </Button>
      </div>

      {creditMinor > 0n && (
        <p className="font-mono-num text-xs text-zinc-500 dark:text-zinc-400">
          {t('receive.includesCredit', { amount: formatDisplayCurrency(minorToNumber(creditMinor), currencyPrefix) })}
        </p>
      )}
    </div>
  );
}
