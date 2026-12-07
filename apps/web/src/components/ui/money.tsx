import { formatCurrency } from '../../app/format-currency';
import { cn } from './cn';

export type MoneyMode = 'plain' | 'signed' | 'party';
export type MoneyTone = 'neutral' | 'positive' | 'negative' | 'credit';

export interface MoneyDisplayMeta {
  formatted: string;
  tone: MoneyTone;
  suffix: string | null;
}

export function describeMoneyDisplay(amount: number, prefix: string, mode: MoneyMode): MoneyDisplayMeta {
  const isZero = Math.abs(amount) < 0.005;

  if (isZero) {
    return { formatted: formatCurrency(0, prefix), tone: 'neutral', suffix: null };
  }

  if (mode === 'party') {
    if (amount < 0) {
      return { formatted: formatCurrency(Math.abs(amount), prefix), tone: 'credit', suffix: 'Advance' };
    }

    return { formatted: formatCurrency(amount, prefix), tone: 'positive', suffix: 'Due' };
  }

  if (mode === 'signed') {
    return {
      formatted: formatCurrency(amount, prefix),
      tone: amount < 0 ? 'negative' : 'positive',
      suffix: null,
    };
  }

  return {
    formatted: formatCurrency(amount, prefix),
    tone: amount < 0 ? 'negative' : 'neutral',
    suffix: null,
  };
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
  const meta = describeMoneyDisplay(amount, prefix, mode);

  return (
    <span className={cn('font-mono-num inline-flex items-baseline gap-1 font-semibold', TONE_CLASSES[meta.tone], className)}>
      <span>{meta.formatted}</span>
      {meta.suffix && (
        <span className="text-[10px] font-medium uppercase tracking-wide opacity-80">{meta.suffix}</span>
      )}
    </span>
  );
}
