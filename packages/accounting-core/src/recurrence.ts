import { AccountingValidationError } from './errors.js';

export type RecurrencePattern = 'daily' | 'weekly' | 'monthly' | 'ordinal' | 'yearly';

export interface RecurrenceRule {
  pattern: RecurrencePattern;
  intervalCount: number;
  ordinalWeek?: number | null;
  ordinalWeekday?: number | null;
  endDate?: string | null;
  remainingOccurrences?: number | null;
}

function parseIsoUtc(iso: string): Date {
  const [y = 2026, m = 1, d = 1] = iso.split('-').map(Number);

  return new Date(Date.UTC(y, m - 1, d));
}

function formatIsoUtc(dt: Date): string {
  return dt.toISOString().slice(0, 10);
}

function daysInMonthUtc(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

function computeOrdinalDayInMonth(year: number, monthIndex: number, week: number, weekday: number): Date {
  const totalDays = daysInMonthUtc(year, monthIndex);

  if (week === -1) {
    for (let day = totalDays; day >= 1; day--) {
      const candidate = new Date(Date.UTC(year, monthIndex, day));

      if (candidate.getUTCDay() === weekday) {
        return candidate;
      }
    }
  }

  let matches = 0;

  for (let day = 1; day <= totalDays; day++) {
    const candidate = new Date(Date.UTC(year, monthIndex, day));

    if (candidate.getUTCDay() === weekday) {
      matches++;

      if (matches === week) {
        return candidate;
      }
    }
  }

  return new Date(Date.UTC(year, monthIndex, totalDays));
}

export function advanceRecurrenceDate(currentIso: string, rule: RecurrenceRule): string {
  const step = Math.max(1, rule.intervalCount);
  const dt = parseIsoUtc(currentIso);

  if (rule.pattern === 'daily') {
    dt.setUTCDate(dt.getUTCDate() + step);

    return formatIsoUtc(dt);
  }

  if (rule.pattern === 'weekly') {
    dt.setUTCDate(dt.getUTCDate() + step * 7);

    return formatIsoUtc(dt);
  }

  if (rule.pattern === 'monthly') {
    const rawMonth = dt.getUTCMonth() + step;
    const year = dt.getUTCFullYear() + Math.floor(rawMonth / 12);
    const month = rawMonth % 12;
    const day = Math.min(dt.getUTCDate(), daysInMonthUtc(year, month));

    return formatIsoUtc(new Date(Date.UTC(year, month, day)));
  }

  if (rule.pattern === 'ordinal') {
    const rawMonth = dt.getUTCMonth() + step;
    const year = dt.getUTCFullYear() + Math.floor(rawMonth / 12);
    const month = rawMonth % 12;
    const week = rule.ordinalWeek ?? 1;
    const weekday = rule.ordinalWeekday ?? dt.getUTCDay();

    return formatIsoUtc(computeOrdinalDayInMonth(year, month, week, weekday));
  }

  if (rule.pattern === 'yearly') {
    const year = dt.getUTCFullYear() + step;
    const month = dt.getUTCMonth();
    const day = Math.min(dt.getUTCDate(), daysInMonthUtc(year, month));

    return formatIsoUtc(new Date(Date.UTC(year, month, day)));
  }

  throw new AccountingValidationError(`Unsupported recurrence pattern: ${String(rule.pattern)}`, 'INVALID_PATTERN');
}

export function computeMissedScheduledDates(params: {
  nextRunDate: string | null;
  asOfDate: string;
  rule: RecurrenceRule;
  maxCount?: number;
}): string[] {
  if (!params.nextRunDate) {
    return [];
  }

  const limit = Math.min(params.maxCount ?? 24, 60);
  const out: string[] = [];
  let cursor = params.nextRunDate;
  let remaining = params.rule.remainingOccurrences ?? Number.POSITIVE_INFINITY;

  while (out.length < limit && remaining > 0 && cursor <= params.asOfDate) {
    if (params.rule.endDate && cursor > params.rule.endDate) {
      break;
    }

    out.push(cursor);
    remaining -= 1;
    cursor = advanceRecurrenceDate(cursor, params.rule);
  }

  return out;
}
