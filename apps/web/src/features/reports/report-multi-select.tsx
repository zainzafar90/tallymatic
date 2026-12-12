import { useTranslation } from 'react-i18next';
import { MultiSelect, type MultiSelectProps } from '../../components/ui/multi-select';

type Props = Pick<MultiSelectProps, 'options' | 'allLabel' | 'onChange'> & { label: string; value?: string[] };

export function ReportMultiSelect({ label, value, ...props }: Props) {
  const { t } = useTranslation(['reports', 'common']);

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm/6 font-medium text-zinc-950 sm:text-xs/5 dark:text-white">{label}</span>
      <MultiSelect
        {...props} ariaLabel={label} value={value ?? []}
        countLabel={count => t('runner.chosenCount', { count })} clearLabel={t('common:actions.clear')}
      />
    </div>
  );
}
