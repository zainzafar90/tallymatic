import type { TFunction } from 'i18next';
import type { Labels } from 'react-day-picker';

export function buildCalendarLabels(t: TFunction<['ui', 'common']>, intlTag: string): Partial<Labels> {
  const longDate = new Intl.DateTimeFormat(intlTag, { dateStyle: 'full' });
  const monthYear = new Intl.DateTimeFormat(intlTag, { month: 'long', year: 'numeric' });
  const weekday = new Intl.DateTimeFormat(intlTag, { weekday: 'long' });

  return {
    labelDayButton: (date, modifiers) => {
      const label = { date: longDate.format(date) };

      if (modifiers.today && modifiers.selected) {
        return t('ui:calendar.dayTodaySelected', label);
      }

      if (modifiers.today) {
        return t('ui:calendar.dayToday', label);
      }

      return modifiers.selected ? t('ui:calendar.daySelected', label) : label.date;
    },
    labelGridcell: (date, modifiers) => {
      const label = { date: longDate.format(date) };

      return modifiers?.today ? t('ui:calendar.dayToday', label) : label.date;
    },
    labelGrid: (date) => monthYear.format(date),
    labelWeekday: (date) => weekday.format(date),
    labelWeekNumber: (number) => t('ui:calendar.weekNumber', { number }),
    labelWeekNumberHeader: () => t('ui:calendar.weekNumberHeader'),
    labelMonthDropdown: () => t('ui:calendar.monthLabel'),
    labelYearDropdown: () => t('ui:calendar.yearLabel'),
    labelNext: () => t('ui:calendar.nextMonth'),
    labelPrevious: () => t('ui:calendar.previousMonth'),
    labelNav: () => t('ui:calendar.navigation'),
  };
}
