import { useTranslation } from 'react-i18next';
import { isoYearMonth, monthDateRange, todayPktIsoDate } from '../../app/format-date';
import { Select } from '../../components/ui/select';

interface Range {
  fromDate?: string;
  toDate?: string;
}

export function ReportDateRange({ fromDate, toDate, comparative, onChange }: Range & { comparative: boolean; onChange: (range: Range) => void }) {
  const { t } = useTranslation('reports');
  const today = todayPktIsoDate();
  const previous = monthDateRange(isoYearMonth(-1));
  const month = monthDateRange(isoYearMonth());
  const ranges = [
    ...comparative ? [] : [{ value: 'all', label: t('runner.allDates'), fromDate: undefined, toDate: undefined }],
    { value: 'today', label: t('runner.today'), fromDate: today, toDate: today },
    { value: 'month', label: t('runner.thisMonth'), fromDate: month.from, toDate: month.to },
    { value: 'previous', label: t('runner.lastMonth'), fromDate: previous.from, toDate: previous.to },
    { value: 'year', label: t('runner.yearToDate'), fromDate: today.slice(0, 4) + '-01-01', toDate: today },
  ];
  const defaultPeriod = comparative && !fromDate && !toDate ? 'year' : '';
  const match = ranges.find(range => range.fromDate === fromDate && range.toDate === toDate);

  return (
    <Select
      label={t('runner.dateRange')} options={ranges} value={match?.value ?? defaultPeriod}
      placeholder={t('runner.customDates')}
      onChange={key => {
        const range = ranges.find(r => r.value === key);

        if (range) {
          onChange({ fromDate: range.fromDate, toDate: range.toDate });
        }
      }}
    />
  );
}
