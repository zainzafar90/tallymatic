import { useState } from 'react';
import { Command, Settings, Zap } from 'lucide-react';
import { cn } from '../components/ui/cn';
import { SECTION_LABELS, type AppSection } from './nav-items';
import { QuickCreateMenu } from './quick-create-menu';

export interface TopBarProps {
  activeSection: AppSection;
  onNavigate: (section: AppSection) => void;
  onOpenCommandPalette: () => void;
}

export function TopBar({ activeSection, onNavigate, onOpenCommandPalette }: TopBarProps) {
  const [quickOpen, setQuickOpen] = useState(false);
  const meta = SECTION_LABELS[activeSection];
  const isCounterMode = activeSection === 'khata';

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-950/5 pb-4 dark:border-white/10">
      <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
        <span className="font-medium">{meta.group}</span>
        <span>/</span>
        <span className="font-semibold text-zinc-950 dark:text-white">{meta.title}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="hidden h-8 cursor-pointer items-center gap-2 rounded-lg border border-zinc-950/10 bg-zinc-50 px-2.5 text-xs text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 sm:inline-flex dark:border-white/10 dark:bg-white/5 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <Command className="size-3.5" />
          <span>Jump...</span>
          <kbd className="rounded bg-white px-1 py-0.5 font-mono-num text-[10px] ring-1 ring-zinc-950/10 dark:bg-zinc-800 dark:ring-white/10">
            ⌘K
          </kbd>
        </button>

        <div
          role="group"
          aria-label="Workspace mode switcher"
          className="inline-flex h-8 items-center rounded-lg border border-zinc-950/10 bg-zinc-100/80 p-0.5 dark:border-white/10 dark:bg-white/5"
        >
          <button
            type="button"
            onClick={() => onNavigate(isCounterMode ? 'dashboard' : activeSection)}
            className={cn(
              'h-7 cursor-pointer rounded-md px-2.5 text-xs font-semibold transition',
              !isCounterMode
                ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-white'
                : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
            )}
          >
            ERP Mode
          </button>
          <button
            type="button"
            onClick={() => onNavigate('khata')}
            className={cn(
              'inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2.5 text-xs font-semibold transition',
              isCounterMode
                ? 'bg-emerald-600 text-white shadow-2xs'
                : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
            )}
          >
            <Zap className="size-3" />
            <span>Counter Mode</span>
          </button>
        </div>

        <QuickCreateMenu
          isOpen={quickOpen}
          onToggle={() => setQuickOpen((v) => !v)}
          onClose={() => setQuickOpen(false)}
          onNavigate={onNavigate}
        />

        <button
          type="button"
          onClick={() => onNavigate('settings')}
          aria-label="Open Settings"
          title="Settings & Smart Modules"
          className={cn(
            'inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-zinc-950/10 transition dark:border-white/10',
            activeSection === 'settings'
              ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
              : 'bg-white text-zinc-700 hover:bg-zinc-50 dark:bg-white/5 dark:text-zinc-300 dark:hover:bg-white/10'
          )}
        >
          <Settings className="size-4" />
        </button>
      </div>
    </div>
  );
}
