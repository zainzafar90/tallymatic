import { CURRENCY_BY_CODE, minorToDecimalString, toMinor } from '@tezaccount/shared';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';

export interface InlineReceiptPanelProps {
  isOpen: boolean;
  onToggle: () => void;
  bankAccounts: Array<{ code: string; name: string }>;
  activeBank: string;
  cashAccountCode?: string;
  mode: string;
  amount: string;
  estimatedTotal: number | string;
  currencyPrefix: string;
  title?: string;
  direction?: 'receive' | 'pay';
  alwaysOpen?: boolean;
  onChangeBank: (code: string) => void;
  onChangeMode: (mode: string) => void;
  onChangeAmount: (amount: string) => void;
}

export function InlineReceiptPanel({
  isOpen,
  onToggle,
  bankAccounts,
  activeBank,
  cashAccountCode,
  mode,
  amount,
  estimatedTotal,
  currencyPrefix,
  title,
  direction = 'receive',
  alwaysOpen = false,
  onChangeBank,
  onChangeMode,
  onChangeAmount,
}: InlineReceiptPanelProps) {
  const { t } = useTranslation(['sales', 'common']);
  const digits = CURRENCY_BY_CODE.get(currencyPrefix)?.minorDigits ?? 2;
  const fullAmount = typeof estimatedTotal === 'string' ? estimatedTotal : minorToDecimalString(toMinor(estimatedTotal));
  const isPay = direction === 'pay';
  const expanded = isOpen || alwaysOpen;
  const isFixedCash = Boolean(cashAccountCode) && mode === 'cash';
  const accountOptions = bankAccounts.filter((b) => b.code !== cashAccountCode);

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
      <button
        type="button"
        onClick={onToggle}
        disabled={alwaysOpen}
        className="flex w-full cursor-pointer items-center justify-between px-4 py-3 disabled:cursor-default text-start text-xs font-semibold text-zinc-800 dark:text-zinc-200"
      >
        <span className="inline-flex items-center gap-2">
          {!alwaysOpen && (expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4 rtl:rotate-180" />)}
          {title ?? t('inlineReceipt.title')}
        </span>
        {expanded && Number(amount) > 0 && (
          <Badge color="emerald">{isPay ? t('inlineReceipt.paying') : t('inlineReceipt.receiving')} <span dir="ltr">{formatDisplayCurrency(Number(amount), currencyPrefix, digits)}</span></Badge>
        )}
      </button>
      {expanded && (
        <div className="grid grid-cols-1 gap-3 border-t border-zinc-950/10 p-4 md:grid-cols-3 dark:border-white/10">
          {isFixedCash ? (
            <Input label={isPay ? t('inlineReceipt.payFromAccount') : t('inlineReceipt.depositAccount')} value={t('inlineReceipt.cashAccount')} disabled readOnly />
          ) : (
            <Select
              label={isPay ? t('inlineReceipt.payFromAccount') : t('inlineReceipt.depositAccount')}
              value={activeBank}
              placeholder={t('inlineReceipt.selectBank')}
              options={(cashAccountCode ? accountOptions : bankAccounts).map((b) => ({ value: b.code, label: `${b.code} · ${b.name}` }))}
              onChange={onChangeBank}
            />
          )}
          <Select
            label={t('inlineReceipt.mode')}
            value={mode}
            options={[
              { value: 'cash', label: t('inlineReceipt.modes.cash') },
              { value: 'bank_transfer', label: t('inlineReceipt.modes.bankTransfer') },
              { value: 'cheque', label: t('inlineReceipt.modes.cheque') },
            ]}
            onChange={onChangeMode}
          />
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Input
                label={isPay ? t('inlineReceipt.amountPaidNow') : t('inlineReceipt.amountReceivedNow')}
                placeholder={Number(estimatedTotal) > 0 ? fullAmount : ''}
                value={amount}
                onChange={(e) => onChangeAmount(e.target.value)}
                isMono
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={Number(estimatedTotal) <= 0}
              onClick={() => onChangeAmount(fullAmount)}
            >
              {t('inlineReceipt.payFull')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
