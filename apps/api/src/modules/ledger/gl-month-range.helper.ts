const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_MONTH_RE = /^\d{4}-\d{2}$/;

export interface LiveDateRange {
  from?: string;
  to?: string;
}

export interface MonthSnapshotPlan {
  coveredMonths: string[];
  staleMonths: string[];
  liveRanges: LiveDateRange[];
}

export function isValidYearMonth(ym: string): boolean {
  return YEAR_MONTH_RE.test(ym);
}

export function lastDayOfYearMonth(ym: string): string {
  const year = Number(ym.slice(0, 4));
  const month = Number(ym.slice(5, 7));
  const dt = new Date(Date.UTC(year, month, 0));

  return dt.toISOString().slice(0, 10);
}

export function nextYearMonth(ym: string): string {
  const year = Number(ym.slice(0, 4));
  const month = Number(ym.slice(5, 7));
  const dt = new Date(Date.UTC(year, month, 1));

  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function prevYearMonth(ym: string): string {
  const year = Number(ym.slice(0, 4));
  const month = Number(ym.slice(5, 7));
  const dt = new Date(Date.UTC(year, month - 2, 1));

  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

function shiftIsoDays(iso: string, deltaDays: number): string {
  const dt = new Date(`${iso}T00:00:00Z`);

  dt.setUTCDate(dt.getUTCDate() + deltaDays);

  return dt.toISOString().slice(0, 10);
}

function enumerateYearMonths(startYm: string, endYm: string, maxMonths: number): string[] | null {
  const out: string[] = [];
  let cur = startYm;

  while (cur <= endYm) {
    if (out.length >= maxMonths) {
      return null;
    }

    out.push(cur);
    cur = nextYearMonth(cur);
  }

  return out;
}

function mergeContiguousRuns(months: string[]): Array<{ startDate: string; endDate: string }> {
  if (months.length === 0) {
    return [];
  }

  const runs: Array<{ startDate: string; endDate: string }> = [];
  let runStart = months[0] ?? '';
  let runEnd = runStart;

  for (let i = 1; i < months.length; i += 1) {
    const ym = months[i] ?? '';

    if (ym === nextYearMonth(runEnd)) {
      runEnd = ym;
    } else {
      runs.push({ startDate: `${runStart}-01`, endDate: lastDayOfYearMonth(runEnd) });
      runStart = ym;
      runEnd = ym;
    }
  }

  runs.push({ startDate: `${runStart}-01`, endDate: lastDayOfYearMonth(runEnd) });

  return runs;
}

export function planMonthSnapshotSplit(params: {
  minEntryDate: string | null;
  closedBefore: string;
  validMonths: ReadonlySet<string>;
  fromDate?: string;
  toDate?: string;
  maxMonths?: number;
}): MonthSnapshotPlan {
  const { minEntryDate, closedBefore, validMonths, fromDate, toDate } = params;

  if (!minEntryDate || !ISO_DATE_RE.test(minEntryDate) || !YEAR_MONTH_RE.test(closedBefore)) {
    return { coveredMonths: [], staleMonths: [], liveRanges: [{ from: fromDate, to: toDate }] };
  }

  if (fromDate && toDate && fromDate > toDate) {
    return { coveredMonths: [], staleMonths: [], liveRanges: [] };
  }

  if ((fromDate && !ISO_DATE_RE.test(fromDate)) || (toDate && !ISO_DATE_RE.test(toDate))) {
    return { coveredMonths: [], staleMonths: [], liveRanges: [{ from: fromDate, to: toDate }] };
  }

  const minYm = minEntryDate.slice(0, 7);
  const lastClosedYm = prevYearMonth(closedBefore);

  let candStartYm = minYm;

  if (fromDate) {
    const fromYm = fromDate.slice(0, 7);
    const fullStart = fromDate.endsWith('-01') ? fromYm : nextYearMonth(fromYm);

    candStartYm = fullStart > minYm ? fullStart : minYm;
  }

  let candEndYm = lastClosedYm;

  if (toDate) {
    const toYm = toDate.slice(0, 7);
    const fullEnd = toDate === lastDayOfYearMonth(toYm) ? toYm : prevYearMonth(toYm);

    candEndYm = fullEnd < lastClosedYm ? fullEnd : lastClosedYm;
  }

  if (candStartYm > candEndYm) {
    return { coveredMonths: [], staleMonths: [], liveRanges: [{ from: fromDate, to: toDate }] };
  }

  const allCandidates = enumerateYearMonths(candStartYm, candEndYm, params.maxMonths ?? 240);

  if (!allCandidates) {
    return { coveredMonths: [], staleMonths: [], liveRanges: [{ from: fromDate, to: toDate }] };
  }

  const coveredMonths: string[] = [];
  const staleMonths: string[] = [];

  for (const ym of allCandidates) {
    if (validMonths.has(ym)) {
      coveredMonths.push(ym);
    } else {
      staleMonths.push(ym);
    }
  }

  if (coveredMonths.length === 0) {
    return { coveredMonths, staleMonths, liveRanges: [{ from: fromDate, to: toDate }] };
  }

  const runs = mergeContiguousRuns(coveredMonths);
  const liveRanges: LiveDateRange[] = [];
  let cursorFrom: string | undefined = fromDate;

  for (const run of runs) {
    const dayBefore = shiftIsoDays(run.startDate, -1);

    if (cursorFrom === undefined) {
      if (dayBefore >= minEntryDate) {
        liveRanges.push({ from: undefined, to: dayBefore });
      }
    } else if (cursorFrom < run.startDate) {
      liveRanges.push({ from: cursorFrom, to: dayBefore });
    }

    cursorFrom = shiftIsoDays(run.endDate, 1);
  }

  if (toDate === undefined || (cursorFrom !== undefined && cursorFrom <= toDate)) {
    liveRanges.push({ from: cursorFrom, to: toDate });
  }

  return { coveredMonths, staleMonths, liveRanges };
}
