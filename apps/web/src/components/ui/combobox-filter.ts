export interface ComboboxOption {
  value: string;
  label: string;
  description?: string;
  keywords?: string;
}

function scoreOption(opt: ComboboxOption, fullQuery: string, firstToken: string): number {
  const labelLower = opt.label.toLowerCase();

  if (labelLower.startsWith(fullQuery)) {
    return 0;
  }

  const descLower = (opt.description ?? '').toLowerCase();

  if (descLower.startsWith(fullQuery)) {
    return 1;
  }

  if (labelLower.includes(` ${firstToken}`) || labelLower.includes(`· ${firstToken}`) || labelLower.includes(`-${firstToken}`)) {
    return 2;
  }

  return 3;
}

export function filterComboboxOptions(
  options: ComboboxOption[],
  query: string,
  maxVisible = 80,
  selectedValue?: string
): { visible: ComboboxOption[]; totalMatches: number } {
  const fullQuery = query.trim().toLowerCase();
  const tokens = fullQuery.split(/\s+/).filter(Boolean);

  if (tokens.length === 0) {
    const slice = options.slice(0, maxVisible);

    if (selectedValue && !slice.some((opt) => opt.value === selectedValue)) {
      const active = options.find((opt) => opt.value === selectedValue);

      if (active) {
        return {
          visible: [active, ...slice.slice(0, Math.max(0, maxVisible - 1))],
          totalMatches: options.length,
        };
      }
    }

    return { visible: slice, totalMatches: options.length };
  }

  const firstToken = tokens[0] ?? '';
  const buckets: [ComboboxOption[], ComboboxOption[], ComboboxOption[], ComboboxOption[]] = [[], [], [], []];
  let totalMatches = 0;

  for (const opt of options) {
    const haystack = `${opt.label} ${opt.description ?? ''} ${opt.keywords ?? ''}`.toLowerCase();
    const isMatch = tokens.every((tok) => haystack.includes(tok));

    if (isMatch) {
      totalMatches += 1;
      const tier = scoreOption(opt, fullQuery, firstToken);

      buckets[tier]?.push(opt);
    }
  }

  const visible: ComboboxOption[] = [];

  for (const bucket of buckets) {
    for (const item of bucket) {
      if (visible.length >= maxVisible) {
        return { visible, totalMatches };
      }

      visible.push(item);
    }
  }

  return { visible, totalMatches };
}
