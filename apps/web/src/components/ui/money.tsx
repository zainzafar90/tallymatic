import { useTranslation } from 'react-i18next';
import { formatCurrency, formatSignedNumber } from '../../app/format-currency';
import { cn } from './cn';

export type MoneyMode = 'plain' | 'signed' | 'party';
export type MoneyTone = 'neutral' | 'positive' | 'negative' | 'credit';

export interface MoneyDisplayMeta {
  formatted: string;
  prefix: string;
  numberText: string;
  tone: MoneyTone;
  suffixKey: 'money.due' | 'money.advance' | null;
}

function buildMeta(amount: number, prefix: string, tone: MoneyTone, suffixKey: MoneyDisplayMeta['suffixKey']): MoneyDisplayMeta {
  return { formatted: formatCurrency(amount, prefix), prefix, numberText: formatSignedNumber(amount), tone, suffixKey };
}

export function describeMoneyDisplay(amount: number, prefix: string, mode: MoneyMode): MoneyDisplayMeta {
  if (Math.abs(amount) < 0.005) {
    return buildMeta(0, prefix, 'neutral', null);
  }

  if (mode === 'party') {
    return amount < 0
      ? buildMeta(Math.abs(amount), prefix, 'credit', 'money.advance')
      : buildMeta(amount, prefix, 'positive', 'money.due');
  }

  if (mode === 'signed') {
    return buildMeta(amount, prefix, amount < 0 ? 'negative' : 'positive', null);
  }

  return buildMeta(amount, prefix, amount < 0 ? 'negative' : 'neutral', null);
}

const TONE_CLASSES: Record<MoneyTone, string> = {
  neutral: 'text-zinc-600 dark:text-zinc-400',
  positive: 'text-emerald-700 dark:text-emerald-400',
  negative: 'text-rose-600 dark:text-rose-400',
  credit: 'text-sky-700 dark:text-sky-400',
};

export interface MoneyProps {
  amount: number;
  prefix?: string;
  mode?: MoneyMode;
  className?: string;
}

export function Money({ amount, prefix = '', mode = 'plain', className }: MoneyProps) {
  const { t } = useTranslation('ui');
  const meta = describeMoneyDisplay(amount, prefix, mode);

  return (
    <span className={cn('font-mono-num inline-flex items-baseline gap-1 font-semibold', TONE_CLASSES[meta.tone], className)}>
      {meta.prefix && <span>{meta.prefix}</span>}
      <bdi dir="ltr">{meta.numberText}</bdi>
      {meta.suffixKey && (
        <span className="text-[10px] font-medium uppercase tracking-wide opacity-80">{t(meta.suffixKey)}</span>
      )}
    </span>
  );
}
