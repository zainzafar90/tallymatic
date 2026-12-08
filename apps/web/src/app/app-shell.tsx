import { useEffect, useState } from 'react';
import { Languages, Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Toaster } from 'sonner';
import { QueryErrorState } from '../components/ui/query-error-state';
import { SidebarLayout } from '../components/ui/sidebar-layout';
import { AuthGatePage } from '../features/auth/auth-gate-page';
import { useSessionQuery, useSignOutMutation } from '../features/auth/auth.queries';
import { useKhataOverview } from '../features/khata/khata.queries';
import { FALLBACK_SMART_SETTINGS } from '../features/settings/smart-settings.api';
import { useSmartSettings } from '../features/settings/smart-settings.queries';
import { CommandPalette } from './command-palette';
import { DesktopSidebar, fiscalLabelKey } from './desktop-sidebar';
import { useLocale } from './locale-context';
import { MobileBottomNav } from './mobile-bottom-nav';
import type { AppSection, NavParams } from './nav-items';
import { SectionRouter } from './section-router';
import { useTheme } from './theme-provider';
import { TopBar } from './top-bar';
import { useAppNavigation } from './url-state';

export function AppShell() {
  const { activeSection, navParams, navSeq, navigate, clearAction } = useAppNavigation();
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);

  const { t } = useTranslation('nav');
  const { shortLabel, cycleLocale } = useLocale();
  const { isDark, toggleTheme } = useTheme();
  const sessionQuery = useSessionQuery();
  const signOutMutation = useSignOutMutation();
  const hasWorkspace = Boolean(sessionQuery.data?.authenticated && sessionQuery.data.hasOrganization);
  const khataQuery = useKhataOverview(hasWorkspace, { limit: 1, slim: true });
  const smartQuery = useSmartSettings(hasWorkspace);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setIsPaletteOpen((prev) => !prev);
      } else if (event.key === 'Escape') {
        setIsPaletteOpen(false);
      }
    }

    window.addEventListener('keydown', handleKeyDown);

    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const orgName = sessionQuery.data?.organization?.name ?? khataQuery.data?.org.name ?? 'Tallymatic';
  const fiscalMode = sessionQuery.data?.organization?.fiscalMode ?? 'off';
  const fiscalText = t(fiscalLabelKey(fiscalMode));
  const atRiskLots = khataQuery.data?.summary.atRiskLots ?? 0;
  const modules = smartQuery.data?.modules ?? FALLBACK_SMART_SETTINGS.modules;

  function handleNavigate(next: AppSection, params?: NavParams) {
    navigate(next, params);
    setIsMobileSidebarOpen(false);
  }

  if (sessionQuery.isPending) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-sm text-zinc-500 dark:text-zinc-400">
        {t('shell.verifyingSession')}
      </div>
    );
  }

  if (!sessionQuery.isError && !hasWorkspace) {
    return (
      <>
        <AuthGatePage session={sessionQuery.data ?? null} />
        <Toaster richColors position="top-right" theme={isDark ? 'dark' : 'light'} />
      </>
    );
  }

  return (
    <>
      <SidebarLayout
        isMobileSidebarOpen={isMobileSidebarOpen}
        onMobileSidebarChange={setIsMobileSidebarOpen}
        mobileHeader={
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm/5 font-semibold text-zinc-950 dark:text-white">{orgName}</p>
              <p className="truncate text-xs text-emerald-600 dark:text-emerald-400">{fiscalText}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={cycleLocale}
                aria-label={t('shell.switchLanguage', { current: shortLabel })}
                className="inline-flex h-8 w-20 items-center justify-center gap-1 rounded-lg border border-zinc-950/10 bg-zinc-50 px-2 text-xs font-semibold text-zinc-900 dark:border-white/10 dark:bg-white/5 dark:text-white"
              >
                <Languages className="size-3.5 shrink-0" />
                <span>{shortLabel}</span>
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={t('shell.toggleTheme')}
                className="inline-flex size-8 items-center justify-center rounded-lg border border-zinc-950/10 bg-zinc-50 text-zinc-700 dark:border-white/10 dark:bg-white/5 dark:text-zinc-200"
              >
                {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
              </button>
            </div>
          </div>
        }
        sidebar={
          <DesktopSidebar
            orgName={orgName}
            fiscalMode={fiscalMode}
            userEmail={sessionQuery.data?.user.email}
            canSignOut={Boolean(sessionQuery.data && !sessionQuery.data.devMode)}
            activeSection={activeSection}
            atRiskLots={atRiskLots}
            modules={modules}
            onSelectSection={(sec) => handleNavigate(sec)}
            onSignOut={() => void signOutMutation.mutateAsync()}
          />
        }
        mobileBottomNav={
          <MobileBottomNav
            activeSection={activeSection}
            atRiskLots={atRiskLots}
            onSelectSection={(sec) => handleNavigate(sec)}
          />
        }
      >
        <TopBar
          activeSection={activeSection}
          modules={modules}
          onNavigate={handleNavigate}
          onOpenCommandPalette={() => setIsPaletteOpen(true)}
        />

        {khataQuery.isPending && !khataQuery.data && (
          <div className="py-12 text-center text-base/7 text-zinc-500 sm:text-sm/6 dark:text-zinc-400">
            {t('shell.loadingWorkspace')}
          </div>
        )}
        {khataQuery.isError && (
          <div className="mb-4">
            <QueryErrorState
              title={t('shell.apiUnreachable')}
              error={khataQuery.error}
              onRetry={() => void khataQuery.refetch()}
            />
          </div>
        )}

        <SectionRouter
          activeSection={activeSection}
          navParams={navParams}
          navSeq={navSeq}
          khataData={khataQuery.data}
          onNavigate={handleNavigate}
          onConsumeAction={clearAction}
        />
      </SidebarLayout>

      <CommandPalette
        isOpen={isPaletteOpen}
        modules={modules}
        onClose={() => setIsPaletteOpen(false)}
        onNavigate={handleNavigate}
      />
      <Toaster richColors position="top-right" theme={isDark ? 'dark' : 'light'} />
    </>
  );
}
