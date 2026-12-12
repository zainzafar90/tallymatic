import { useState } from 'react';
import { Command } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SmartModulesDto } from '../features/settings/smart-settings.api';
import { SECTION_LABELS, type AppSection, type NavigateFn } from './nav-items';
import { BranchPicker } from './branch-picker';
import { QuickCreateMenu } from './quick-create-menu';
import { SettingsMenu } from './settings-menu';

export interface TopBarProps {
  activeSection: AppSection;
  modules: SmartModulesDto;
  onNavigate: NavigateFn;
  onOpenCommandPalette: () => void;
}

export function TopBar({ activeSection, modules, onNavigate, onOpenCommandPalette }: TopBarProps) {
  const { t } = useTranslation('nav');
  const [openMenu, setOpenMenu] = useState<'none' | 'quick' | 'settings'>('none');
  const meta = SECTION_LABELS[activeSection];
  const groupLabel = t(meta.groupKey);
  const titleLabel = t(meta.titleKey);

  return (
    <div className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-zinc-950/5 pb-3 dark:border-white/10">
      <nav aria-label={t('topBar.breadcrumb')} className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
        {groupLabel !== titleLabel && (
          <>
            <span className="font-medium">{groupLabel}</span>
            <span>/</span>
          </>
        )}
        <span className="font-semibold text-zinc-950 dark:text-white">{titleLabel}</span>
      </nav>

      <div className="flex flex-wrap items-center gap-2">
        <BranchPicker />

        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="hidden h-8 cursor-pointer items-center gap-2 rounded-lg border border-zinc-950/10 bg-zinc-50 px-2.5 text-xs text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 sm:inline-flex dark:border-white/10 dark:bg-white/5 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <Command className="size-3.5" />
          <span>{t('topBar.jump')}</span>
          <span className="inline-flex items-center gap-0.5">
            <kbd className="rounded bg-white px-1 py-0.5 font-mono-num text-[10px] ring-1 ring-zinc-950/10 dark:bg-zinc-800 dark:ring-white/10">
              ⌘
            </kbd>
            <kbd className="rounded bg-white px-1 py-0.5 font-mono-num text-[10px] ring-1 ring-zinc-950/10 dark:bg-zinc-800 dark:ring-white/10">
              K
            </kbd>
          </span>
        </button>

        <QuickCreateMenu
          isOpen={openMenu === 'quick'}
          modules={modules}
          onToggle={() => setOpenMenu((prev) => (prev === 'quick' ? 'none' : 'quick'))}
          onClose={() => setOpenMenu('none')}
          onNavigate={onNavigate}
        />

        <SettingsMenu
          workforce={modules.workforce}
          isOpen={openMenu === 'settings'}
          isSettingsActive={activeSection === 'settings' || activeSection === 'accounting-coa'}
          onToggle={() => setOpenMenu((prev) => (prev === 'settings' ? 'none' : 'settings'))}
          onClose={() => setOpenMenu('none')}
          onNavigate={onNavigate}
        />
      </div>
    </div>
  );
}
