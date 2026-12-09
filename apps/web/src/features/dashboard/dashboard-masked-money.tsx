import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';

export interface DashboardMaskedMoneyProps {
  value: number | null;
  currencyPrefix: string;
}

export function DashboardMaskedMoney({ value, currencyPrefix }: DashboardMaskedMoneyProps) {
  const { t } = useTranslation('dashboard');

  if (value === null) {
    return <span className="text-xs font-normal text-zinc-500 dark:text-zinc-400">{t('hiddenForRole')}</span>;
  }

  return <>{formatDisplayCurrency(value, currencyPrefix)}</>;
}
