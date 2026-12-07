import { formatDisplayDate } from '../../app/format-date';
import { useSmartSettings } from '../../features/settings/smart-settings.queries';

export interface DateTextProps {
  value: string | null | undefined;
  className?: string;
}

export function DateText({ value, className }: DateTextProps) {
  const smartQuery = useSmartSettings();
  const format = smartQuery.data?.preferences.dateFormat ?? 'dd/mm/yyyy';

  return <span className={className}>{formatDisplayDate(value, format)}</span>;
}
