import { formatDisplayCurrency } from '../app/format-currency';
import { LOCALE_META, type AppLocale } from './locale-meta';

const BASE_CURRENCY = 'PKR';
const INVALID_DATE = '—';

export function getCurrencyPrefix(locale: AppLocale, currencyCode: string = BASE_CURRENCY): string {
  return currencyCode === BASE_CURRENCY ? LOCALE_META[locale].currencyPrefix : currencyCode;
}

export function formatLocaleMoney(amount: number, locale: AppLocale, currencyCode: string = BASE_CURRENCY): string {
  return formatDisplayCurrency(amount, getCurrencyPrefix(locale, currencyCode));
}

export function formatLocaleNumber(value: number, locale: AppLocale, maximumFractionDigits = 2): string {
  const safeValue = Number.isFinite(value) ? value : 0;

  return new Intl.NumberFormat(LOCALE_META[locale].intlTag, { maximumFractionDigits }).format(safeValue);
}

export function formatLocaleDate(iso: string | null | undefined, locale: AppLocale): string {
  if (!iso || iso.trim().length < 10) {
    return INVALID_DATE;
  }

  const [year, month, day] = iso.slice(0, 10).split('-').map(Number);

  const date = new Date(Date.UTC(year ?? 0, (month ?? 0) - 1, day ?? 0));
  const isValid =
    Boolean(year && month && day) &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === (month ?? 0) - 1 &&
    date.getUTCDate() === day;

  if (!isValid) {
    return INVALID_DATE;
  }

  return new Intl.DateTimeFormat(LOCALE_META[locale].intlTag, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}
