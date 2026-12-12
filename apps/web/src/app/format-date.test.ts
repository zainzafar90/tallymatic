import { describe, expect, it } from 'vitest';
import { currentMonthPeriod, formatDisplayDate, formatKarachiTimestamp, isoYearMonth, monthDateRange, todayPktIsoDate } from './format-date';

describe('PKT date formatting and Smart Settings dateFormat', () => {
  it('computes today in Asia/Karachi (PKT +05:00) across UTC midnight boundary', () => {
    /* 2026-12-06 20:30 UTC is already 2026-12-07 01:30 PKT */
    const utcLateEvening = new Date('2026-12-06T20:30:00.000Z');

    expect(todayPktIsoDate(utcLateEvening)).toBe('2026-12-07');
    expect(formatKarachiTimestamp('2026-12-06T19:00:00.000Z')).toBe('2026-12-07 00:00:00');
  });

  it('resolves current and previous month ranges in PKT across month boundaries', () => {
    const pktNewMonth = new Date('2026-11-30T20:30:00.000Z');

    expect(isoYearMonth(0, pktNewMonth)).toBe('2026-12');
    expect(isoYearMonth(-1, pktNewMonth)).toBe('2026-11');
    expect(currentMonthPeriod(pktNewMonth)).toEqual({
      month: '2026-12',
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(monthDateRange('2024-02')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
  });

  it('defaults to dd-mm-yyyy and supports dd/mm/yyyy and yyyy-mm-dd preferences', () => {
    expect(formatDisplayDate('2026-12-07')).toBe('07-12-2026');
    expect(formatDisplayDate('2026-12-07', 'dd-mm-yyyy')).toBe('07-12-2026');
    expect(formatDisplayDate('2026-12-07', 'dd/mm/yyyy')).toBe('07/12/2026');
    expect(formatDisplayDate('2026-12-07', 'yyyy-mm-dd')).toBe('2026-12-07');
    expect(formatDisplayDate('', 'dd-mm-yyyy')).toBe('—');
    expect(formatDisplayDate(null, 'dd-mm-yyyy')).toBe('—');
  });
});
