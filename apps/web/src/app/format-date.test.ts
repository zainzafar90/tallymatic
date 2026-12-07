import { describe, expect, it } from 'vitest';
import { formatDisplayDate, todayPktIsoDate } from './format-date';

describe('PKT date formatting and Smart Settings dateFormat', () => {
  it('computes today in Asia/Karachi (PKT +05:00) across UTC midnight boundary', () => {
    /* 2026-12-06 20:30 UTC is already 2026-12-07 01:30 PKT */
    const utcLateEvening = new Date('2026-12-06T20:30:00.000Z');

    expect(todayPktIsoDate(utcLateEvening)).toBe('2026-12-07');
  });

  it('formats ISO dates according to dd/mm/yyyy and yyyy-mm-dd preferences', () => {
    expect(formatDisplayDate('2026-12-07', 'dd/mm/yyyy')).toBe('07/12/2026');
    expect(formatDisplayDate('2026-12-07', 'yyyy-mm-dd')).toBe('2026-12-07');
    expect(formatDisplayDate('', 'dd/mm/yyyy')).toBe('—');
    expect(formatDisplayDate(null, 'dd/mm/yyyy')).toBe('—');
  });
});
