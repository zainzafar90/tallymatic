export interface ComboboxOption {
  value: string;
  label: string;
  description?: string;
  keywords?: string;
}

export function filterComboboxOptions(
  options: ComboboxOption[],
  query: string,
  maxVisible = 80
): { visible: ComboboxOption[]; totalMatches: number } {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

  if (tokens.length === 0) {
    return {
      visible: options.slice(0, maxVisible),
      totalMatches: options.length,
    };
  }

  const matches: ComboboxOption[] = [];

  for (const opt of options) {
    const haystack = `${opt.label} ${opt.description ?? ''} ${opt.keywords ?? ''}`.toLowerCase();
    const isMatch = tokens.every((tok) => haystack.includes(tok));

    if (isMatch) {
      matches.push(opt);
    }
  }

  return {
    visible: matches.slice(0, maxVisible),
    totalMatches: matches.length,
  };
}
