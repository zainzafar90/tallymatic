import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { isoYearMonth } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import { LOCALE_META } from '../../i18n';
import { Select, type SelectOption } from './select';

export interface MonthSelectProps {
  id?: string;
  label?: string;
  ariaLabel?: string;
  value: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  onChange: (yearMonth: string) => void;
}

const RECENT_MONTHS = 24;

export function buildRecentMonthOptions(intlTag: string, current: string): SelectOption[] {
  const formatter = new Intl.DateTimeFormat(intlTag, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const values = Array.from({ length: RECENT_MONTHS }, (_, i) => isoYearMonth(-i));

  if (/^\d{4}-\d{2}$/.test(current) && !values.includes(current)) {
    values.push(current);
  }

  return values.map((ym) => {
    const date = new Date(`${ym}-01T00:00:00Z`);

    return { value: ym, label: formatter.format(date) };
  });
}

export function MonthSelect({ id, label, ariaLabel, value, placeholder, disabled, className, onChange }: MonthSelectProps) {
  const { t } = useTranslation('ui');
  const { locale } = useLocale();
  const { intlTag } = LOCALE_META[locale];
  const options = useMemo(() => buildRecentMonthOptions(intlTag, value), [intlTag, value]);

  return (
    <Select
      id={id}
      label={label}
      ariaLabel={ariaLabel}
      value={value}
      options={options}
      placeholder={placeholder ?? t('monthSelect.placeholder')}
      searchable={false}
      disabled={disabled}
      className={className}
      onChange={onChange}
    />
  );
}
