import { Languages, LogOut, Moon, PanelLeftClose, PanelLeftOpen, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SidebarFooter } from '../components/ui/sidebar';
import { useLocale } from './locale-context';
import { useTheme } from './theme-provider';

export interface DesktopSidebarFooterProps {
  userEmail?: string;
  canSignOut: boolean;
  isRail: boolean;
  onSignOut?: () => void;
  onToggleRail?: () => void;
}

interface RailToggleProps {
  isRail: boolean;
  onToggleRail?: () => void;
}

function RailToggle({ isRail, onToggleRail }: RailToggleProps) {
  const { t } = useTranslation('nav');
  const label = isRail ? t('shell.expandSidebar') : t('shell.collapseSidebar');

  if (!onToggleRail) {
    return null;
  }

  return (
    <button
      type="button"
      data-sidebar-rail-toggle="true"
      onClick={onToggleRail}
      aria-label={label}
      title={label}
      className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
    >
      {isRail ? <PanelLeftOpen className="size-4 rtl:-scale-x-100" /> : <PanelLeftClose className="size-4 rtl:-scale-x-100" />}
    </button>
  );
}

export function DesktopSidebarFooter({ userEmail, canSignOut, isRail, onSignOut, onToggleRail }: DesktopSidebarFooterProps) {
  const { t } = useTranslation('nav');
  const { shortLabel, cycleLocale } = useLocale();
  const { isDark, toggleTheme } = useTheme();

  if (isRail) {
    return (
      <SidebarFooter className="px-4">
        <RailToggle isRail onToggleRail={onToggleRail} />
      </SidebarFooter>
    );
  }

  return (
    <SidebarFooter>
      {canSignOut && onSignOut && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-zinc-950/10 px-2.5 py-1.5 text-xs dark:border-white/10">
          <span dir="ltr" className="truncate text-zinc-600 dark:text-zinc-300">{userEmail}</span>
          <button
            type="button"
            onClick={onSignOut}
            aria-label={t('shell.signOut')}
            className="cursor-pointer rounded p-1 text-zinc-500 hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <LogOut className="size-3.5" />
          </button>
        </div>
      )}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={cycleLocale}
          aria-label={t('shell.switchLanguage', { current: shortLabel })}
          className="flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-zinc-950/10 bg-white px-2.5 text-xs font-semibold text-zinc-900 shadow-2xs hover:bg-zinc-50 dark:border-white/10 dark:bg-white/5 dark:text-white dark:hover:bg-white/10"
        >
          <Languages className="size-3.5 shrink-0" />
          <span>{shortLabel}</span>
        </button>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={t('shell.toggleTheme')}
          className="flex h-8 w-20 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-zinc-950/10 bg-white px-2.5 text-xs font-semibold text-zinc-900 shadow-2xs hover:bg-zinc-50 dark:border-white/10 dark:bg-white/5 dark:text-white dark:hover:bg-white/10"
        >
          {isDark ? <Sun className="size-3.5 shrink-0" /> : <Moon className="size-3.5 shrink-0" />}
          <span>{isDark ? t('shell.themeLight') : t('shell.themeDark')}</span>
        </button>
        <RailToggle isRail={false} onToggleRail={onToggleRail} />
      </div>
    </SidebarFooter>
  );
}
