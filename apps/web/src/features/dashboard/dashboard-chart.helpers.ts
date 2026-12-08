export function formatCompactAxis(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';

  if (abs === 0) {
    return '0';
  }

  if (abs >= 1_000_000) {
    return `${sign}${(abs / 1_000_000).toFixed(1)}M`;
  }

  if (abs >= 1_000) {
    return `${sign}${Math.round(abs / 1_000)}k`;
  }

  return `${sign}${Math.round(abs)}`;
}

const NICE_FRACTIONS = [1.2, 1.5, 2, 2.5, 3, 4, 5, 8, 10] as const;

export function niceChartMax(rawMax: number): number {
  if (rawMax <= 0) {
    return 1;
  }

  const magnitude = 10 ** Math.floor(Math.log10(rawMax));
  const fraction = rawMax / magnitude;
  const matched = NICE_FRACTIONS.find((step) => fraction <= step) ?? 10;

  return matched * magnitude;
}

export function formatMonthShort(yearMonth: string, intlTag: string, fallback: string): string {
  const [year, month] = yearMonth.split('-').map(Number);

  if (!year || !month) {
    return fallback;
  }

  return new Intl.DateTimeFormat(intlTag, { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1)));
}

export function computeBarSlotGeometry(seriesLen: number, width: number, padLeft: number, padRight: number) {
  const plotW = width - padLeft - padRight;
  const colW = seriesLen > 0 ? plotW / seriesLen : 60;
  const barW = Math.min(26, Math.max(9, colW * 0.28));

  return { plotW, colW, barW };
}
