import { useState } from 'react';
import { Command, Settings } from 'lucide-react';
import { cn } from '../components/ui/cn';
import type { SmartModulesDto } from '../features/settings/smart-settings.api';
import { SECTION_LABELS, type AppSection, type NavigateFn } from './nav-items';
import { QuickCreateMenu } from './quick-create-menu';

export interface TopBarProps {
  activeSection: AppSection;
  modules: SmartModulesDto;
  onNavigate: NavigateFn;
  onOpenCommandPalette: () => void;
}

export function TopBar({ activeSection, modules, onNavigate, onOpenCommandPalette }: TopBarProps) {
  const [quickOpen, setQuickOpen] = useState(false);
  const meta = SECTION_LABELS[activeSection];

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

        <QuickCreateMenu
          isOpen={quickOpen}
          modules={modules}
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
              ? 'bg-emerald-600 text-white border-emerald-700'
              : 'bg-white text-zinc-700 hover:bg-zinc-50 dark:bg-white/5 dark:text-zinc-300 dark:hover:bg-white/10'
          )}
        >
          <Settings className="size-4" />
        </button>
      </div>
    </div>
  );
}
