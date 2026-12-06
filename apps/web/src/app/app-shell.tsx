import { lazy, Suspense, useEffect, useState } from 'react';
import { Languages, Moon, Sun } from 'lucide-react';
import { Toaster } from 'sonner';
import { Button } from '../components/ui/button';
import { SidebarLayout } from '../components/ui/sidebar-layout';
import { AuthGatePage } from '../features/auth/auth-gate-page';
import { useSessionQuery, useSignOutMutation } from '../features/auth/auth.queries';
import { useKhataOverview } from '../features/khata/khata.queries';
import { CommandPalette } from './command-palette';
import { DesktopSidebar } from './desktop-sidebar';
import { useLocale } from './locale-context';
import { MobileBottomNav } from './mobile-bottom-nav';
import { normalizeAppSection, type AppSection } from './nav-items';
import { useTheme } from './theme-provider';
import { useUrlParam } from './url-state';

const DashboardPage = lazy(() => import('../features/dashboard/dashboard-page').then((m) => ({ default: m.DashboardPage })));
const KhataPage = lazy(() => import('../features/khata/khata-page').then((m) => ({ default: m.KhataPage })));
const SalesPipelinePage = lazy(() => import('../features/sales/sales-pipeline-page').then((m) => ({ default: m.SalesPipelinePage })));
const PosPage = lazy(() => import('../features/pos/pos-page').then((m) => ({ default: m.PosPage })));
const PurchasesPage = lazy(() => import('../features/purchases/purchases-page').then((m) => ({ default: m.PurchasesPage })));
const BankingPage = lazy(() => import('../features/banking/banking-page').then((m) => ({ default: m.BankingPage })));
const MastersPage = lazy(() => import('../features/masters/masters-page').then((m) => ({ default: m.MastersPage })));
const AccountingPage = lazy(() => import('../features/accounting/accounting-page').then((m) => ({ default: m.AccountingPage })));
const ShelfWarrantyPage = lazy(() => import('../features/shelf-warranty/shelf-warranty-page').then((m) => ({ default: m.ShelfWarrantyPage })));
const WarehousesPage = lazy(() => import('../features/inventory/warehouses-page').then((m) => ({ default: m.WarehousesPage })));
const ManufacturingPage = lazy(() => import('../features/manufacturing/manufacturing-page').then((m) => ({ default: m.ManufacturingPage })));
const FixedAssetsPage = lazy(() => import('../features/fixed-assets/fixed-assets-page').then((m) => ({ default: m.FixedAssetsPage })));
const ProjectsBudgetsPage = lazy(() => import('../features/projects-budgets/projects-budgets-page').then((m) => ({ default: m.ProjectsBudgetsPage })));
const WorkforceRecurringPage = lazy(() => import('../features/workforce-recurring/workforce-recurring-page').then((m) => ({ default: m.WorkforceRecurringPage })));
const TaxPage = lazy(() => import('../features/tax/tax-page').then((m) => ({ default: m.TaxPage })));
const FxPage = lazy(() => import('../features/fx/fx-page').then((m) => ({ default: m.FxPage })));
const GovernancePage = lazy(() => import('../features/governance/governance-page').then((m) => ({ default: m.GovernancePage })));
const ReportsPage = lazy(() => import('../features/reports/reports-page').then((m) => ({ default: m.ReportsPage })));
const PlatformPage = lazy(() => import('../features/platform/platform-page').then((m) => ({ default: m.PlatformPage })));

export function AppShell() {
  const [rawSection, setSectionParam] = useUrlParam('tab', 'dashboard', { push: true });
  const activeSection = normalizeAppSection(rawSection);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);

  const { t, cycleLocale } = useLocale();
  const { isDark, toggleTheme } = useTheme();
  const sessionQuery = useSessionQuery();
  const signOutMutation = useSignOutMutation();
  const hasWorkspace = Boolean(sessionQuery.data?.authenticated && sessionQuery.data.hasOrganization);
  const khataQuery = useKhataOverview(hasWorkspace);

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

  const orgName = khataQuery.data?.org.name ?? 'Tallymatic ERP';
  const atRiskLots = khataQuery.data?.summary.atRiskLots ?? 0;

  function handleSelectSection(next: AppSection) {
    setSectionParam(next);
    setIsMobileSidebarOpen(false);
  }

  if (sessionQuery.isPending) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-sm text-zinc-500 dark:text-zinc-400">
        Verifying session...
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
              <p className="truncate text-xs text-emerald-600 dark:text-emerald-400">FBR: OFF</p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={cycleLocale}
                className="inline-flex h-8 w-20 items-center justify-center gap-1 rounded-lg border border-zinc-950/10 bg-zinc-50 px-2 text-xs font-semibold text-zinc-900 dark:border-white/10 dark:bg-white/5 dark:text-white"
              >
                <Languages className="size-3.5 shrink-0" />
                <span>{t.shortLabel}</span>
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle theme"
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
            userEmail={sessionQuery.data?.user.email}
            canSignOut={Boolean(sessionQuery.data && !sessionQuery.data.devMode)}
            activeSection={activeSection}
            atRiskLots={atRiskLots}
            onSelectSection={handleSelectSection}
            onOpenCommandPalette={() => setIsPaletteOpen(true)}
            onSignOut={() => void signOutMutation.mutateAsync()}
          />
        }
        mobileBottomNav={
          <MobileBottomNav
            activeSection={activeSection}
            atRiskLots={atRiskLots}
            onSelectSection={handleSelectSection}
          />
        }
      >
        {khataQuery.isPending && !khataQuery.data && (
          <div className="py-12 text-center text-base/7 text-zinc-500 sm:text-sm/6 dark:text-zinc-400">
            Loading live double-entry ledger...
          </div>
        )}
        {khataQuery.isError && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
            <span>API unreachable: {(khataQuery.error as Error).message}</span>
            <Button size="xs" variant="outline" onClick={() => void khataQuery.refetch()}>
              {t.retryLabel}
            </Button>
          </div>
        )}

        <Suspense fallback={<div className="py-10 text-center text-sm text-zinc-500">Loading view...</div>}>
          {activeSection === 'dashboard' && <DashboardPage onNavigate={handleSelectSection} />}
          {activeSection === 'khata' && khataQuery.data && <KhataPage data={khataQuery.data} />}
          {activeSection === 'sales-pipeline' && <SalesPipelinePage />}
          {activeSection === 'pos' && khataQuery.data && <PosPage data={khataQuery.data} />}
          {activeSection === 'purchases' && <PurchasesPage />}
          {activeSection === 'banking' && <BankingPage />}
          {activeSection === 'masters' && <MastersPage />}
          {activeSection === 'warranty' && khataQuery.data && <ShelfWarrantyPage today={khataQuery.data.today} />}
          {activeSection === 'warehouses' && <WarehousesPage />}
          {activeSection === 'manufacturing' && <ManufacturingPage />}
          {activeSection === 'fixed-assets' && <FixedAssetsPage />}
          {activeSection === 'projects-budgets' && <ProjectsBudgetsPage />}
          {activeSection === 'workforce-recurring' && <WorkforceRecurringPage />}
          {activeSection === 'accounting' && khataQuery.data && <AccountingPage businessUnits={khataQuery.data.businessUnits} />}
          {activeSection === 'tax' && <TaxPage />}
          {activeSection === 'fx' && <FxPage />}
          {activeSection === 'governance' && <GovernancePage />}
          {activeSection === 'reports' && <ReportsPage />}
          {activeSection === 'platform' && <PlatformPage />}
        </Suspense>
      </SidebarLayout>

      <CommandPalette
        isOpen={isPaletteOpen}
        onClose={() => setIsPaletteOpen(false)}
        onNavigate={handleSelectSection}
      />
      <Toaster richColors position="top-right" theme={isDark ? 'dark' : 'light'} />
    </>
  );
}
