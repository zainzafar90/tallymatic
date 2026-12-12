export type WorkforceTabKey = 'employees' | 'targets' | 'recurring';

export const WORKFORCE_TAB_KEYS: readonly WorkforceTabKey[] = ['employees', 'targets', 'recurring'];

export interface WorkforceTabsProps {
  active: WorkforceTabKey;
  tabs?: readonly WorkforceTabKey[];
  labels: Record<WorkforceTabKey, string>;
  onChange: (tab: WorkforceTabKey) => void;
}

export function WorkforceTabs({ active, labels, onChange, tabs = WORKFORCE_TAB_KEYS }: WorkforceTabsProps) {
  return (
    <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-zinc-200 dark:border-zinc-800">
      {tabs.map((key) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={key === active}
          onClick={() => onChange(key)}
          className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium ${
            key === active
              ? 'border-zinc-900 text-zinc-950 dark:border-white dark:text-white'
              : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
          }`}
        >
          {labels[key]}
        </button>
      ))}
    </div>
  );
}
